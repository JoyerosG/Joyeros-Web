const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

test("confirmaciones, cancelaciones y compra simultáneas en PostgreSQL aislado", {
  skip: process.env.RUN_ADMIN_DB_INTEGRATION !== "true",
}, async () => {
  const url = new URL(process.env.ADMIN_TEST_DATABASE_URL || "");
  const nombre = decodeURIComponent(url.pathname.slice(1));
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) || !/(^|_)test($|_)/i.test(nombre)) {
    throw new Error("ADMIN_TEST_DATABASE_URL debe apuntar a una base local desechable cuyo nombre incluya test");
  }
  process.env.DATABASE_URL = url.toString();
  process.env.ADMIN_HABILITADO = "true";
  process.env.PAGO_SIMULADO = "true";
  const { database, piezasDisponibles } = require("../netlify/lib/database");
  const { handler: admin } = require("../netlify/functions/admin");
  const { handler: comprar } = require("../netlify/functions/crear-pedido");
  const db = database();
  const solicitud = randomUUID();
  let pieza, pedido, pedidoEnCarrera;
  try {
    pieza = await db.piezas.create({
      data: { nombre: `[PRUEBA NO COMPRAR ${randomUUID()}]`, precio: "100.25", stock: 1, activa: true },
    });
    pedido = await db.pedidos.create({
      data: {
        estado: "pendiente_simulado", pago_simulado_completado: true,
        piezas_pedidos: { create: { pieza_id: pieza.id, cantidad: 1, precio_unitario: "100.25" } },
      },
    });
    const confirmar = {
      httpMethod: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion: "confirmar-pedido", numero: pedido.codigo_publico }),
    };
    const compra = {
      httpMethod: "POST", body: JSON.stringify({
        solicitudId: solicitud,
        cliente: {
          nombre: "Prueba", telefono: "3312345678", paisTelefono: "MX", calle: "Prueba",
          numeroExterior: "1", colonia: "Prueba", codigoPostal: "44100", ciudad: "Prueba", estado: "Prueba",
        },
        items: [{ id: pieza.id.toString(), cantidad: 1 }],
      }),
    };
    const [primera, segunda, venta] = await Promise.all([admin(confirmar), admin(confirmar), comprar(compra)]);
    assert.deepEqual([primera.statusCode, segunda.statusCode], [200, 200]);
    assert.deepEqual([JSON.parse(primera.body).yaConfirmado, JSON.parse(segunda.body).yaConfirmado].sort(), [false, true]);
    assert.equal(venta.statusCode, 409);
    assert.equal((await db.piezas.findUnique({ where: { id: pieza.id } })).stock, 0);
    assert.equal((await piezasDisponibles(db, [pieza.id]))[0].stock_disponible, 0);
    const cancelar = {
      httpMethod: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion: "cancelar-pedido", numero: pedido.codigo_publico }),
    };
    const cancelaciones = await Promise.all([admin(cancelar), admin(cancelar)]);
    assert.deepEqual(cancelaciones.map((r) => r.statusCode), [200, 200]);
    assert.deepEqual(cancelaciones.map((r) => JSON.parse(r.body).yaCancelado).sort(), [false, true]);
    assert.equal((await db.piezas.findUnique({ where: { id: pieza.id } })).stock, 1);
    assert.equal((await piezasDisponibles(db, [pieza.id]))[0].stock_disponible, 1);

    pedidoEnCarrera = await db.pedidos.create({
      data: {
        estado: "pendiente_simulado", pago_simulado_completado: true,
        piezas_pedidos: { create: { pieza_id: pieza.id, cantidad: 1, precio_unitario: "100.25" } },
      },
    });
    const evento = (accion) => ({
      httpMethod: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion, numero: pedidoEnCarrera.codigo_publico }),
    });
    const [confirmacion, cancelacion] = await Promise.all([
      admin(evento("confirmar-pedido")), admin(evento("cancelar-pedido")),
    ]);
    assert.ok([200, 409].includes(confirmacion.statusCode));
    assert.equal(cancelacion.statusCode, 200);
    assert.equal((await db.pedidos.findUnique({ where: { id: pedidoEnCarrera.id } })).estado, "cancelado");
    assert.equal((await db.piezas.findUnique({ where: { id: pieza.id } })).stock, 1);
  } finally {
    try {
      if (pieza) {
        await db.piezas_pedidos.deleteMany({ where: { pieza_id: pieza.id, pedido: { solicitud_id: solicitud } } });
        await db.pedidos.deleteMany({ where: { solicitud_id: solicitud, piezas_pedidos: { none: {} } } });
      }
      if (pedido) {
        await db.piezas_pedidos.deleteMany({ where: { pedido_id: pedido.id } });
        await db.pedidos.deleteMany({ where: { id: pedido.id, piezas_pedidos: { none: {} } } });
      }
      if (pedidoEnCarrera) {
        await db.piezas_pedidos.deleteMany({ where: { pedido_id: pedidoEnCarrera.id } });
        await db.pedidos.deleteMany({ where: { id: pedidoEnCarrera.id, piezas_pedidos: { none: {} } } });
      }
      if (pieza) {
        const eliminado = await db.piezas.deleteMany({ where: { id: pieza.id, piezas_pedidos: { none: {} } } });
        if (eliminado.count !== 1) throw new Error("Revisa la pieza de prueba y sus pedidos asociados");
      }
    } finally {
      await db.$disconnect();
    }
  }
});
