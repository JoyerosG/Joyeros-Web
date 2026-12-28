const paises = {
  MX: { lada: "+52", digitos: 10 },
  US: { lada: "+1", digitos: 10 },
  GT: { lada: "+502", digitos: 8 },
  BZ: { lada: "+501", digitos: 7 },
};

function normalizarTelefono(pais, telefono) {
  const datos = typeof pais === "string" && Object.hasOwn(paises, pais) ? paises[pais] : null;
  if (!datos || typeof telefono !== "string" || !/^[0-9]+$/.test(telefono) || telefono.length !== datos.digitos) return null;
  return datos.lada + telefono;
}

module.exports = { normalizarTelefono };
