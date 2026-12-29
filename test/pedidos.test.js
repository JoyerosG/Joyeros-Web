const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const db = require("../netlify/lib/database");
const pago = require("../netlify/lib/procesar-pago");

const piezas = [
  { id: 1n, nombre: "Anillo", precio: "100.25", stock: 3, activa: true, permite_sin_inventario: false },
  { id: 2n, nombre: "Collar", precio: "200.10", stock: 0, activa: true, permite_sin_inventario: true },
];
let guardados = [], pagos = [], resultadoPago = true, errorPago = false, pasos = [], conflictoUnico = false;
const tx = {
  $queryRaw: async (consulta) => { pasos.push("bloqueo"); assert.match(consulta.sql, /bloquear_piezas_para_pedido/); return []; },
  piezas: {
    findMany: async ({ where }) => {
      pasos.push("disponibilidad");
      return piezas.filter((p) => p.activa && (!where.id || where.id.in.includes(p.id)));
    },
  },
  piezas_pedidos: {
    groupBy: async () => [{ pieza_id: 1n, _sum: { cantidad: 1 } }],
  },
  pedidos: {
    findUnique: async ({ where, select }) => {
      pasos.push("consulta");
      assert.equal(select.estado, true);
      const pedido = guardados.find((p) => p.solicitud_id === where.solicitud_id);
      return pedido && { ...pedido, piezas_pedidos: pedido.piezas_pedidos.create };
    },
    create: async ({ data }) => {
      pasos.push("insertar");
      const pedido = {
        ...data, id: BigInt(12 + guardados.length), codigo_publico: randomUUID(),
        created_at: new Date("2026-12-29T04:30:00Z"),
      };
      guardados.push(pedido);
      if (conflictoUnico) {
        if (conflictoUnico === "cancelado") pedido.estado = "cancelado";
        throw Object.assign(new Error("Conflicto simulado"), { code: "P2002" });
      }
      return { id: pedido.id, codigo_publico: pedido.codigo_publico, created_at: pedido.created_at };
    },
  },
};
db.database = () => ({
  ...tx,
  $transaction: async (fn, opciones) => {
    assert.deepEqual(opciones, { isolationLevel: "ReadCommitted", maxWait: 30000, timeout: 30000 });
    return fn(tx);
  },
});
pago.procesarPago = async (datos) => {
  pasos.push("pago"); pagos.push(datos);
  if (errorPago) throw errorPago === "nulo" ? null : new Error("Fallo simulado");
  return resultadoPago;
};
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
function limpiar() { guardados = []; pagos = []; resultadoPago = true; errorPago = false; pasos = []; conflictoUnico = false; }

test("bloquea, valida y procesa el pago antes de insertar con datos de envío y precios de servidor", async () => {
  limpiar();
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
  assert.equal(Object.hasOwn(guardados[0], "reserva_hasta"), false);
  assert.deepEqual(pasos, ["consulta", "bloqueo", "consulta", "disponibilidad", "pago", "insertar"]);
  assert.equal(guardados[0].cliente_telefono, "+523312345678");
  assert.equal(guardados[0].cliente_direccion, "Juárez 12, interior 2\nColonia Centro, C.P. 44100\nGuadalajara, Jalisco\nReferencias: Portón verde");
  assert.deepEqual(
    ["calle", "numero_exterior", "numero_interior", "colonia", "codigo_postal", "municipio", "estado_envio", "pais", "referencias"]
      .map((campo) => guardados[0][campo]),
    ["Juárez", "12", "2", "Centro", "44100", "Guadalajara", "Jalisco", "MX", "Portón verde"]
  );
  assert.deepEqual(guardados[0].piezas_pedidos.create, [
    { pieza_id: 1n, cantidad: 2, precio_unitario: "100.25" },
    { pieza_id: 2n, cantidad: 1, precio_unitario: "200.10" },
  ]);
});

test("pago rechazado o con error no inserta y permite reintentar", async () => {
  for (const lanza of [false, true, "nulo"]) {
    limpiar();
    resultadoPago = false;
    errorPago = lanza;
    const evento = request([{ id: "1", cantidad: 1 }]);
    assert.equal((await handler(evento)).statusCode, 503);
    assert.equal(guardados.length, 0);
    resultadoPago = true;
    errorPago = false;
    assert.equal((await handler(evento)).statusCode, 200);
    assert.equal(guardados.length, 1);
    assert.equal(pagos.length, 2);
  }
});

test("rechaza piezas no disponibles antes de procesar el pago", async () => {
  limpiar();
  assert.equal((await handler(request([{ id: "1", cantidad: 2 }, { id: "1", cantidad: 1 }]))).statusCode, 409);
  assert.equal((await handler(request([{ id: "99", cantidad: 1 }]))).statusCode, 409);
  assert.equal(guardados.length, 0);
  assert.equal(pagos.length, 0);
});

test("el mismo intento devuelve el pedido y rechaza datos distintos", async () => {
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
  guardados[0].estado = "confirmado";
  assert.equal((await handler(evento)).statusCode, 200);
  assert.equal(pagos.length, 1);
});

test("un conflicto P2002 relee el pedido por solicitud_id", async () => {
  limpiar();
  conflictoUnico = true;
  const respuesta = await handler(request([{ id: "1", cantidad: 1 }]));
  assert.equal(respuesta.statusCode, 200);
  assert.deepEqual(JSON.parse(respuesta.body).pedidos, [guardados[0].codigo_publico]);
});

test("un reintento de un pedido cancelado no devuelve éxito ni procesa otro pago", async () => {
  limpiar();
  const evento = request([{ id: "1", cantidad: 1 }]);
  assert.equal((await handler(evento)).statusCode, 200);
  guardados[0].estado = "cancelado";
  const respuesta = await handler(evento);
  assert.equal(respuesta.statusCode, 409);
  assert.equal(JSON.parse(respuesta.body).pedidoCancelado, true);
  assert.equal(guardados.length, 1);
  assert.equal(pagos.length, 1);
});

test("un conflicto P2002 también rechaza un pedido ya cancelado", async () => {
  limpiar();
  conflictoUnico = "cancelado";
  const respuesta = await handler(request([{ id: "1", cantidad: 1 }]));
  assert.equal(respuesta.statusCode, 409);
  assert.equal(JSON.parse(respuesta.body).pedidoCancelado, true);
});

test("solo los pedidos pagados se descuentan de disponibilidad", async () => {
  let where;
  await db.reservasPorPieza({ piezas_pedidos: { groupBy: async (consulta) => { where = consulta.where; return []; } } }, [1n]);
  assert.deepEqual(where.pedido.OR, [
    { estado: "pendiente", pago_verificado: true },
    { estado: "pendiente_simulado", pago_simulado_completado: true },
  ]);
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
  assert.equal(guardados[0].numero_interior, null);
  assert.equal(guardados[0].referencias, null);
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
