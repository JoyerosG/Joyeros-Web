const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { escenario } = require("./db-pruebas");

test("límite de consultas concurrentes con el rol público en PostgreSQL", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  require("dotenv").config({ quiet: true });
  if (!process.env.PUBLIC_TEST_DATABASE_URL) throw new Error("Falta configurar PUBLIC_TEST_DATABASE_URL para la prueba");
  const { PrismaClient } = require("@prisma/client");
  const { PrismaPg } = require("@prisma/adapter-pg");
  const moduloDb = require("../netlify/lib/database");
  const databaseOriginal = moduloDb.database;
  const db = databaseOriginal();
  const publico = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.PUBLIC_TEST_DATABASE_URL }) });
  const prueba = escenario(db);
  const pagoAnterior = process.env.PAGO_SIMULADO;
  const prefijo = randomUUID().replace(/-/g, "").slice(0, 16).match(/.{4}/g).join(":");
  const ip = `2001:db8:${prefijo}::1`;
  const otraIp = `2001:db8:${prefijo}::2`;
  const clave = (valor) => createHash("sha256").update(new URL(`http://[${valor}]/`).hostname.slice(1, -1)).digest("hex");
  const claves = [clave(ip), clave(otraIp)];
  process.env.PAGO_SIMULADO = "true";
  moduloDb.database = () => publico;
  const { handler: crear } = require("../netlify/functions/crear-pedido");
  const { handler: consultar } = require("../netlify/functions/consultar-pedido");
  try {
    const pieza = await prueba.crearPieza();
    const adminPieza = await db.piezas.findUnique({ where: { id: pieza }, select: { nombre: true } });
    const publicaPieza = await publico.piezas.findUnique({ where: { id: pieza }, select: { nombre: true } });
    assert.deepEqual(publicaPieza, adminPieza, "Las conexiones deben apuntar a la misma base");
    const [identidad] = await publico.$queryRaw`SELECT current_user AS nombre`;
    assert.equal(identidad.nombre, "joyeria_publico");
    const creada = await crear(prueba.compra(pieza, prueba.solicitud()));
    assert.equal(creada.statusCode, 200);
    const pedido = JSON.parse(creada.body);
    const datos = {
      numero: pedido.pedidos[0], fecha: pedido.fechaCreacion, paisTelefono: "MX", telefono: "3312345678",
    };
    const evento = (valor, direccion = ip) => ({
      httpMethod: "POST", headers: { "x-nf-client-connection-ip": direccion }, body: JSON.stringify(valor),
    });
    assert.equal((await consultar(evento(datos))).statusCode, 200);
    const incorrectos = await Promise.all(Array.from({ length: 7 }, () =>
      consultar(evento({ ...datos, telefono: "3312345679" }))
    ));
    assert.equal(incorrectos.filter((respuesta) => respuesta.statusCode === 404).length, 5);
    assert.equal(incorrectos.filter((respuesta) => respuesta.statusCode === 429).length, 2);
    const bloqueado = await consultar(evento(datos));
    assert.equal(bloqueado.statusCode, 429);
    assert.ok(Number(bloqueado.headers["Retry-After"]) > 86300);
    assert.ok(Number(bloqueado.headers["Retry-After"]) <= 86400);
    assert.equal((await consultar(evento(datos, otraIp))).statusCode, 200);
    await assert.rejects(publico.$queryRaw`SELECT clave FROM public.intentos_consulta_pedido WHERE clave = ${claves[0]}`,
      (error) => /permission denied/i.test(error.message));
  } finally {
    moduloDb.database = databaseOriginal;
    const errores = [];
    try {
      await db.$executeRaw`DELETE FROM public.intentos_consulta_pedido WHERE clave IN (${claves[0]}, ${claves[1]})`;
    } catch (error) {
      errores.push(new Error(`No se limpiaron los intentos de prueba: ${claves.join(", ")}`, { cause: error }));
    }
    try {
      await prueba.limpiar();
    } catch (error) {
      errores.push(error);
    } finally {
      if (pagoAnterior === undefined) delete process.env.PAGO_SIMULADO;
      else process.env.PAGO_SIMULADO = pagoAnterior;
      await Promise.all([db.$disconnect(), publico.$disconnect()]);
    }
    if (errores.length) throw new AggregateError(errores, "Falló la limpieza de los datos de prueba");
  }
});
