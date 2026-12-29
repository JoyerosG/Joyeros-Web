const { Prisma } = require("@prisma/client");
const { database, reservasPorPieza } = require("../lib/database");
const { subirFoto } = require("../lib/fotos");
const pagina = require("../lib/admin-pagina");

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const resp = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const MAX_ID = 9223372036854775807n;

function idValido(valor) {
  if (typeof valor !== "string" || !/^[1-9]\d{0,18}$/.test(valor)) return false;
  return BigInt(valor) <= MAX_ID;
}

function validarPieza(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  function texto(valor, max, requerido = false) {
    if (typeof valor !== "string" || valor.length > max) throw new Error("texto");
    const limpio = valor.trim();
    if (requerido && !limpio) throw new Error("texto");
    return limpio || null;
  }
  function entero(valor) {
    if (!Number.isInteger(valor) || valor < 0 || valor > 2147483647) throw new Error("entero");
    return valor;
  }
  function decimal(valor, maxDecimales, opcional = false) {
    if (typeof valor !== "string" || (opcional && valor === "")) {
      if (opcional && valor === "") return null;
      throw new Error("decimal");
    }
    if (valor.length > 30 || !new RegExp(`^\\d+(\\.\\d{1,${maxDecimales}})?$`).test(valor)) {
      throw new Error("decimal");
    }
    return valor;
  }
  try {
    if (p.fabricante_id !== "" && !idValido(p.fabricante_id)) return null;
    if (![true, false, null].includes(p.activa) || typeof p.permite_sin_inventario !== "boolean") return null;
    return {
      nombre: texto(p.nombre, 200, true),
      descripcion: texto(p.descripcion, 5000),
      precio: decimal(p.precio, 2),
      stock: entero(p.stock),
      foto_url: texto(p.foto_url, 2048),
      fabricante_id: p.fabricante_id ? BigInt(p.fabricante_id) : null,
      activa: p.activa,
      categoria: texto(p.categoria, 100),
      quilates: decimal(p.quilates, 6, true),
      fotos_extra: texto(p.fotos_extra, 10000),
      permite_sin_inventario: p.permite_sin_inventario,
      dias_fabricacion: entero(p.dias_fabricacion),
    };
  } catch {
    return null;
  }
}

function piezaJson(p) {
  return {
    ...p, id: p.id.toString(), fabricante_id: p.fabricante_id === null ? null : p.fabricante_id.toString(),
    precio: p.precio.toString(), quilates: p.quilates === null ? null : p.quilates.toString(),
  };
}

async function guardarPieza(db, datos) {
  const pieza = validarPieza(datos.pieza);
  if (!pieza || (datos.id !== null && !idValido(datos.id))) return resp(400, { error: "Revisa los datos de la pieza" });
  if (datos.id === null) {
    const creada = await db.piezas.create({ data: pieza });
    return resp(200, { pieza: piezaJson(creada) });
  }
  if (!Number.isInteger(datos.stockOriginal) || datos.stockOriginal < 0 || datos.stockOriginal > 2147483647) {
    return resp(400, { error: "Vuelve a cargar la pieza antes de guardarla" });
  }
  const id = BigInt(datos.id);
  const resultado = await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM piezas WHERE id = ${id} FOR UPDATE`);
    const actual = await tx.piezas.findUnique({ where: { id } });
    if (!actual) return { error: "La pieza ya no existe", status: 404 };
    if (actual.stock !== datos.stockOriginal) return { error: "El inventario cambió. Recarga la pieza antes de guardar", status: 409 };
    const reservas = await reservasPorPieza(tx, [id]);
    if (!pieza.permite_sin_inventario && pieza.stock < (reservas.get(id) || 0)) {
      return { error: "El inventario no puede ser menor que las unidades reservadas en pedidos pendientes", status: 409 };
    }
    return { pieza: piezaJson(await tx.piezas.update({ where: { id }, data: pieza })) };
  }, { isolationLevel: "ReadCommitted" });
  return resultado.error ? resp(resultado.status, { error: resultado.error }) : resp(200, resultado);
}

function cantidadesPedido(lineas) {
  const cantidades = new Map();
  for (const linea of lineas) {
    if (!linea.pieza_id || !Number.isSafeInteger(linea.cantidad) || linea.cantidad < 1) {
      return { error: "El pedido contiene una pieza eliminada o una cantidad inválida", status: 409 };
    }
    const cantidad = (cantidades.get(linea.pieza_id) || 0) + linea.cantidad;
    if (!Number.isSafeInteger(cantidad) || cantidad > 2147483647) {
      return { error: "La cantidad del pedido es inválida", status: 409 };
    }
    cantidades.set(linea.pieza_id, cantidad);
  }
  if (!cantidades.size) return { error: "El pedido no contiene piezas", status: 409 };
  return { cantidades };
}

async function confirmarPedido(db, numero) {
  if (typeof numero !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(numero)) {
    return resp(400, { error: "Número de pedido inválido" });
  }
  const resultado = await db.$transaction(async (tx) => {
    const codigo = numero.toLowerCase();
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pedidos WHERE codigo_publico = ${codigo}::uuid FOR UPDATE`);
    const pedido = await tx.pedidos.findUnique({
      where: { codigo_publico: codigo },
      include: { piezas_pedidos: true },
    });
    if (!pedido) return { error: "No se encontró el pedido", status: 404 };
    if (pedido.estado === "confirmado") return { confirmado: true, yaConfirmado: true };
    if (!((pedido.estado === "pendiente_simulado" && pedido.pago_simulado_completado) ||
          (pedido.estado === "pendiente" && pedido.pago_verificado))) {
      return { error: "El pedido no tiene un pago completado y no puede confirmarse", status: 409 };
    }
    const agrupadas = cantidadesPedido(pedido.piezas_pedidos);
    if (agrupadas.error) return agrupadas;
    const { cantidades } = agrupadas;
    const ids = Array.from(cantidades.keys()).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM piezas WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
    const piezas = await tx.piezas.findMany({ where: { id: { in: ids } } });
    if (piezas.length !== ids.length) return { error: "El pedido contiene una pieza eliminada", status: 409 };
    for (const pieza of piezas) {
      if (pieza.stock < cantidades.get(pieza.id)) {
        return { error: `No hay suficiente inventario para ${pieza.nombre}`, status: 409 };
      }
    }
    for (const pieza of piezas) {
      await tx.piezas.update({ where: { id: pieza.id }, data: { stock: { decrement: cantidades.get(pieza.id) } } });
    }
    await tx.pedidos.update({ where: { id: pedido.id }, data: { estado: "confirmado", reserva_hasta: null } });
    return { confirmado: true, yaConfirmado: false };
  }, { isolationLevel: "ReadCommitted" });
  return resultado.error ? resp(resultado.status, { error: resultado.error }) : resp(200, resultado);
}

async function cancelarPedido(db, numero) {
  if (typeof numero !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(numero)) {
    return resp(400, { error: "Número de pedido inválido" });
  }
  const resultado = await db.$transaction(async (tx) => {
    const codigo = numero.toLowerCase();
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pedidos WHERE codigo_publico = ${codigo}::uuid FOR UPDATE`);
    const pedido = await tx.pedidos.findUnique({
      where: { codigo_publico: codigo },
      include: { piezas_pedidos: true },
    });
    if (!pedido) return { error: "No se encontró el pedido", status: 404 };
    if (pedido.estado === "cancelado") return { cancelado: true, yaCancelado: true };
    if (!["pendiente", "pendiente_simulado", "confirmado"].includes(pedido.estado)) {
      return { error: "No se pueden cancelar pedidos enviados, entregados o en este estado", status: 409 };
    }
    if (pedido.estado === "confirmado") {
      const agrupadas = cantidadesPedido(pedido.piezas_pedidos);
      if (agrupadas.error) return agrupadas;
      const { cantidades } = agrupadas;
      const ids = Array.from(cantidades.keys()).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM piezas WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
      const piezas = await tx.piezas.findMany({ where: { id: { in: ids } } });
      if (piezas.length !== ids.length) return { error: "El pedido contiene una pieza eliminada", status: 409 };
      for (const pieza of piezas) {
        if (pieza.stock < 0 || pieza.stock > 2147483647 - cantidades.get(pieza.id)) {
          return { error: `No se puede devolver el inventario de ${pieza.nombre}; revisa su stock`, status: 409 };
        }
      }
      for (const pieza of piezas) {
        await tx.piezas.update({ where: { id: pieza.id }, data: { stock: { increment: cantidades.get(pieza.id) } } });
      }
    }
    await tx.pedidos.update({ where: { id: pedido.id }, data: { estado: "cancelado", reserva_hasta: null } });
    return { cancelado: true, yaCancelado: false };
  }, { isolationLevel: "ReadCommitted" });
  return resultado.error ? resp(resultado.status, { error: resultado.error }) : resp(200, resultado);
}

exports.handler = async (event) => {
  if (process.env.ADMIN_HABILITADO !== "true") return resp(404, { error: "No disponible" });
  if (event.httpMethod === "GET") {
    return { statusCode: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, body: pagina };
  }
  if (event.httpMethod !== "POST") return resp(405, { error: "Método no permitido" });
  const tipo = (event.headers && (event.headers["content-type"] || event.headers["Content-Type"])) || "";
  if (!/^application\/json(?:\s*;|$)/i.test(tipo) || typeof event.body !== "string") {
    return resp(400, { error: "Solicitud inválida" });
  }
  if (event.body.length > 4 * 1024 * 1024 + 1024) return resp(413, { error: "La foto supera el límite de 3 MB" });
  let datos;
  try {
    datos = JSON.parse(event.body);
  } catch {
    return resp(400, { error: "Solicitud inválida" });
  }
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) return resp(400, { error: "Solicitud inválida" });
  if (datos.accion !== "subir-foto" && event.body.length > 30000) return resp(400, { error: "Solicitud inválida" });
  try {
    const db = database();
    switch (datos.accion) {
      case "subir-foto": {
        const [permisos] = await db.$queryRaw`SELECT
          has_table_privilege(current_user, 'public.piezas', 'INSERT') OR
          has_table_privilege(current_user, 'public.piezas', 'UPDATE') AS permitido`;
        if (!permisos || !permisos.permitido) return resp(403, { error: "El usuario de la base no puede administrar piezas" });
        const resultado = await subirFoto(datos.contenido);
        return resultado.error ? resp(400, { error: resultado.error }) : resp(200, resultado);
      }
      case "listar-piezas": {
        const [piezas, fabricantes] = await Promise.all([
          db.piezas.findMany({ orderBy: { id: "asc" } }),
          db.fabricantes.findMany({ select: { id: true, nombre: true }, orderBy: { nombre: "asc" } }),
        ]);
        return resp(200, { piezas: piezas.map(piezaJson), fabricantes: fabricantes.map((f) => ({ ...f, id: f.id.toString() })) });
      }
      case "guardar-pieza": return await guardarPieza(db, datos);
      case "listar-pedidos": {
        const pedidos = await db.pedidos.findMany({
          orderBy: { id: "desc" },
          select: {
            codigo_publico: true, cliente_nombre: true, cliente_telefono: true, cliente_direccion: true,
            created_at: true, estado: true, pago_verificado: true, pago_simulado_completado: true,
            piezas_pedidos: {
              orderBy: { id: "asc" },
              select: { cantidad: true, precio_unitario: true, pieza: { select: { nombre: true, foto_url: true, permite_sin_inventario: true } } },
            },
          },
        });
        return resp(200, { pedidos: pedidos.map((pedido) => {
          let total = new Prisma.Decimal(0), tieneTotal = true;
          const piezas = pedido.piezas_pedidos.map((linea) => {
            if (linea.precio_unitario === null) {
              tieneTotal = false;
              return { ...linea, precio_unitario: null, subtotal: null };
            }
            const precio = new Prisma.Decimal(linea.precio_unitario);
            const subtotal = precio.times(linea.cantidad);
            total = total.plus(subtotal);
            return { ...linea, precio_unitario: precio.toFixed(2), subtotal: subtotal.toFixed(2) };
          });
          return { ...pedido, piezas_pedidos: piezas, total: tieneTotal ? total.toFixed(2) : null };
        }) });
      }
      case "confirmar-pedido": return await confirmarPedido(db, datos.numero);
      case "cancelar-pedido": return await cancelarPedido(db, datos.numero);
      default: return resp(400, { error: "Acción desconocida" });
    }
  } catch (error) {
    console.error("Error en administración:", error.code || error.message);
    if (error.code === "P1000") return resp(503, { error: "La base rechazó las credenciales de DATABASE_URL" });
    if (error.code === "P1001") return resp(503, { error: "No se pudo conectar a la base de datos configurada" });
    return resp(500, { error: "No se pudo completar la operación. Revisa la conexión y los permisos administrativos" });
  }
};
