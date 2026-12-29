const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const db = require("../netlify/lib/database");
const pago = require("../netlify/lib/procesar-pago");

const piezas = [
  { id: 1n, nombre: "Anillo", precio: "100.25", stock: 3, permite_sin_inventario: false },
  { id: 2n, nombre: "Collar", precio: "200.10", stock: 0, permite_sin_inventario: true },
];
let guardados = [], pagos = [], resultadoPago = true, ultimaReserva;
const tx = {
  $queryRaw: async () => [],
  piezas: {
    findMany: async ({ where }) => piezas.filter((p) => !where.id || where.id.in.includes(p.id)),
  },
  piezas_pedidos: {
    groupBy: async () => [{ pieza_id: 1n, _sum: { cantidad: 1 } }],
  },
  pedidos: {
    findUnique: async ({ where }) => {
      const pedido = guardados.find((p) => p.solicitud_id === where.solicitud_id);
      return pedido && { ...pedido, piezas_pedidos: pedido.piezas_pedidos.create };
    },
    create: async ({ data }) => {
      ultimaReserva = data.reserva_hasta;
      const pedido = {
        ...data, id: BigInt(12 + guardados.length), codigo_publico: randomUUID(),
        created_at: new Date("2026-12-29T04:30:00Z"), pago_verificado: false, pago_simulado_completado: false,
      };
      guardados.push(pedido);
      return { id: pedido.id, codigo_publico: pedido.codigo_publico, created_at: pedido.created_at };
    },
    updateMany: async ({ where, data }) => {
      const pedido = guardados.find((p) => p.id === where.id);
      if (pedido) Object.assign(pedido, data);
      return { count: pedido ? 1 : 0 };
    },
  },
};
db.database = () => ({ ...tx, $transaction: async (fn) => fn(tx) });
pago.procesarPago = async (datos) => { pagos.push(datos); return resultadoPago; };
const { handler } = require("../netlify/functions/crear-pedido");
const { handler: configuracion } = require("../netlify/functions/configuracion-compra");
process.env.PAGO_SIMULADO = "true";

const cliente = {
  nombre: " Prueba ", telefono: "3312345678", paisTelefono: "MX", calle: "Juárez", numeroExterior: "12",
  numeroInterior: "2", colonia: "Centro", codigoPostal: "44100", ciudad: "Guadalajara",
  estado: "Jalisco", referencias: "Portón verde",
};

function request(items, datosCliente = cliente, solicitudId = randomUUID()) {
  return { httpMethod: "POST", body: JSON.stringify({ cliente: datosCliente, items, solicitudId }) };
}
function limpiar() { guardados = []; pagos = []; resultadoPago = true; ultimaReserva = null; }

test("reserva piezas y calcula el importe en servidor antes del pago simulado", async () => {
  limpiar();
  const inicio = Date.now();
  const response = await handler(request([{ id: "1", cantidad: 2, precio: 1 }, { id: "2", cantidad: 1 }]));
  assert.equal(response.statusCode, 200);
  const resultado = JSON.parse(response.body);
  assert.equal(resultado.total, "400.60");
  assert.deepEqual(resultado.pedidos, [guardados[0].codigo_publico]);
  assert.equal(resultado.fechaCreacion, "2026-12-28");
  assert.notEqual(resultado.pedidos[0], guardados[0].solicitud_id);
  assert.equal(pagos[0].total, "400.60");
  assert.equal(guardados[0].estado, "pendiente_simulado");
  assert.equal(guardados[0].pago_verificado, false);
  assert.equal(guardados[0].pago_simulado_completado, true);
  assert.equal(guardados[0].reserva_hasta, null);
  assert.ok(ultimaReserva.getTime() >= inicio + 299000);
  assert.ok(ultimaReserva.getTime() <= Date.now() + 300000);
  assert.equal(guardados[0].cliente_telefono, "+523312345678");
  assert.equal(guardados[0].cliente_direccion, "Juárez 12, interior 2\nColonia Centro, C.P. 44100\nGuadalajara, Jalisco\nReferencias: Portón verde");
  assert.deepEqual(guardados[0].piezas_pedidos.create, [
    { pieza_id: 1n, cantidad: 2, precio_unitario: "100.25" },
    { pieza_id: 2n, cantidad: 1, precio_unitario: "200.10" },
  ]);
});

test("un pago simulado rechazado libera la reserva y no aparenta éxito al reintentar", async () => {
  limpiar();
  resultadoPago = false;
  const evento = request([{ id: "1", cantidad: 1 }]);
  assert.equal((await handler(evento)).statusCode, 503);
  assert.equal(guardados[0].estado, "fallido");
  assert.equal(guardados[0].reserva_hasta, null);
  assert.equal((await handler(evento)).statusCode, 409);
  assert.equal(pagos.length, 1);
});

test("rechaza piezas no disponibles antes de procesar el pago", async () => {
  limpiar();
  assert.equal((await handler(request([{ id: "1", cantidad: 2 }, { id: "1", cantidad: 1 }]))).statusCode, 409);
  assert.equal((await handler(request([{ id: "99", cantidad: 1 }]))).statusCode, 409);
  assert.equal(guardados.length, 0);
  assert.equal(pagos.length, 0);
});

test("el mismo intento no crea dos pedidos; el pago simulado exitoso no vence", async () => {
  limpiar();
  const id = randomUUID();
  const evento = request([{ id: "1", cantidad: 1 }], cliente, id);
  const primero = await handler(evento);
  const repetido = await handler(evento);
  assert.equal(primero.statusCode, 200);
  assert.deepEqual(JSON.parse(repetido.body).pedidos, JSON.parse(primero.body).pedidos);
  assert.equal(guardados.length, 1);
  assert.equal(pagos.length, 1);
  assert.equal((await handler(request([{ id: "2", cantidad: 1 }], cliente, id))).statusCode, 409);
  guardados[0].reserva_hasta = new Date(Date.now() - 1);
  assert.equal((await handler(evento)).statusCode, 200);
  guardados[0].estado = "confirmado";
  assert.equal((await handler(evento)).statusCode, 200);
  guardados[0].estado = "pendiente";
  guardados[0].pago_simulado_completado = false;
  guardados[0].reserva_hasta = new Date(Date.now() - 1);
  const vencido = await handler(evento);
  assert.equal(vencido.statusCode, 409);
  assert.equal(JSON.parse(vencido.body).reservaVencida, true);
  assert.equal((await handler(request([{ id: "1", cantidad: 1 }]))).statusCode, 200);
});

test("valida lada y longitud del teléfono para los cuatro países", async () => {
  for (const [paisTelefono, telefono, esperado] of [
    ["MX", "3312345678", "+523312345678"], ["US", "2125551234", "+12125551234"],
    ["GT", "12345678", "+50212345678"], ["BZ", "1234567", "+5011234567"],
  ]) {
    limpiar();
    const respuesta = await handler(request([{ id: "1", cantidad: 1 }], { ...cliente, paisTelefono, telefono }));
    assert.equal(respuesta.statusCode, 200, paisTelefono);
    assert.equal(guardados[0].cliente_telefono, esperado);
    limpiar();
    for (const invalido of [telefono.slice(1), telefono + "0", telefono.slice(0, -1) + "a", " " + telefono]) {
      assert.equal((await handler(request([{ id: "1", cantidad: 1 }], { ...cliente, paisTelefono, telefono: invalido }))).statusCode, 400, paisTelefono);
    }
    assert.equal(guardados.length, 0);
  }
  assert.equal((await handler(request([{ id: "1", cantidad: 1 }], { ...cliente, paisTelefono: "CA" }))).statusCode, 400);
});

test("valida datos de envío y permite omitir campos opcionales", async () => {
  for (const [campo, valor] of [
    ["nombre", "  "], ["telefono", ""], ["calle", ""], ["numeroExterior", ""],
    ["colonia", ""], ["codigoPostal", "1234"], ["codigoPostal", "12a45"],
    ["ciudad", ""], ["estado", ""], ["calle", "A".repeat(101)], ["numeroExterior", "1\n2"],
  ]) {
    limpiar();
    assert.equal((await handler(request([{ id: "1", cantidad: 1 }], { ...cliente, [campo]: valor }))).statusCode, 400, campo);
    assert.equal(guardados.length, 0, campo);
  }
  limpiar();
  const { numeroInterior, referencias, ...sinOpcionales } = cliente;
  assert.equal((await handler(request([{ id: "1", cantidad: 1 }], sinOpcionales))).statusCode, 200);
  assert.equal(guardados[0].cliente_direccion, "Juárez 12\nColonia Centro, C.P. 44100\nGuadalajara, Jalisco");
});

test("respeta banderas y rechaza el carrito o identificador inválido", async () => {
  limpiar();
  process.env.PAGO_SIMULADO = "false";
  try {
    assert.equal((await handler(request([{ id: "1", cantidad: 1 }]))).statusCode, 503);
    assert.equal(guardados.length, 0);
    const config = JSON.parse((await configuracion({ httpMethod: "GET" })).body);
    assert.equal(config.pagoSimulado, false);
    assert.equal(config.googlePlacesHabilitado, process.env.GOOGLE_PLACES_HABILITADO === "true");
    if (!config.googlePlacesHabilitado) assert.equal(config.googleMapsApiKey, "");
  } finally { process.env.PAGO_SIMULADO = "true"; }
  assert.equal((await handler(request([{ id: "1", cantidad: 0 }]))).statusCode, 400);
  assert.equal((await handler(request([{ id: "1", cantidad: 1 }], cliente, "invalido"))).statusCode, 400);
});
