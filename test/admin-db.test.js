const test = require("node:test");
const assert = require("node:assert/strict");
const { escenario } = require("./db-pruebas");

test("no intenta limpiar la base si no se creó ningún registro", async () => {
  await escenario({}).limpiar();
});

test("compra, confirmación y cancelación simultáneas en PostgreSQL", {
  skip: process.env.RUN_DB_TESTS !== "true",
}, async () => {
  require("dotenv").config({ quiet: true });
  const { database, piezasDisponibles } = require("../netlify/lib/database");
  const { handler: admin } = require("../netlify/functions/admin");
  const { handler: comprar } = require("../netlify/functions/crear-pedido");
  const db = database();
  const prueba = escenario(db);
  const valoresAnteriores = { admin: process.env.ADMIN_HABILITADO, pago: process.env.PAGO_SIMULADO };
  process.env.ADMIN_HABILITADO = "true";
  process.env.PAGO_SIMULADO = "true";
  try {
    const pieza = await prueba.crearPieza();
    const compraInicial = prueba.compra(pieza, prueba.solicitud());
    const inicial = await comprar(compraInicial);
    assert.equal(inicial.statusCode, 200);
    const numero = JSON.parse(inicial.body).pedidos[0];
    const operacion = (accion) => ({
      httpMethod: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion, numero }),
    });
    const nuevaSolicitud = prueba.solicitud();
    const [confirmacion, cancelacion, venta] = await Promise.all([
      admin(operacion("confirmar-pedido")),
      admin(operacion("cancelar-pedido")),
      comprar(prueba.compra(pieza, nuevaSolicitud)),
    ]);
    assert.ok([200, 409].includes(confirmacion.statusCode));
    assert.equal(cancelacion.statusCode, 200);
    assert.ok([200, 409].includes(venta.statusCode));
    const pedido = await db.pedidos.findUnique({ where: { codigo_publico: numero }, select: { estado: true } });
    assert.equal(pedido.estado, "cancelado");
    const reintento = await comprar(compraInicial);
    assert.equal(reintento.statusCode, 409);
    assert.equal(JSON.parse(reintento.body).pedidoCancelado, true);
    const stock = (await db.piezas.findUnique({ where: { id: pieza }, select: { stock: true } })).stock;
    assert.equal(stock, 1);
    const reservas = await db.pedidos.count({
      where: { solicitud_id: nuevaSolicitud, estado: "pendiente_simulado", pago_simulado_completado: true },
    });
    assert.equal(reservas, venta.statusCode === 200 ? 1 : 0);
    assert.equal((await piezasDisponibles(db, [pieza]))[0].stock_disponible, stock - reservas);

    const otraPieza = await prueba.crearPieza();
    const otro = await comprar(prueba.compra(otraPieza, prueba.solicitud()));
    assert.equal(otro.statusCode, 200);
    const otroNumero = JSON.parse(otro.body).pedidos[0];
    const evento = (accion) => ({
      httpMethod: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion, numero: otroNumero }),
    });
    const confirmaciones = await Promise.all([admin(evento("confirmar-pedido")), admin(evento("confirmar-pedido"))]);
    assert.deepEqual(confirmaciones.map((respuesta) => respuesta.statusCode), [200, 200]);
    assert.deepEqual(confirmaciones.map((respuesta) => JSON.parse(respuesta.body).yaConfirmado).sort(), [false, true]);
    assert.equal((await db.piezas.findUnique({ where: { id: otraPieza }, select: { stock: true } })).stock, 0);
    const cancelaciones = await Promise.all([admin(evento("cancelar-pedido")), admin(evento("cancelar-pedido"))]);
    assert.deepEqual(cancelaciones.map((respuesta) => respuesta.statusCode), [200, 200]);
    assert.deepEqual(cancelaciones.map((respuesta) => JSON.parse(respuesta.body).yaCancelado).sort(), [false, true]);
    assert.equal((await db.piezas.findUnique({ where: { id: otraPieza }, select: { stock: true } })).stock, 1);
  } finally {
    try {
      await prueba.limpiar();
    } finally {
      if (valoresAnteriores.admin === undefined) delete process.env.ADMIN_HABILITADO;
      else process.env.ADMIN_HABILITADO = valoresAnteriores.admin;
      if (valoresAnteriores.pago === undefined) delete process.env.PAGO_SIMULADO;
      else process.env.PAGO_SIMULADO = valoresAnteriores.pago;
      await db.$disconnect();
    }
  }
});
