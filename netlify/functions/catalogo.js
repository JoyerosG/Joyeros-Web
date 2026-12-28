const { database, piezasDisponibles } = require("../lib/database");

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return { statusCode: 405, body: JSON.stringify({ error: "Método no permitido" }) };
  }
  try {
    const piezas = await database().$transaction((tx) => piezasDisponibles(tx), {
      isolationLevel: "RepeatableRead",
    });
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(piezas.map((pieza) => ({
        id: pieza.id.toString(),
        nombre: pieza.nombre,
        descripcion: pieza.descripcion,
        precio: pieza.precio.toString(),
        stock: pieza.stock_disponible,
        foto_url: pieza.foto_url,
        categoria: pieza.categoria,
        quilates: pieza.quilates === null ? null : pieza.quilates.toString(),
        fotos_extra: pieza.fotos_extra,
        permite_sin_inventario: pieza.permite_sin_inventario,
        dias_fabricacion: pieza.dias_fabricacion,
      }))),
    };
  } catch (error) {
    console.error("Error al consultar el catálogo:", error.code || error.message);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "No se pudo cargar el catálogo" }),
    };
  }
};
