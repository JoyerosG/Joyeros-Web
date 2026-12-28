async function procesarPago() {
  return process.env.PAGO_SIMULADO === "true";
}

module.exports = { procesarPago };
