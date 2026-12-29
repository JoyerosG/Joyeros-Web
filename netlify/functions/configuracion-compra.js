exports.handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return { statusCode: 405, body: JSON.stringify({ error: "Método no permitido" }) };
  }
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify({
      pagoSimulado: process.env.PAGO_SIMULADO === "true",
      adminHabilitado: process.env.ADMIN_HABILITADO === "true",
      googlePlacesHabilitado: process.env.GOOGLE_PLACES_HABILITADO === "true",
      googleMapsApiKey: process.env.GOOGLE_PLACES_HABILITADO === "true"
        ? process.env.GOOGLE_MAPS_BROWSER_API_KEY || "" : "",
    }),
  };
};
