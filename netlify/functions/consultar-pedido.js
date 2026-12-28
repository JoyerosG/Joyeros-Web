const { Prisma } = require("@prisma/client");
const { database } = require("../lib/database");
const { normalizarTelefono } = require("../lib/telefono");
const { fechaPedido, fechaValida } = require("../lib/fecha-pedido");

const resp = (statusCode, obj) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(obj),
});

function estadoPedido(pedido) {
  const estados = {
    fallido: "Pago no completado",
    confirmado: "Confirmado",
    enviado: "Enviado",
    entregado: "Entregado",
    cancelado: "Cancelado",
  };
  if (pedido.estado === "pendiente_simulado") {
    return pedido.pago_simulado_completado ? "Pago simulado exitoso; pendiente de revisión" : "Pago simulado pendiente";
  }
  if (pedido.estado === "pendiente") {
    if (pedido.pago_verificado) return "Pago confirmado; pendiente de revisión";
    if (!pedido.reserva_hasta || pedido.reserva_hasta <= new Date()) return "Pago pendiente; reserva vencida";
    return "Pago pendiente";
  }
  return estados[pedido.estado] || pedido.estado || "No disponible";
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return resp(405, { error: "Método no permitido" });
  if (typeof event.body !== "string" || event.body.length > 1024) return resp(400, { error: "Revisa los datos de consulta" });
  let datos;
  try {
    datos = JSON.parse(event.body);
  } catch {
    return resp(400, { error: "Revisa los datos de consulta" });
  }
  if (!datos || typeof datos !== "object" || Array.isArray(datos) ||
      typeof datos.numero !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(datos.numero) ||
      !fechaValida(datos.fecha)) {
    return resp(400, { error: "Revisa los datos de consulta" });
  }
  const telefono = normalizarTelefono(datos.paisTelefono, datos.telefono);
  if (!telefono) return resp(400, { error: "Revisa los datos de consulta" });

  try {
    const pedido = await database().pedidos.findUnique({
      where: { codigo_publico: datos.numero.toLowerCase() },
      select: {
        codigo_publico: true, cliente_nombre: true, cliente_telefono: true, cliente_direccion: true,
        created_at: true, estado: true, pago_verificado: true, pago_simulado_completado: true, reserva_hasta: true,
        piezas_pedidos: {
          orderBy: { id: "asc" },
          select: { cantidad: true, precio_unitario: true, pieza: { select: { nombre: true, quilates: true, foto_url: true } } },
        },
      },
    });
    if (!pedido || (pedido.cliente_telefono !== telefono && pedido.cliente_telefono !== datos.telefono) ||
        !pedido.created_at || fechaPedido(pedido.created_at) !== datos.fecha) {
      return resp(404, { error: "No encontramos un pedido con esos datos" });
    }

    let total = new Prisma.Decimal(0), tieneTotal = true;
    const piezas = pedido.piezas_pedidos.map((linea) => {
      const precio = linea.precio_unitario === null ? null : new Prisma.Decimal(linea.precio_unitario);
      if (precio === null) tieneTotal = false;
      else total = total.plus(precio.times(linea.cantidad));
      return {
        nombre: linea.pieza ? linea.pieza.nombre : "Pieza no disponible",
        quilates: linea.pieza && linea.pieza.quilates !== null ? linea.pieza.quilates.toString() : null,
        fotoUrl: linea.pieza ? linea.pieza.foto_url : null,
        cantidad: linea.cantidad,
        precioUnitario: precio === null ? null : precio.toFixed(2),
        subtotal: precio === null ? null : precio.times(linea.cantidad).toFixed(2),
      };
    });
    return resp(200, {
      pedido: {
        numero: pedido.codigo_publico, fecha: fechaPedido(pedido.created_at), estado: estadoPedido(pedido),
        nombre: pedido.cliente_nombre, telefono: pedido.cliente_telefono, direccion: pedido.cliente_direccion,
        piezas, total: tieneTotal ? total.toFixed(2) : null,
      },
    });
  } catch (error) {
    console.error("Error al consultar el pedido:", error.code || error.name);
    return resp(500, { error: "No se pudo consultar el pedido" });
  }
};
