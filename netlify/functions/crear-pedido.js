const { database, piezasDisponibles } = require("../lib/database");

const resp = (statusCode, obj) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(obj),
});

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return resp(405, { error: "Método no permitido" });

  let datos;
  try {
    datos = JSON.parse(event.body);
  } catch {
    return resp(400, { error: "Datos inválidos" });
  }
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
    return resp(400, { error: "Datos inválidos" });
  }

  const c = datos.cliente;
  if (!c || typeof c.nombre !== "string" || typeof c.telefono !== "string" || typeof c.direccion !== "string") {
    return resp(400, { error: "Completa tus datos" });
  }
  const nombre = c.nombre.trim();
  const telefono = c.telefono.trim();
  const direccion = c.direccion.trim();
  if (!nombre || nombre.length > 120 || !telefono || telefono.length > 30 || !direccion || direccion.length > 300) {
    return resp(400, { error: "Completa tus datos" });
  }
  if (!Array.isArray(datos.items) || !datos.items.length || datos.items.length > 50) {
    return resp(400, { error: "El carrito está vacío o es demasiado grande" });
  }

  const cantidades = new Map();
  for (const item of datos.items) {
    if (!item || (typeof item.id !== "string" && !Number.isSafeInteger(item.id)) ||
        !/^[1-9]\d{0,18}$/.test(String(item.id)) ||
        !Number.isInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 10) {
      return resp(400, { error: "El carrito contiene datos inválidos" });
    }
    const id = BigInt(item.id);
    if (id > 9223372036854775807n) return resp(400, { error: "El carrito contiene datos inválidos" });
    const cantidad = (cantidades.get(id) || 0) + item.cantidad;
    if (cantidad > 10) return resp(400, { error: "Puedes pedir hasta 10 unidades de cada pieza" });
    cantidades.set(id, cantidad);
  }

  try {
    const pedido = await database().$transaction(async (tx) => {
      const piezas = await piezasDisponibles(tx, Array.from(cantidades.keys()));
      const mapa = new Map(piezas.map((pieza) => [pieza.id, pieza]));
      for (const [id, cantidad] of cantidades) {
        const pieza = mapa.get(id);
        if (!pieza) return { error: "Una pieza ya no está disponible" };
        if (!pieza.permite_sin_inventario && pieza.stock_disponible < cantidad) {
          return { error: `No hay suficiente stock de ${pieza.nombre}` };
        }
      }
      const guardado = await tx.pedidos.create({
        data: {
          cliente_nombre: nombre,
          cliente_telefono: telefono,
          cliente_direccion: direccion,
          estado: "pendiente",
          piezas_pedidos: {
            create: Array.from(cantidades, ([id, cantidad]) => ({
              pieza_id: id,
              cantidad,
              precio_unitario: mapa.get(id).precio,
            })),
          },
        },
        select: { id: true },
      });
      return { id: guardado.id };
    }, { isolationLevel: "RepeatableRead" });

    if (pedido.error) return resp(409, { error: pedido.error });
    return resp(200, { ok: true, pedidos: [pedido.id.toString()] });
  } catch (error) {
    console.error("Error al crear el pedido:", error.code || error.message);
    return resp(500, { error: "No se pudo guardar el pedido" });
  }
};
