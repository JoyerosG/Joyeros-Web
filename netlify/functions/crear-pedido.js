const { database, piezasDisponibles } = require("../lib/database");
const { procesarPago } = require("../lib/procesar-pago");
const { Prisma } = require("@prisma/client");
const { createHash } = require("node:crypto");
const { normalizarTelefono } = require("../lib/telefono");
const { fechaPedido } = require("../lib/fecha-pedido");

const resp = (statusCode, obj) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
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
  if (typeof datos.solicitudId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(datos.solicitudId)) {
    return resp(400, { error: "Identificador de compra inválido" });
  }

  const c = datos.cliente;
  const campos = {
    nombre: [120, true], telefono: [10, true], calle: [100, true],
    numeroExterior: [20, true], numeroInterior: [20, false], colonia: [100, true],
    codigoPostal: [5, true], ciudad: [100, true], estado: [100, true],
    referencias: [200, false],
  };
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    return resp(400, { error: "Completa tus datos" });
  }
  const cliente = {};
  for (const [campo, [maximo, requerido]] of Object.entries(campos)) {
    const valor = !requerido && c[campo] === undefined ? "" : c[campo];
    if (typeof valor !== "string" || valor.length > maximo ||
        (campo !== "referencias" && /[\r\n]/.test(valor))) {
      return resp(400, { error: "Revisa los datos de envío" });
    }
    cliente[campo] = valor.trim();
    if (requerido && !cliente[campo]) return resp(400, { error: "Completa tus datos de envío" });
  }
  cliente.telefono = normalizarTelefono(c.paisTelefono, c.telefono);
  if (!cliente.telefono) return resp(400, { error: "Ingresa un teléfono válido para el país seleccionado" });
  if (!/^\d{5}$/.test(cliente.codigoPostal)) return resp(400, { error: "El código postal debe tener 5 dígitos" });
  const direccion = [
    `${cliente.calle} ${cliente.numeroExterior}${cliente.numeroInterior ? `, interior ${cliente.numeroInterior}` : ""}`,
    `Colonia ${cliente.colonia}, C.P. ${cliente.codigoPostal}`,
    `${cliente.ciudad}, ${cliente.estado}`,
    cliente.referencias ? `Referencias: ${cliente.referencias}` : "",
  ].filter(Boolean).join("\n");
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

  const solicitudId = datos.solicitudId.toLowerCase();
  const hash = createHash("sha256").update(JSON.stringify({
    cliente,
    items: Array.from(cantidades, ([id, cantidad]) => [id.toString(), cantidad])
      .sort((a, b) => a[0].localeCompare(b[0])),
  })).digest("hex");
  const seleccionPedido = {
    id: true, codigo_publico: true, created_at: true, solicitud_hash: true, reserva_hasta: true, estado: true, pago_verificado: true,
    pago_simulado_completado: true,
    piezas_pedidos: { select: { cantidad: true, precio_unitario: true } },
  };
  function pedidoExistente(pedido) {
    if (pedido.solicitud_hash !== hash) return { error: "Este intento de compra corresponde a otros datos", codigo: 409 };
    const simulado = pedido.pago_simulado_completado &&
      (pedido.estado === "pendiente_simulado" || pedido.estado === "confirmado");
    const confirmado = pedido.estado === "confirmado" && pedido.pago_verificado;
    if (!simulado && !confirmado && (pedido.estado !== "pendiente" ||
        (!pedido.pago_verificado && (!pedido.reserva_hasta || pedido.reserva_hasta <= new Date())))) {
      return { error: "La reserva venció. Revisa la disponibilidad y vuelve a intentarlo", codigo: 409, reservaVencida: true };
    }
    if (!pedido.pago_verificado && !pedido.pago_simulado_completado) {
      return { error: "La compra sigue en proceso. Inténtalo nuevamente en unos momentos", codigo: 409 };
    }
    const total = pedido.piezas_pedidos.reduce(
      (suma, pieza) => suma.plus(new Prisma.Decimal(pieza.precio_unitario).times(pieza.cantidad)),
      new Prisma.Decimal(0)
    );
    return { id: pedido.id, codigo: pedido.codigo_publico, fecha: pedido.created_at, total: total.toFixed(2), reservaHasta: pedido.reserva_hasta };
  }

  try {
    if (process.env.PAGO_SIMULADO !== "true") return resp(503, { error: "El pago no está disponible" });
    const db = database();
    let pedido;
    try {
      pedido = await db.$transaction(async (tx) => {
        let anterior = await tx.pedidos.findUnique({ where: { solicitud_id: solicitudId }, select: seleccionPedido });
        if (anterior) return pedidoExistente(anterior);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM piezas WHERE id IN (${Prisma.join(Array.from(cantidades.keys()))}) ORDER BY id FOR UPDATE`);
        anterior = await tx.pedidos.findUnique({ where: { solicitud_id: solicitudId }, select: seleccionPedido });
        if (anterior) return pedidoExistente(anterior);
        const piezas = await piezasDisponibles(tx, Array.from(cantidades.keys()));
        const mapa = new Map(piezas.map((pieza) => [pieza.id, pieza]));
        let total = new Prisma.Decimal(0);
        for (const [id, cantidad] of cantidades) {
          const pieza = mapa.get(id);
          if (!pieza) return { error: "Una pieza ya no está disponible", codigo: 409 };
          if (!pieza.permite_sin_inventario && pieza.stock_disponible < cantidad) {
            return { error: `No hay suficiente stock de ${pieza.nombre}`, codigo: 409 };
          }
          const precio = new Prisma.Decimal(pieza.precio);
          if (!precio.isFinite() || precio.isNegative() || precio.decimalPlaces() > 2) {
            throw new Error("Precio de catálogo inválido");
          }
          total = total.plus(precio.times(cantidad));
        }
        const reservaHasta = new Date(Date.now() + 5 * 60 * 1000);
        const guardado = await tx.pedidos.create({
          data: {
            cliente_nombre: cliente.nombre,
            cliente_telefono: cliente.telefono,
            cliente_direccion: direccion,
            estado: "pendiente",
            solicitud_id: solicitudId,
            solicitud_hash: hash,
            reserva_hasta: reservaHasta,
            piezas_pedidos: {
              create: Array.from(cantidades, ([id, cantidad]) => ({
                pieza_id: id,
                cantidad,
                precio_unitario: mapa.get(id).precio,
              })),
            },
          },
          select: { id: true, codigo_publico: true, created_at: true },
        });
        return { id: guardado.id, codigo: guardado.codigo_publico, fecha: guardado.created_at, total: total.toFixed(2), reservaHasta, nuevo: true };
      }, { isolationLevel: "ReadCommitted" });
    } catch (error) {
      if (error.code !== "P2002") throw error;
      const anterior = await db.pedidos.findUnique({ where: { solicitud_id: solicitudId }, select: seleccionPedido });
      if (!anterior) throw error;
      pedido = pedidoExistente(anterior);
    }

    if (pedido.error) return resp(pedido.codigo, { error: pedido.error, reservaVencida: !!pedido.reservaVencida });
    if (pedido.nuevo && pedido.reservaHasta <= new Date()) {
      return resp(409, { error: "La reserva venció. Revisa la disponibilidad y vuelve a intentarlo", reservaVencida: true });
    }
    if (pedido.nuevo) {
      let resultado;
      try {
        resultado = await procesarPago({ pedidoId: pedido.id.toString(), total: pedido.total, solicitudId });
      } catch (error) {
        await db.pedidos.updateMany({
          where: { id: pedido.id, pago_verificado: false },
          data: { estado: "fallido", reserva_hasta: null },
        });
        throw error;
      }
      if (!resultado) {
        await db.pedidos.updateMany({
          where: { id: pedido.id, pago_verificado: false },
          data: { estado: "fallido", reserva_hasta: null },
        });
        return resp(503, { error: "El pago no está disponible" });
      }
      const actualizado = await db.pedidos.updateMany({
        where: { id: pedido.id, estado: "pendiente", reserva_hasta: { gt: new Date() } },
        data: { estado: "pendiente_simulado", pago_simulado_completado: true, reserva_hasta: null },
      });
      if (actualizado.count !== 1) {
        return resp(409, { error: "La reserva venció. Revisa la disponibilidad y vuelve a intentarlo", reservaVencida: true });
      }
    }
    return resp(200, {
      ok: true, pedidos: [pedido.codigo], fechaCreacion: fechaPedido(pedido.fecha), total: pedido.total,
      pagoSimulado: true,
    });
  } catch (error) {
    console.error("Error al crear el pedido:", error.code || error.name);
    return resp(500, { error: "No se pudo guardar el pedido" });
  }
};
