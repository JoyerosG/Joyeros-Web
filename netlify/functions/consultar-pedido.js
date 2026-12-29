const { Prisma } = require("@prisma/client");
const { database } = require("../lib/database");
const { normalizarTelefono } = require("../lib/telefono");
const { fechaPedido, fechaValida } = require("../lib/fecha-pedido");
const { createHash } = require("node:crypto");
const { isIP } = require("node:net");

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

function identificadorIp(event) {
  const ip = event.headers && event.headers["x-nf-client-connection-ip"];
  if (typeof ip !== "string" || !isIP(ip)) return null;
  let normalizada = ip;
  if (isIP(ip) === 6) {
    try {
      normalizada = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    } catch {
      return null;
    }
    if (normalizada.startsWith("::ffff:")) {
      const partes = normalizada.slice(7).split(":").map((parte) => parseInt(parte, 16));
      if (partes.length === 2) {
        normalizada = [partes[0] >> 8, partes[0] & 255, partes[1] >> 8, partes[1] & 255].join(".");
      }
    }
  }
  return createHash("sha256").update(normalizada).digest("hex");
}

function validarConsulta(body) {
  if (typeof body !== "string" || body.length > 1024) return null;
  let datos;
  try {
    datos = JSON.parse(body);
  } catch {
    return null;
  }
  if (!datos || typeof datos !== "object" || Array.isArray(datos) ||
      typeof datos.numero !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(datos.numero) ||
      !fechaValida(datos.fecha)) return null;
  const telefono = normalizarTelefono(datos.paisTelefono, datos.telefono);
  if (!telefono) return null;
  return { ...datos, telefonoNormalizado: telefono };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return resp(405, { error: "Método no permitido" });
  const clave = identificadorIp(event);
  if (!clave) return resp(503, { error: "No se pudo verificar la conexión. Inténtalo más tarde" });
  const datos = validarConsulta(event.body);

  try {
    const resultado = await database().$transaction(async (tx) => {
      const [limite] = await tx.$queryRaw`SELECT public.limitar_consulta_pedido(${clave}, ${false}) AS segundos`;
      if (!limite || !Number.isInteger(limite.segundos) || limite.segundos < 0) {
        throw new Error("Respuesta inválida del límite de consultas");
      }
      if (limite.segundos > 0) return { espera: limite.segundos };
      if (!datos) {
        await tx.$queryRaw`SELECT public.limitar_consulta_pedido(${clave}, ${true})`;
        return { error: 400 };
      }
      const pedido = await tx.pedidos.findUnique({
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
      if (!pedido || (pedido.cliente_telefono !== datos.telefonoNormalizado && pedido.cliente_telefono !== datos.telefono) ||
          !pedido.created_at || fechaPedido(pedido.created_at) !== datos.fecha) {
        await tx.$queryRaw`SELECT public.limitar_consulta_pedido(${clave}, ${true})`;
        return { error: 404 };
      }
      return { pedido };
    }, { isolationLevel: "ReadCommitted", maxWait: 30000, timeout: 30000 });
    if (resultado.espera) {
      const respuesta = resp(429, { error: "Demasiados intentos. Inténtalo nuevamente más tarde" });
      respuesta.headers["Retry-After"] = String(resultado.espera);
      return respuesta;
    }
    if (resultado.error === 400) return resp(400, { error: "Revisa los datos de consulta" });
    if (resultado.error === 404) {
      return resp(404, { error: "No encontramos un pedido con esos datos" });
    }
    const pedido = resultado.pedido;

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
