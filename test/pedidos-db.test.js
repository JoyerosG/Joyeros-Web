const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

test("reservas concurrentes, idempotencia y vencimiento en PostgreSQL", {
  skip: process.env.RUN_PEDIDOS_DB_INTEGRATION !== "true",
}, async () => {
  require("dotenv").config({ quiet: true });
  const { database, piezasDisponibles } = require("../netlify/lib/database");
  const { handler } = require("../netlify/functions/crear-pedido");
  const db = database();
  const solicitudes = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const anterior = process.env.PAGO_SIMULADO;
  process.env.PAGO_SIMULADO = "true";
  let pieza;
  try {
    pieza = await db.piezas.create({
      data: { nombre: `[PRUEBA NO COMPRAR ${randomUUID()}]`, precio: "137.23", stock: 1, activa: true },
      select: { id: true },
    });
    const cliente = {
      nombre: "Prueba de integración", telefono: "3312345678", paisTelefono: "MX", calle: "Prueba",
      numeroExterior: "1", colonia: "Prueba", codigoPostal: "64000",
      ciudad: "Prueba", estado: "Prueba",
    };
    const evento = (solicitudId) => ({
      httpMethod: "POST",
      body: JSON.stringify({ solicitudId, cliente, items: [{ id: pieza.id.toString(), cantidad: 1, precio: 0 }] }),
    });
    const respuestas = await Promise.all(solicitudes.slice(0, 2).map((id) => handler(evento(id))));
    assert.deepEqual(respuestas.map((r) => r.statusCode).sort(), [200, 409]);
    const ganador = respuestas.findIndex((r) => r.statusCode === 200);
    const pedido = JSON.parse(respuestas[ganador].body);
    assert.equal(pedido.total, "137.23");
    const duplicado = await handler(evento(solicitudes[ganador]));
    assert.equal(duplicado.statusCode, 200);
    assert.deepEqual(JSON.parse(duplicado.body).pedidos, pedido.pedidos);
    assert.equal((await piezasDisponibles(db, [pieza.id]))[0].stock_disponible, 0);
    await db.pedidos.update({
      where: { solicitud_id: solicitudes[ganador] },
      data: { reserva_hasta: new Date(Date.now() - 1000) },
    });
    assert.equal((await piezasDisponibles(db, [pieza.id]))[0].stock_disponible, 0);
    assert.equal((await handler(evento(solicitudes[ganador]))).statusCode, 200);
    await db.pedidos.update({
      where: { solicitud_id: solicitudes[ganador] },
      data: { estado: "pendiente", pago_simulado_completado: false },
    });
    assert.equal((await handler(evento(solicitudes[ganador]))).statusCode, 409);
    assert.equal((await piezasDisponibles(db, [pieza.id]))[0].stock_disponible, 1);
    assert.equal((await handler(evento(solicitudes[2]))).statusCode, 200);
    await db.pedidos.update({
      where: { solicitud_id: solicitudes[2] },
      data: { estado: "pendiente", pago_simulado_completado: false, reserva_hasta: new Date(Date.now() - 1000) },
    });
    const doble = await Promise.all([handler(evento(solicitudes[3])), handler(evento(solicitudes[3]))]);
    assert.ok(doble.some((r) => r.statusCode === 200));
    assert.ok(doble.every((r) => r.statusCode === 200 || r.statusCode === 409));
    assert.equal(await db.pedidos.count({ where: { solicitud_id: solicitudes[3] } }), 1);
    assert.equal((await handler(evento(solicitudes[3]))).statusCode, 200);
    assert.equal((await db.piezas.findUnique({ where: { id: pieza.id } })).stock, 1);
  } finally {
    try {
      if (pieza) {
        await db.piezas_pedidos.deleteMany({
          where: { pieza_id: pieza.id, pedido: { solicitud_id: { in: solicitudes } } },
        });
        await db.pedidos.deleteMany({
          where: { solicitud_id: { in: solicitudes }, piezas_pedidos: { none: {} } },
        });
        const eliminado = await db.piezas.deleteMany({
          where: { id: pieza.id, piezas_pedidos: { none: {} } },
        });
        if (eliminado.count !== 1) throw new Error("No se pudo limpiar la pieza de prueba; revisa sus pedidos asociados");
      }
    } finally {
      if (anterior === undefined) delete process.env.PAGO_SIMULADO;
      else process.env.PAGO_SIMULADO = anterior;
      await db.$disconnect();
    }
  }
});
