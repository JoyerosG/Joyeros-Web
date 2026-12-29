const test = require("node:test");
const assert = require("node:assert/strict");
const { subirFoto } = require("../netlify/lib/fotos");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=", "base64");

test("sube imágenes al depósito existente sin entregar la clave al navegador", async () => {
  const originalFetch = global.fetch;
  const urlAnterior = process.env.SUPABASE_URL;
  const claveAnterior = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_URL = "https://supabase.example.test";
  process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
  let llamada;
  global.fetch = async (url, opciones) => { llamada = { url: String(url), opciones }; return { ok: true }; };
  try {
    const resultado = await subirFoto(png.toString("base64"));
    assert.match(resultado.url, /^https:\/\/supabase\.example\.test\/storage\/v1\/object\/public\/Fotos\/[0-9a-f-]+\.png$/);
    assert.match(llamada.url, /\/storage\/v1\/object\/Fotos\/[0-9a-f-]+\.png$/);
    assert.equal(llamada.opciones.headers["Content-Type"], "image/png");
    assert.equal(llamada.opciones.headers.apikey, "sb_secret_test");
    assert.equal(llamada.opciones.headers.Authorization, undefined);
    assert.equal(llamada.opciones.redirect, "error");
    assert.deepEqual(llamada.opciones.body, png);
    assert.equal(JSON.stringify(resultado).includes("sb_secret_test"), false);
  } finally {
    global.fetch = originalFetch;
    if (urlAnterior === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = urlAnterior;
    if (claveAnterior === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = claveAnterior;
  }
});

test("rechaza datos incorrectos, imágenes no admitidas y archivos mayores de 3 MB", async () => {
  for (const contenido of [null, "", "!!!!", "Zg=", Buffer.from("no es una imagen").toString("base64"), Buffer.alloc(3 * 1024 * 1024 + 1).toString("base64")]) {
    assert.ok((await subirFoto(contenido)).error);
  }
});
