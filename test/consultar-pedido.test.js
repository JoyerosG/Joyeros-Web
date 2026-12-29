const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const db = require("../netlify/lib/database");

const codigo = randomUUID();
const registro = {
  codigo_publico: codigo, cliente_nombre: "Cliente", cliente_telefono: "+523312345678",
  cliente_direccion: "Dirección de prueba", created_at: new Date("2026-12-29T04:30:00Z"),
  estado: "pendiente_simulado", pago_verificado: false, pago_simulado_completado: true, reserva_hasta: null,
  piezas_pedidos: [
    { cantidad: 2, precio_unitario: "100.25", pieza: { nombre: "Anillo", quilates: null, foto_url: "https://example.test/anillo.jpg" } },
    { cantidad: 1, precio_unitario: "200.10", pieza: { nombre: "Collar", quilates: "1", foto_url: null } },
  ],
};
let intentos = new Map(), ahora = Date.now();
const tx = {
  pedidos: { findUnique: async ({ where }) => where.codigo_publico === codigo ? registro : null },
  $queryRaw: async (_consulta, clave, fallo) => {
    const vigentes = (intentos.get(clave) || []).filter((fecha) => fecha > ahora - 24 * 60 * 60 * 1000);
    intentos.set(clave, vigentes);
    if (vigentes.length >= 5) return [{ segundos: Math.ceil((vigentes[0] + 24 * 60 * 60 * 1000 - ahora) / 1000) }];
    if (fallo) vigentes.push(ahora);
    return [{ segundos: 0 }];
  },
};
db.database = () => ({ $transaction: async (fn) => fn(tx) });
const { handler } = require("../netlify/functions/consultar-pedido");
const consulta = { numero: codigo, paisTelefono: "MX", telefono: "3312345678", fecha: "2026-12-28" };
function request(datos, ip = "192.0.2.1") {
  return { httpMethod: "POST", headers: { "x-nf-client-connection-ip": ip }, body: JSON.stringify(datos) };
}
test.beforeEach(() => { intentos = new Map(); ahora = Date.now(); });

test("consulta solo lectura por número aleatorio, teléfono y fecha de Ciudad de México", async () => {
  const respuesta = await handler(request(consulta));
  assert.equal(respuesta.statusCode, 200);
  assert.equal(respuesta.headers["Cache-Control"], "no-store");
  const { pedido } = JSON.parse(respuesta.body);
  assert.equal(pedido.numero, codigo);
  assert.equal(pedido.fecha, "2026-12-28");
  assert.equal(pedido.estado, "Pago simulado exitoso; pendiente de revisión");
  assert.equal(pedido.direccion, "Dirección de prueba");
  assert.equal(pedido.piezas[0].subtotal, "200.50");
  assert.equal(pedido.piezas[0].fotoUrl, "https://example.test/anillo.jpg");
  assert.equal(pedido.piezas[1].fotoUrl, null);
  assert.equal(pedido.total, "400.60");
  assert.equal(Object.hasOwn(pedido, "id"), false);
  assert.equal(Object.hasOwn(pedido, "pago_verificado"), false);
});

test("muestra la pieza eliminada sin imagen en lugar de fallar", async () => {
  const pieza = registro.piezas_pedidos[0].pieza;
  registro.piezas_pedidos[0].pieza = null;
  try {
    const respuesta = await handler(request(consulta));
    const detalle = JSON.parse(respuesta.body).pedido.piezas[0];
    assert.equal(detalle.nombre, "Pieza no disponible");
    assert.equal(detalle.fotoUrl, null);
  } finally { registro.piezas_pedidos[0].pieza = pieza; }
});

test("muestra al cliente que el pedido fue cancelado", async () => {
  const estado = registro.estado;
  registro.estado = "cancelado";
  try {
    const respuesta = await handler(request(consulta));
    assert.equal(JSON.parse(respuesta.body).pedido.estado, "Cancelado");
  } finally {
    registro.estado = estado;
  }
});

test("rechaza datos ajenos con una respuesta uniforme y sin información personal", async () => {
  for (const datos of [
    { ...consulta, numero: randomUUID() },
    { ...consulta, telefono: "3312345679" },
    { ...consulta, fecha: "2026-12-29" },
  ]) {
    const respuesta = await handler(request(datos));
    assert.equal(respuesta.statusCode, 404);
    assert.deepEqual(JSON.parse(respuesta.body), { error: "No encontramos un pedido con esos datos" });
  }
});

test("valida identificador, teléfono y fechas imposibles", async () => {
  for (const datos of [
    { ...consulta, numero: "12" }, { ...consulta, fecha: "2026-02-30" },
    { ...consulta, telefono: "123" }, { ...consulta, paisTelefono: "CA" },
  ]) assert.equal((await handler(request(datos))).statusCode, 400);
  assert.equal((await handler({ httpMethod: "GET" })).statusCode, 405);
});

test("acepta teléfonos históricos sin lada y no inventa precios ausentes", async () => {
  registro.cliente_telefono = "3312345678";
  registro.piezas_pedidos[0].precio_unitario = null;
  try {
    const respuesta = await handler(request(consulta));
    assert.equal(respuesta.statusCode, 200);
    const { pedido } = JSON.parse(respuesta.body);
    assert.equal(pedido.total, null);
    assert.equal(pedido.piezas[0].subtotal, null);
  } finally {
    registro.cliente_telefono = "+523312345678";
    registro.piezas_pedidos[0].precio_unitario = "100.25";
  }
});

test("bloquea después de cinco fallos por IP durante 24 horas", async () => {
  for (let i = 0; i < 5; i++) {
    assert.equal((await handler(request({ ...consulta, telefono: "3312345679" }))).statusCode, 404);
  }
  const bloqueado = await handler(request(consulta));
  assert.equal(bloqueado.statusCode, 429);
  assert.equal(bloqueado.headers["Retry-After"], "86400");
  assert.equal((await handler(request(consulta, "192.0.2.2"))).statusCode, 200);
  ahora += 24 * 60 * 60 * 1000 - 1;
  assert.equal((await handler(request(consulta))).statusCode, 429);
  ahora += 1;
  assert.equal((await handler(request(consulta))).statusCode, 200);
});

test("cuenta solicitudes inválidas, pero no consultas exitosas", async () => {
  for (let i = 0; i < 6; i++) assert.equal((await handler(request(consulta))).statusCode, 200);
  for (let i = 0; i < 5; i++) assert.equal((await handler(request({ ...consulta, numero: "inválido" }))).statusCode, 400);
  assert.equal((await handler(request(consulta))).statusCode, 429);
});

test("usa únicamente una IP válida del proxy confiable y normaliza IPv6", async () => {
  assert.equal((await handler({ ...request(consulta), headers: { "x-forwarded-for": "192.0.2.1" } })).statusCode, 503);
  assert.equal((await handler(request(consulta, "192.0.2.1, 192.0.2.2"))).statusCode, 503);
  for (let i = 0; i < 5; i++) {
    assert.equal((await handler(request({ ...consulta, fecha: "2026-12-29" }, "::ffff:192.0.2.1"))).statusCode, 404);
  }
  assert.equal((await handler(request(consulta, "192.0.2.1"))).statusCode, 429);
});
