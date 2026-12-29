const { randomUUID } = require("node:crypto");

function escenario(db) {
  const piezas = [];
  const solicitudes = [];

  function solicitud() {
    const id = randomUUID();
    solicitudes.push(id);
    return id;
  }

  async function crearPieza(stock = 1) {
    const pieza = await db.piezas.create({
      data: { nombre: `[PRUEBA NO COMPRAR ${randomUUID()}]`, precio: "137.23", stock, activa: true },
      select: { id: true },
    });
    piezas.push(pieza.id);
    return pieza.id;
  }

  function compra(pieza, solicitudId) {
    return {
      httpMethod: "POST",
      body: JSON.stringify({
        solicitudId,
        cliente: {
          nombre: "Prueba de integración", telefono: "3312345678", paisTelefono: "MX", calle: "Prueba",
          numeroExterior: "1", colonia: "Prueba", codigoPostal: "44100", ciudad: "Prueba", estado: "Prueba",
        },
        items: [{ id: pieza.toString(), cantidad: 1, precio: 0 }],
      }),
    };
  }

  async function limpiar() {
    if (!piezas.length && !solicitudes.length) return;
    let pedidos = [];
    try {
      pedidos = await db.pedidos.findMany({
        where: { solicitud_id: { in: solicitudes } }, select: { id: true },
      });
      const ids = pedidos.map((pedido) => pedido.id);
      await db.$transaction(async (tx) => {
        await tx.piezas_pedidos.deleteMany({ where: { pedido_id: { in: ids }, pieza_id: { in: piezas } } });
        const borrados = await tx.pedidos.deleteMany({ where: { id: { in: ids }, piezas_pedidos: { none: {} } } });
        if (borrados.count !== ids.length) throw new Error("Hay pedidos de prueba con líneas ajenas");
        const eliminadas = await tx.piezas.deleteMany({ where: { id: { in: piezas }, piezas_pedidos: { none: {} } } });
        if (eliminadas.count !== piezas.length) throw new Error("Hay piezas de prueba con líneas ajenas");
      });
    } catch (error) {
      throw new Error(
        `No se limpiaron los registros de prueba. Piezas: ${piezas.join(", ")}; ` +
        `pedidos: ${pedidos.map((pedido) => pedido.id).join(", ")}; solicitudes: ${solicitudes.join(", ")}`,
        { cause: error }
      );
    }
  }

  return { piezas, solicitudes, solicitud, crearPieza, compra, limpiar };
}

module.exports = { escenario };
