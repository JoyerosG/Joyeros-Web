const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");

let client;

function database() {
  if (!process.env.DATABASE_URL) throw new Error("Falta configurar DATABASE_URL");
  if (!client) {
    const adapter = new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      max: 2,
      connectionTimeoutMillis: 10000,
    });
    client = new PrismaClient({ adapter });
  }
  return client;
}

async function reservasPorPieza(tx, ids) {
  const reservas = await tx.piezas_pedidos.groupBy({
    by: ["pieza_id"],
    where: {
      pieza_id: { in: ids },
      pedido: {
        OR: [
          { estado: "pendiente", pago_verificado: true },
          { estado: "pendiente_simulado", pago_simulado_completado: true },
        ],
      },
    },
    _sum: { cantidad: true },
  });
  return new Map(reservas.map((reserva) => [reserva.pieza_id, reserva._sum.cantidad || 0]));
}

async function piezasDisponibles(tx, ids) {
  const where = { activa: true };
  if (ids) where.id = { in: ids };
  const piezas = await tx.piezas.findMany({
    where,
    orderBy: { created_at: "asc" },
    select: {
      id: true, nombre: true, descripcion: true, precio: true, stock: true, foto_url: true,
      categoria: true, quilates: true, fotos_extra: true, permite_sin_inventario: true, dias_fabricacion: true,
    },
  });
  const reservadas = await reservasPorPieza(tx, piezas.map((pieza) => pieza.id));
  return piezas.map((pieza) => ({
    ...pieza,
    stock_disponible: Math.max(0, pieza.stock - (reservadas.get(pieza.id) || 0)),
  }));
}

module.exports = { database, piezasDisponibles, reservasPorPieza };
