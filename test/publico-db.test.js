const test = require("node:test");
const assert = require("node:assert/strict");
const { escenario } = require("./db-pruebas");

test("crear y consultar un pedido con el rol público", {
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
    const solicitud = prueba.solicitud();
    const evento = prueba.compra(pieza, solicitud);
    const respuesta = await crear(evento);
    assert.equal(respuesta.statusCode, 200);
    const resultado = JSON.parse(respuesta.body);
    assert.equal(resultado.total, "137.23");
    assert.equal((await crear(evento)).statusCode, 200);
    const guardado = await db.pedidos.findUnique({
      where: { solicitud_id: solicitud },
      select: { calle: true, numero_exterior: true, colonia: true, codigo_postal: true, municipio: true, estado_envio: true },
    });
    assert.deepEqual(guardado, {
      calle: "Prueba", numero_exterior: "1", colonia: "Prueba", codigo_postal: "44100",
      municipio: "Prueba", estado_envio: "Prueba",
    });
    const consulta = await consultar({
      httpMethod: "POST",
      headers: { "x-nf-client-connection-ip": "192.0.2.1" },
      body: JSON.stringify({
        numero: resultado.pedidos[0], fecha: resultado.fechaCreacion, paisTelefono: "MX", telefono: "3312345678",
      }),
    });
    assert.equal(consulta.statusCode, 200);
    const pedido = JSON.parse(consulta.body).pedido;
    assert.equal(pedido.total, "137.23");
    assert.equal(pedido.piezas[0].cantidad, 1);
    assert.equal(pedido.piezas[0].precioUnitario, "137.23");
  } finally {
    moduloDb.database = databaseOriginal;
    try {
      await prueba.limpiar();
    } finally {
      if (pagoAnterior === undefined) delete process.env.PAGO_SIMULADO;
      else process.env.PAGO_SIMULADO = pagoAnterior;
      await Promise.all([db.$disconnect(), publico.$disconnect()]);
    }
  }
});
