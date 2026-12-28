const formato = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit",
});

function fechaPedido(fecha) {
  if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())) throw new Error("Fecha de pedido inválida");
  const partes = Object.fromEntries(formato.formatToParts(fecha).map((parte) => [parte.type, parte.value]));
  return `${partes.year}-${partes.month}-${partes.day}`;
}

function fechaValida(fecha) {
  if (typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha.startsWith("0000")) return false;
  const valor = new Date(`${fecha}T00:00:00.000Z`);
  return !Number.isNaN(valor.getTime()) && valor.toISOString().slice(0, 10) === fecha;
}

module.exports = { fechaPedido, fechaValida };
