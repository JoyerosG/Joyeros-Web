const test = require("node:test");
const assert = require("node:assert/strict");
const db = require("../netlify/lib/database");

const piezas = [
  { id: 1n, nombre: "Anillo", precio: "100", stock: 3, permite_sin_inventario: false },
  { id: 2n, nombre: "Collar", precio: "200", stock: 0, permite_sin_inventario: true },
];
let guardados;
const tx = {
  piezas: {
    findMany: async ({ where }) => piezas.filter((p) => !where.id || where.id.in.includes(p.id)),
  },
  piezas_pedidos: {
    groupBy: async () => [{ pieza_id: 1n, _sum: { cantidad: 1 } }],
  },
  pedidos: {
    create: async ({ data }) => {
      guardados.push(data);
      return { id: 12n };
    },
  },
};
db.database = () => ({ $transaction: async (fn) => fn(tx) });
const { handler } = require("../netlify/functions/crear-pedido");

function request(items) {
  return {
    httpMethod: "POST",
    body: JSON.stringify({
      cliente: { nombre: "Prueba", telefono: "000", direccion: "Prueba" },
      items,
    }),
  };
}

test("guarda varias piezas en un pedido pendiente sin descontar stock", async () => {
  guardados = [];
  const response = await handler(request([{ id: "1", cantidad: 2 }, { id: "2", cantidad: 1 }]));
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body).pedidos, ["12"]);
  assert.equal(guardados.length, 1);
  assert.equal(guardados[0].estado, "pendiente");
  assert.deepEqual(guardados[0].piezas_pedidos.create, [
    { pieza_id: 1n, cantidad: 2, precio_unitario: "100" },
    { pieza_id: 2n, cantidad: 1, precio_unitario: "200" },
  ]);
  assert.equal(piezas[0].stock, 3);
});

test("suma duplicados y rechaza cantidades mayores al stock disponible", async () => {
  guardados = [];
  const response = await handler(request([{ id: "1", cantidad: 2 }, { id: "1", cantidad: 1 }]));
  assert.equal(response.statusCode, 409);
  assert.equal(guardados.length, 0);
});

test("rechaza datos inválidos en vez de aceptar parcialmente el carrito", async () => {
  guardados = [];
  const response = await handler(request([{ id: "1", cantidad: 1 }, { id: "2", cantidad: 0 }]));
  assert.equal(response.statusCode, 400);
  assert.equal(guardados.length, 0);
});
