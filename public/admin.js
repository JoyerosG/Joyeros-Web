"use strict";

const endpoint = "/.netlify/functions/admin";
const dialogo = document.getElementById("dialogo-pieza");
const dialogoConfirmacion = document.getElementById("dialogo-confirmacion");
const formulario = document.getElementById("form-pieza");
const campos = formulario.elements;
let piezas = [], fabricantes = [], piezaEditada = null;
let fotoActual = null, fotosActuales = [], fotosPendientes = [], guardando = false;
let confirmacionPendiente = null;

async function solicitar(accion, datos = {}) {
  const respuesta = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accion, ...datos }),
    cache: "no-store",
  });
  const resultado = await respuesta.json();
  if (!respuesta.ok) throw new Error(resultado.error || "No se pudo completar la operación");
  return resultado;
}

function elemento(tag, texto, clase) {
  const el = document.createElement(tag);
  if (texto !== null) el.textContent = texto;
  if (clase) el.className = clase;
  return el;
}

function foto(nombre, url) {
  const contenedor = elemento("div", null, "foto");
  if (url) {
    const imagen = document.createElement("img");
    imagen.src = url;
    imagen.alt = nombre;
    contenedor.appendChild(imagen);
  } else contenedor.textContent = "JG";
  return contenedor;
}

function moneda(valor) {
  return valor === null ? "No disponible" : Number(valor).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

function mostrarFotos() {
  const principal = document.getElementById("foto-actual");
  const adicionales = document.getElementById("fotos-actuales");
  principal.replaceChildren();
  adicionales.replaceChildren();
  function mostrar(contenedor, url, nombre, quitar) {
    const fila = elemento("div", null, "pedido-pieza");
    const boton = elemento("button", `Quitar ${nombre}`, "sec");
    boton.type = "button";
    boton.addEventListener("click", () => { if (!guardando) { quitar(); mostrarFotos(); } });
    fila.append(foto(nombre, url), boton);
    contenedor.appendChild(fila);
  }
  if (fotoActual) mostrar(principal, fotoActual, "foto principal", () => { fotoActual = null; });
  fotosActuales.forEach((url, indice) => mostrar(adicionales, url, `foto adicional ${indice + 1}`, () => fotosActuales.splice(indice, 1)));
  if (fotosPendientes.length) adicionales.appendChild(elemento("div", `${fotosPendientes.length} foto(s) adicional(es) pendientes de subir`, "stock"));
}

function validarArchivo(archivo) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(archivo.type) || archivo.size === 0 || archivo.size > 3 * 1024 * 1024) {
    throw new Error("Cada foto debe ser JPG, PNG o WebP y medir como máximo 3 MB");
  }
}

async function subirArchivo(archivo) {
  const contenido = await new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(lector.result.split(",")[1]);
    lector.onerror = () => reject(new Error("No se pudo leer la foto seleccionada"));
    lector.readAsDataURL(archivo);
  });
  return (await solicitar("subir-foto", { contenido })).url;
}

function abrirPieza(pieza) {
  piezaEditada = pieza;
  formulario.reset();
  fotoActual = pieza ? pieza.foto_url : null;
  fotosActuales = pieza && pieza.fotos_extra ? pieza.fotos_extra.split(",").map((url) => url.trim()).filter(Boolean) : [];
  fotosPendientes = [];
  mostrarFotos();
  document.getElementById("error-pieza").textContent = "";
  document.getElementById("titulo-pieza").textContent = pieza ? "Modificar pieza" : "Agregar pieza";
  document.getElementById("datos-tecnicos").textContent = pieza
    ? `ID: ${pieza.id} · Creación: ${pieza.created_at ? new Date(pieza.created_at).toLocaleString("es-MX") : "No disponible"}`
    : "El ID y la fecha se asignarán al guardar.";
  const seleccion = document.getElementById("fabricante");
  seleccion.replaceChildren(new Option("Sin fabricante", ""));
  fabricantes.forEach((fabricante) => seleccion.add(new Option(`${fabricante.nombre} (ID ${fabricante.id})`, fabricante.id)));
  if (pieza) {
    for (const nombre of ["nombre", "descripcion", "precio", "stock", "fabricante_id",
      "activa", "categoria", "quilates", "permite_sin_inventario", "dias_fabricacion"]) {
      campos[nombre].value = pieza[nombre] === null ? (nombre === "activa" ? "null" : "") : String(pieza[nombre]);
    }
  } else {
    campos.stock.value = "0";
    campos.categoria.value = "oro";
    campos.dias_fabricacion.value = "3";
  }
  dialogo.showModal();
}

async function cargarPiezas() {
  const contenedor = document.getElementById("piezas");
  contenedor.textContent = "Cargando piezas…";
  try {
    const resultado = await solicitar("listar-piezas");
    piezas = resultado.piezas;
    fabricantes = resultado.fabricantes;
    contenedor.textContent = "";
    if (!piezas.length) contenedor.textContent = "No hay piezas registradas.";
    piezas.forEach((pieza) => {
      const panel = elemento("article", null, "panel");
      const fila = elemento("div", null, "pedido-pieza");
      const detalle = document.createElement("div");
      detalle.append(
        elemento("strong", pieza.nombre),
        elemento("div", `ID: ${pieza.id} · Precio: ${moneda(pieza.precio)} · Inventario físico: ${pieza.stock}`),
        elemento("div", `Activa: ${pieza.activa === null ? "Sin especificar" : pieza.activa ? "Sí" : "No"}${pieza.permite_sin_inventario ? " · Sobre pedido" : ""}`, "stock")
      );
      fila.append(foto(pieza.nombre, pieza.foto_url), detalle);
      const editar = elemento("button", "Modificar", "sec");
      editar.type = "button";
      editar.setAttribute("aria-label", `Modificar ${pieza.nombre}, ID ${pieza.id}`);
      editar.addEventListener("click", () => abrirPieza(pieza));
      panel.append(fila, editar);
      contenedor.appendChild(panel);
    });
  } catch (error) {
    contenedor.textContent = error.message;
    console.error("Error al cargar piezas:", error);
  }
}

function pagoTexto(pedido) {
  if (pedido.pago_verificado) return "Pago real verificado";
  if (pedido.pago_simulado_completado) return "Pago simulado exitoso (sin cobro real)";
  return "Pago no verificado";
}

async function procesarPedido(accion, numero, boton) {
  const cancelar = accion === "cancelar-pedido";
  boton.disabled = true;
  const mensaje = document.getElementById("mensaje");
  mensaje.textContent = cancelar ? "Cancelando pedido…" : "Confirmando pedido…";
  try {
    const resultado = await solicitar(accion, { numero });
    mensaje.textContent = cancelar
      ? (resultado.yaCancelado ? "El pedido ya estaba cancelado; no se devolvió inventario nuevamente." : "Pedido cancelado e inventario actualizado.")
      : (resultado.yaConfirmado ? "El pedido ya estaba confirmado; no se descontó nuevamente." : "Pedido confirmado e inventario actualizado.");
    await Promise.all([cargarPiezas(), cargarPedidos()]);
  } catch (error) {
    mensaje.textContent = error.message;
    console.error("Error al gestionar pedido:", error);
    boton.disabled = false;
  }
}

function pedirConfirmacion(accion, numero, boton) {
  const cancelar = accion === "cancelar-pedido";
  confirmacionPendiente = { accion, numero, boton };
  document.getElementById("titulo-confirmacion").textContent = cancelar ? "Cancelar pedido" : "Confirmar pedido";
  document.getElementById("detalle-confirmacion").textContent = cancelar
    ? "Se liberará la reserva o se devolverá la cantidad completa solicitada. En pedidos confirmados anteriormente, verifica que se haya descontado completa. Los pagos reales requieren un reembolso por separado."
    : "Se descontará el inventario físico completo. Si no hay suficiente, no se confirmará el pedido.";
  document.getElementById("aceptar-confirmacion").textContent = cancelar ? "Cancelar pedido" : "Confirmar pedido";
  dialogoConfirmacion.showModal();
}

async function cargarPedidos() {
  const contenedor = document.getElementById("pedidos");
  contenedor.textContent = "Cargando pedidos…";
  try {
    const { pedidos } = await solicitar("listar-pedidos");
    contenedor.textContent = "";
    if (!pedidos.length) contenedor.textContent = "No hay pedidos registrados.";
    pedidos.forEach((pedido) => {
      const panel = elemento("article", null, "panel");
      panel.appendChild(elemento("h3", `Pedido ${pedido.codigo_publico}`));
      const fecha = pedido.created_at ? new Date(pedido.created_at).toLocaleString("es-MX", { timeZone: "America/Mexico_City" }) : "No disponible";
      panel.appendChild(elemento("div", `Fecha: ${fecha}\nEstado: ${pedido.estado || "No disponible"}\n${pagoTexto(pedido)}\nNombre: ${pedido.cliente_nombre || "No disponible"}\nTeléfono: ${pedido.cliente_telefono || "No disponible"}\nDirección: ${pedido.cliente_direccion || "No disponible"}`, "datos"));
      pedido.piezas_pedidos.forEach((linea) => {
        const nombre = linea.pieza ? linea.pieza.nombre : "Pieza no disponible";
        const fila = elemento("div", null, "pedido-pieza");
        const detalle = document.createElement("div");
        detalle.append(elemento("strong", nombre),
          elemento("div", `Precio unitario: ${moneda(linea.precio_unitario)}`),
          elemento("div", `Cantidad: ${linea.cantidad}`),
          elemento("div", `Subtotal: ${moneda(linea.subtotal)}`));
        if (linea.pieza && linea.pieza.permite_sin_inventario) detalle.appendChild(elemento("div", "Permite fabricación sobre pedido", "stock"));
        fila.append(foto(nombre, linea.pieza && linea.pieza.foto_url), detalle);
        panel.appendChild(fila);
      });
      panel.appendChild(elemento("div", `Total: ${moneda(pedido.total)}`, "pedido-total"));
      if ((pedido.estado === "pendiente_simulado" && pedido.pago_simulado_completado) ||
          (pedido.estado === "pendiente" && pedido.pago_verificado)) {
        const boton = elemento("button", "Confirmar pedido");
        boton.type = "button";
        boton.addEventListener("click", () => pedirConfirmacion("confirmar-pedido", pedido.codigo_publico, boton));
        panel.appendChild(boton);
      }
      if (["pendiente", "pendiente_simulado", "confirmado"].includes(pedido.estado)) {
        const boton = elemento("button", "Cancelar pedido", "sec");
        boton.type = "button";
        boton.addEventListener("click", () => pedirConfirmacion("cancelar-pedido", pedido.codigo_publico, boton));
        panel.appendChild(boton);
      }
      contenedor.appendChild(panel);
    });
  } catch (error) {
    contenedor.textContent = error.message;
    console.error("Error al cargar pedidos:", error);
  }
}

document.getElementById("nueva").addEventListener("click", () => abrirPieza(null));
document.getElementById("recargar-piezas").addEventListener("click", cargarPiezas);
document.getElementById("recargar-pedidos").addEventListener("click", cargarPedidos);
document.getElementById("cancelar-pieza").addEventListener("click", () => dialogo.close());
campos.fotos_archivos.addEventListener("change", () => {
  fotosPendientes = Array.from(campos.fotos_archivos.files);
  mostrarFotos();
});
for (const ventana of [dialogo, dialogoConfirmacion]) ventana.addEventListener("click", (evento) => {
  if ((ventana === dialogo && guardando) || evento.target !== ventana) return;
  const rect = ventana.getBoundingClientRect();
  if (evento.clientX < rect.left || evento.clientX > rect.right || evento.clientY < rect.top || evento.clientY > rect.bottom) ventana.close();
});
dialogo.addEventListener("cancel", (evento) => { if (guardando) evento.preventDefault(); });
document.getElementById("cancelar-confirmacion").addEventListener("click", () => dialogoConfirmacion.close());
document.getElementById("aceptar-confirmacion").addEventListener("click", () => {
  const pendiente = confirmacionPendiente;
  dialogoConfirmacion.close();
  if (pendiente) procesarPedido(pendiente.accion, pendiente.numero, pendiente.boton);
});
dialogoConfirmacion.addEventListener("close", () => { confirmacionPendiente = null; });
formulario.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (guardando) return;
  const error = document.getElementById("error-pieza");
  const boton = document.getElementById("guardar-pieza");
  error.textContent = "";
  guardando = true;
  const controles = Array.from(campos);
  controles.forEach((control) => { control.disabled = true; });
  boton.textContent = "Guardando…";
  const pieza = {
    nombre: campos.nombre.value, descripcion: campos.descripcion.value, precio: campos.precio.value,
    stock: Number(campos.stock.value), fabricante_id: campos.fabricante_id.value,
    activa: campos.activa.value === "null" ? null : campos.activa.value === "true",
    categoria: campos.categoria.value, quilates: campos.quilates.value,
    permite_sin_inventario: campos.permite_sin_inventario.value === "true", dias_fabricacion: Number(campos.dias_fabricacion.value),
  };
  try {
    const principal = campos.foto_archivo.files[0];
    if (principal) validarArchivo(principal);
    fotosPendientes.forEach(validarArchivo);
    if (principal) {
      fotoActual = await subirArchivo(principal);
      campos.foto_archivo.value = "";
    }
    while (fotosPendientes.length) {
      fotosActuales.push(await subirArchivo(fotosPendientes[0]));
      fotosPendientes.shift();
    }
    campos.fotos_archivos.value = "";
    pieza.foto_url = fotoActual || "";
    pieza.fotos_extra = fotosActuales.join(",");
    await solicitar("guardar-pieza", {
      id: piezaEditada ? piezaEditada.id : null,
      stockOriginal: piezaEditada ? piezaEditada.stock : null,
      pieza,
    });
    dialogo.close();
    document.getElementById("mensaje").textContent = "Pieza guardada.";
    await cargarPiezas();
  } catch (fallo) {
    error.textContent = fallo.message;
    console.error("Error al guardar pieza:", fallo);
  } finally {
    guardando = false;
    controles.forEach((control) => { control.disabled = false; });
    boton.textContent = "Guardar pieza";
    mostrarFotos();
  }
});

cargarPiezas();
cargarPedidos();
