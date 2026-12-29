const test = require("node:test");
const assert = require("node:assert/strict");
const { escenario } = require("./db-pruebas");

test("compras concurrentes e idempotencia en PostgreSQL", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  require("dotenv").config({ quiet: true });
  const { database, piezasDisponibles } = require("../netlify/lib/database");
  const { handler } = require("../netlify/functions/crear-pedido");
  const db = database();
  const prueba = escenario(db);
  const anterior = process.env.PAGO_SIMULADO;
  process.env.PAGO_SIMULADO = "true";
  try {
    const pieza = await prueba.crearPieza();
    const solicitudes = Array.from({ length: 10 }, () => prueba.solicitud());
    const respuestas = await Promise.all(solicitudes.map((id) => handler(prueba.compra(pieza, id))));
    assert.equal(respuestas.filter((respuesta) => respuesta.statusCode === 200).length, 1);
    assert.equal(respuestas.filter((respuesta) => respuesta.statusCode === 409).length, 9);
    assert.equal(JSON.parse(respuestas.find((respuesta) => respuesta.statusCode === 200).body).total, "137.23");
    assert.equal(await db.pedidos.count({ where: { solicitud_id: { in: solicitudes } } }), 1);
    assert.equal((await piezasDisponibles(db, [pieza]))[0].stock_disponible, 0);

    const otraPieza = await prueba.crearPieza();
    const mismoId = prueba.solicitud();
    const duplicados = await Promise.all(Array.from({ length: 5 }, () => handler(prueba.compra(otraPieza, mismoId))));
    assert.deepEqual(duplicados.map((respuesta) => respuesta.statusCode), [200, 200, 200, 200, 200]);
    assert.equal(new Set(duplicados.map((respuesta) => JSON.parse(respuesta.body).pedidos[0])).size, 1);
    assert.equal(await db.pedidos.count({ where: { solicitud_id: mismoId } }), 1);
    assert.equal((await piezasDisponibles(db, [otraPieza]))[0].stock_disponible, 0);
  } finally {
    try {
      await prueba.limpiar();
    } finally {
      if (anterior === undefined) delete process.env.PAGO_SIMULADO;
      else process.env.PAGO_SIMULADO = anterior;
      await db.$disconnect();
    }
  }
});

test("el rol público no puede modificar, borrar ni registrar pagos verificados", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  require("dotenv").config({ quiet: true });
  if (!process.env.PUBLIC_TEST_DATABASE_URL) throw new Error("Falta configurar PUBLIC_TEST_DATABASE_URL para la prueba");
  const { PrismaClient } = require("@prisma/client");
  const { PrismaPg } = require("@prisma/adapter-pg");
  const { database } = require("../netlify/lib/database");
  const db = database();
  const publico = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.PUBLIC_TEST_DATABASE_URL }) });
  const prueba = escenario(db);
  const solicitud = prueba.solicitud();
  try {
    const pieza = await prueba.crearPieza();
    const adminPieza = await db.piezas.findUnique({ where: { id: pieza }, select: { nombre: true } });
    const publicaPieza = await publico.piezas.findUnique({ where: { id: pieza }, select: { nombre: true } });
    assert.deepEqual(publicaPieza, adminPieza, "Las conexiones deben apuntar a la misma base");
    const pedido = await db.pedidos.create({
      data: {
        solicitud_id: solicitud, estado: "pendiente_simulado", pago_simulado_completado: true,
        piezas_pedidos: { create: { pieza_id: pieza, cantidad: 1, precio_unitario: "137.23" } },
      },
      select: { id: true, piezas_pedidos: { select: { id: true } } },
    });
    const [identidad] = await publico.$queryRaw`SELECT current_user AS nombre`;
    assert.equal(identidad.nombre, "joyeria_publico");
    const [fabricantes] = await publico.$queryRaw`
      SELECT relrowsecurity FROM pg_class WHERE oid = 'public.fabricantes'::regclass`;
    assert.equal(fabricantes.relrowsecurity, true);
    const roles = await publico.$queryRaw`
      SELECT r.rolname,
        has_any_column_privilege(r.oid, 'public.fabricantes', 'SELECT') AS lectura,
        has_any_column_privilege(r.oid, 'public.fabricantes', 'INSERT') AS insercion,
        has_any_column_privilege(r.oid, 'public.fabricantes', 'UPDATE') AS actualizacion,
        has_any_column_privilege(r.oid, 'public.fabricantes', 'REFERENCES') AS referencias,
        has_table_privilege(r.oid, 'public.fabricantes', 'DELETE') AS borrado,
        has_table_privilege(r.oid, 'public.fabricantes', 'TRUNCATE') AS truncado,
        has_table_privilege(r.oid, 'public.fabricantes', 'TRIGGER') AS disparadores
      FROM pg_roles r WHERE r.rolname IN ('joyeria_publico', 'anon', 'authenticated')`;
    assert.ok(roles.some((rol) => rol.rolname === "joyeria_publico"));
    for (const { rolname, ...permisos } of roles) {
      assert.ok(Object.values(permisos).every((permiso) => permiso === false), rolname);
    }
    assert.deepEqual(await db.$queryRaw`SELECT id FROM public.fabricantes WHERE false`, []);

    async function denegado(consulta, mensaje = /permission denied/i) {
      await assert.rejects(
        publico.$transaction(async (tx) => {
          await consulta(tx);
          throw new Error("La operación prohibida fue autorizada");
        }),
        (error) => mensaje.test(error.message)
      );
    }
    await denegado((tx) => tx.$executeRaw`UPDATE public.pedidos SET estado = 'cancelado' WHERE id = ${pedido.id}`);
    await denegado((tx) => tx.$executeRaw`DELETE FROM public.pedidos WHERE id = ${pedido.id}`);
    await denegado((tx) => tx.$executeRaw`UPDATE public.piezas SET stock = 2 WHERE id = ${pieza}`);
    await denegado((tx) => tx.$executeRaw`DELETE FROM public.piezas WHERE id = ${pieza}`);
    await denegado((tx) => tx.$executeRaw`UPDATE public.piezas_pedidos SET cantidad = 2 WHERE id = ${pedido.piezas_pedidos[0].id}`);
    await denegado((tx) => tx.$executeRaw`DELETE FROM public.piezas_pedidos WHERE id = ${pedido.piezas_pedidos[0].id}`);
    await denegado((tx) => tx.$queryRaw`SELECT pago_id FROM public.pedidos WHERE id = ${pedido.id}`);
    await denegado((tx) => tx.$queryRaw`SELECT id FROM public.fabricantes WHERE false`);

    const rollback = new Error("Revertir inserción permitida");
    await assert.rejects(publico.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO public.pedidos (estado, pago_verificado, pago_simulado_completado, created_at)
        VALUES ('pendiente_simulado', false, true, CURRENT_TIMESTAMP)`;
      throw rollback;
    }), (error) => error === rollback);
    await denegado((tx) => tx.$executeRaw`INSERT INTO public.pedidos (estado, pago_verificado, pago_simulado_completado)
      VALUES ('pendiente_simulado', true, true)`, /row-level security/i);
  } finally {
    try {
      await prueba.limpiar();
    } finally {
      await Promise.all([db.$disconnect(), publico.$disconnect()]);
    }
  }
});
