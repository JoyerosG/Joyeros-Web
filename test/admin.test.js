const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const db = require("../netlify/lib/database");
const fotos = require("../netlify/lib/fotos");

const codigo = randomUUID();
let pieza, pedido, reservas, escrituras, bloqueos, permisoFotos, subidas, falloConexion;
const tx = {
  $queryRaw: async (consulta) => {
    if (Array.isArray(consulta)) return [{ permitido: permisoFotos }];
    bloqueos.push(consulta.sql); return [];
  },
  piezas: {
    findUnique: async ({ where }) => pieza && where.id === pieza.id ? pieza : null,
    findMany: async ({ where }) => pieza && where.id.in.includes(pieza.id) ? [pieza] : [],
    update: async ({ data }) => {
      escrituras++;
      if (data.stock && typeof data.stock === "object") {
        if (data.stock.decrement !== undefined) pieza.stock -= data.stock.decrement;
        if (data.stock.increment !== undefined) pieza.stock += data.stock.increment;
      }
      else Object.assign(pieza, data);
      return pieza;
    },
    create: async ({ data }) => ({ ...data, id: 2n, created_at: new Date() }),
  },
  piezas_pedidos: {
    groupBy: async () => reservas ? [{ pieza_id: 1n, _sum: { cantidad: reservas } }] : [],
  },
  pedidos: {
    findUnique: async ({ where }) => where.codigo_publico === codigo ? pedido : null,
    findMany: async () => [{
      codigo_publico: codigo, estado: pedido.estado, pago_verificado: false, pago_simulado_completado: true,
      piezas_pedidos: [
        { cantidad: 2, precio_unitario: "100.25", pieza: { nombre: "Anillo" } },
        { cantidad: 1, precio_unitario: "50.10", pieza: { nombre: "Collar" } },
      ],
    }],
    update: async ({ data }) => { escrituras++; Object.assign(pedido, data); return pedido; },
  },
};
db.database = () => {
  if (falloConexion) throw Object.assign(new Error("credenciales privadas"), { code: "P1000" });
  return { ...tx, $transaction: async (fn) => fn(tx) };
};
fotos.subirFoto = async (contenido) => { subidas++; return { url: `https://example.test/${contenido}` }; };
const { handler } = require("../netlify/functions/admin");

function reiniciar() {
  pieza = {
    id: 1n, nombre: "Anillo", descripcion: null, precio: "100.25", stock: 3, foto_url: null,
    fabricante_id: null, activa: true, created_at: new Date(), categoria: "oro", quilates: null,
    fotos_extra: null, permite_sin_inventario: false, dias_fabricacion: 3,
  };
  pedido = {
    id: 10n, codigo_publico: codigo, estado: "pendiente_simulado", pago_verificado: false,
    pago_simulado_completado: true, piezas_pedidos: [{ pieza_id: 1n, cantidad: 2 }],
  };
  reservas = 2;
  escrituras = 0;
  bloqueos = [];
  permisoFotos = true;
  subidas = 0;
  falloConexion = false;
  process.env.ADMIN_HABILITADO = "true";
}

function request(datos) {
  return { httpMethod: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(datos) };
}
function datosPieza(cambios = {}) {
  return {
    nombre: "Anillo", descripcion: "", precio: "100.25", stock: 3, foto_url: "",
    fabricante_id: "", activa: true, categoria: "oro", quilates: "", fotos_extra: "",
    permite_sin_inventario: false, dias_fabricacion: 3, ...cambios,
  };
}

test("sin bandera el HTML y todas las operaciones están desactivados", async () => {
  reiniciar();
  delete process.env.ADMIN_HABILITADO;
  assert.equal((await handler({ httpMethod: "GET" })).statusCode, 404);
  assert.equal((await handler(request({ accion: "confirmar-pedido", numero: codigo }))).statusCode, 404);
  assert.equal(escrituras, 0);
  process.env.ADMIN_HABILITADO = "false";
  assert.equal((await handler(request({ accion: "listar-pedidos" }))).statusCode, 404);
});

test("informa el error de autenticación sin exponer credenciales", async () => {
  reiniciar();
  falloConexion = true;
  const respuesta = await handler(request({ accion: "guardar-pieza", id: null, pieza: datosPieza() }));
  assert.equal(respuesta.statusCode, 503);
  assert.match(JSON.parse(respuesta.body).error, /credenciales de DATABASE_URL/);
  assert.equal(respuesta.body.includes("credenciales privadas"), false);
});

test("solo permite subir fotos con el panel habilitado y un rol que administre piezas", async () => {
  reiniciar();
  permisoFotos = false;
  assert.equal((await handler(request({ accion: "subir-foto", contenido: "imagen" }))).statusCode, 403);
  assert.equal(subidas, 0);
  permisoFotos = true;
  assert.equal((await handler(request({ accion: "subir-foto", contenido: "imagen" }))).statusCode, 200);
  assert.equal(subidas, 1);
  delete process.env.ADMIN_HABILITADO;
  assert.equal((await handler(request({ accion: "subir-foto", contenido: "imagen" }))).statusCode, 404);
  assert.equal(subidas, 1);
});

test("solo confirma pedidos pagados y descuenta una sola vez", async () => {
  reiniciar();
  const confirmar = request({ accion: "confirmar-pedido", numero: codigo });
  assert.equal((await handler(confirmar)).statusCode, 200);
  assert.equal(pieza.stock, 1);
  assert.equal(pedido.estado, "confirmado");
  assert.equal(pedido.pago_verificado, false);
  assert.equal(escrituras, 2);
  assert.match(bloqueos[0], /pedidos.*FOR UPDATE/);
  assert.match(bloqueos[1], /piezas.*ORDER BY id FOR UPDATE/);
  const repetido = await handler(confirmar);
  assert.equal(JSON.parse(repetido.body).yaConfirmado, true);
  assert.equal(pieza.stock, 1);
  assert.equal(escrituras, 2);
});

test("muestra la integración y calcula el total desde los precios guardados", async () => {
  reiniciar();
  const respuesta = await handler(request({ accion: "listar-pedidos" }));
  assert.equal(respuesta.statusCode, 200);
  const listado = JSON.parse(respuesta.body).pedidos;
  assert.equal(listado[0].piezas_pedidos[0].subtotal, "200.50");
  assert.equal(listado[0].total, "250.60");
  assert.equal(listado[0].pago_simulado_completado, true);
});

test("el sobre pedido requiere stock completo y descuenta todas sus líneas", async () => {
  reiniciar();
  pieza.permite_sin_inventario = true;
  pieza.stock = 1;
  pedido.piezas_pedidos = [{ pieza_id: 1n, cantidad: 2 }, { pieza_id: 1n, cantidad: 3 }];
  assert.equal((await handler(request({ accion: "confirmar-pedido", numero: codigo }))).statusCode, 409);
  assert.equal(pieza.stock, 1);
  assert.equal(escrituras, 0);
  pieza.stock = 5;
  assert.equal((await handler(request({ accion: "confirmar-pedido", numero: codigo }))).statusCode, 200);
  assert.equal(pieza.stock, 0);
  assert.equal(pedido.estado, "confirmado");
});

test("cancelar un pedido pendiente libera su reserva sin modificar el stock físico", async () => {
  for (const estado of ["pendiente", "pendiente_simulado"]) {
    reiniciar();
    pedido.estado = estado;
    pedido.pago_verificado = estado === "pendiente";
    pedido.reserva_hasta = new Date();
    const r = await handler(request({ accion: "cancelar-pedido", numero: codigo }));
    assert.equal(r.statusCode, 200);
    assert.equal(pieza.stock, 3);
    assert.equal(pedido.estado, "cancelado");
    assert.equal(pedido.reserva_hasta, null);
    assert.equal(pedido.pago_verificado, estado === "pendiente");
    assert.equal(escrituras, 1);
  }
});

test("cancelar un pedido confirmado restituye todo el stock una sola vez", async () => {
  reiniciar();
  pedido.estado = "confirmado";
  pedido.piezas_pedidos = [{ pieza_id: 1n, cantidad: 2 }, { pieza_id: 1n, cantidad: 3 }];
  const cancelar = request({ accion: "cancelar-pedido", numero: codigo });
  assert.equal((await handler(cancelar)).statusCode, 200);
  assert.equal(pieza.stock, 8);
  assert.equal(pedido.estado, "cancelado");
  assert.equal(escrituras, 2);
  assert.match(bloqueos[0], /pedidos.*FOR UPDATE/);
  assert.match(bloqueos[1], /piezas.*ORDER BY id FOR UPDATE/);
  const repetido = await handler(cancelar);
  assert.equal(JSON.parse(repetido.body).yaCancelado, true);
  assert.equal(pieza.stock, 8);
  assert.equal(escrituras, 2);
});

test("no cancela pedidos enviados ni devuelve stock con piezas faltantes o desbordamiento", async () => {
  for (const preparar of [
    () => { pedido.estado = "enviado"; },
    () => { pedido.estado = "entregado"; },
    () => { pedido.estado = "confirmado"; pedido.piezas_pedidos[0].pieza_id = null; },
    () => { pedido.estado = "confirmado"; pedido.piezas_pedidos[0].pieza_id = 99n; },
    () => { pedido.estado = "confirmado"; pedido.piezas_pedidos = []; },
    () => { pedido.estado = "confirmado"; pieza.stock = 2147483647; },
  ]) {
    reiniciar();
    preparar();
    const anterior = pedido.estado;
    assert.equal((await handler(request({ accion: "cancelar-pedido", numero: codigo }))).statusCode, 409);
    assert.equal(pedido.estado, anterior);
    assert.equal(escrituras, 0);
  }
});

test("no confirma pagos pendientes, piezas inexistentes ni inventario insuficiente", async () => {
  for (const preparar of [
    () => { pedido.estado = "pendiente"; pedido.pago_simulado_completado = false; },
    () => { pedido.piezas_pedidos[0].pieza_id = null; },
    () => { pedido.piezas_pedidos[0].pieza_id = 99n; },
    () => { pieza.stock = 1; },
    () => { pedido.piezas_pedidos = []; },
  ]) {
    reiniciar();
    preparar();
    assert.equal((await handler(request({ accion: "confirmar-pedido", numero: codigo }))).statusCode, 409);
    assert.equal(escrituras, 0);
  }
});

test("protege las reservas y rechaza ediciones con inventario desactualizado", async () => {
  reiniciar();
  let r = await handler(request({ accion: "guardar-pieza", id: "1", stockOriginal: 2, pieza: datosPieza() }));
  assert.equal(r.statusCode, 409);
  r = await handler(request({ accion: "guardar-pieza", id: "1", stockOriginal: 3, pieza: datosPieza({ stock: 1 }) }));
  assert.equal(r.statusCode, 409);
  assert.equal(escrituras, 0);
  r = await handler(request({ accion: "guardar-pieza", id: "1", stockOriginal: 3, pieza: datosPieza({ stock: 1, permite_sin_inventario: true }) }));
  assert.equal(r.statusCode, 200);
  assert.equal(pieza.stock, 1);
});

test("valida piezas en el servidor y no acepta formularios de otros sitios", async () => {
  reiniciar();
  for (const cambios of [
    { nombre: "" }, { precio: "-1" }, { precio: "1.001" }, { stock: -1 },
    { stock: 1.2 }, { fabricante_id: "abc" }, { permite_sin_inventario: "true" },
    { dias_fabricacion: -1 }, { quilates: "1.0000001" },
  ]) {
    assert.equal((await handler(request({ accion: "guardar-pieza", id: null, pieza: datosPieza(cambios) }))).statusCode, 400);
  }
  assert.equal((await handler({ httpMethod: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).statusCode, 400);
  assert.equal((await handler(request({ accion: "guardar-pieza", id: null, pieza: datosPieza() }))).statusCode, 200);
});
