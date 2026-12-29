const { randomUUID } = require("node:crypto");

const limite = 3 * 1024 * 1024;
const bucket = "Fotos";

async function subirFoto(contenido) {
  if (typeof contenido !== "string" || contenido.length > Math.ceil(limite / 3) * 4 ||
      contenido.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(contenido)) {
    return { error: "La foto no es válida o supera los 3 MB" };
  }
  const archivo = Buffer.from(contenido, "base64");
  if (!archivo.length || archivo.length > limite || archivo.toString("base64") !== contenido) {
    return { error: "La foto no es válida o supera los 3 MB" };
  }
  let tipo, extension;
  if (archivo.length >= 8 && archivo.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    tipo = "image/png"; extension = "png";
  } else if (archivo.length >= 3 && archivo[0] === 255 && archivo[1] === 216 && archivo[2] === 255) {
    tipo = "image/jpeg"; extension = "jpg";
  } else if (archivo.length >= 12 && archivo.toString("ascii", 0, 4) === "RIFF" && archivo.toString("ascii", 8, 12) === "WEBP") {
    tipo = "image/webp"; extension = "webp";
  } else {
    return { error: "Usa una imagen JPG, PNG o WebP" };
  }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
    throw new Error("Falta configurar SUPABASE_URL o SUPABASE_SECRET_KEY");
  }
  const origen = new URL(process.env.SUPABASE_URL);
  if (origen.protocol !== "https:" || origen.username || origen.password) throw new Error("URL de Supabase inválida");
  const nombre = `${randomUUID()}.${extension}`;
  const ruta = `/storage/v1/object/${bucket}/${nombre}`;
  const key = process.env.SUPABASE_SECRET_KEY;
  const headers = { apikey: key, "Content-Type": tipo, "x-upsert": "false" };
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
  const respuesta = await fetch(new URL(ruta, origen), {
    method: "POST", headers, body: archivo, redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!respuesta.ok) throw new Error(`Error de Supabase Storage (HTTP ${respuesta.status})`);
  return { url: new URL(`/storage/v1/object/public/${bucket}/${nombre}`, origen).toString() };
}

module.exports = { subirFoto };
