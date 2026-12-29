module.exports = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Administración · Joyeros González</title>
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Karla:wght@400;600&display=swap" rel="stylesheet">
<style>
  :root { --bg:#f4f2ee; --surface:#fff; --ink:#15201e; --muted:#5f6a68; --line:#d9d6cf; --gold:#9a7424; --deep:#10201d; --deep-ink:#f1ede4; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0e1514; --surface:#17211f; --ink:#ecebe6; --muted:#9aa5a2; --line:#2a3735; --gold:#d6b25f; --deep:#0a1110; } }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:Karla,system-ui,sans-serif; line-height:1.5; }
  header { background:var(--deep); color:var(--deep-ink); padding:36px 20px; text-align:center; }
  header small { color:#d6b25f; letter-spacing:.18em; }
  h1, h2, h3 { font-family:"Cormorant Garamond",Georgia,serif; }
  h1 { font-size:2.8rem; margin:4px 0; }
  h2 { font-size:2rem; margin:0 0 16px; }
  h3 { font-size:1.6rem; margin:0 0 4px; }
  a { color:inherit; }
  main { max-width:1100px; margin:auto; padding:32px 16px 70px; }
  section { margin-top:32px; }
  button { font:inherit; cursor:pointer; border:0; border-radius:2px; padding:11px 14px; background:var(--ink); color:var(--bg); font-weight:600; margin-top:6px; }
  button:disabled { opacity:.4; cursor:not-allowed; }
  button:focus-visible, a:focus-visible { outline:3px solid var(--gold); outline-offset:2px; }
  .sec { background:transparent; color:var(--ink); border:1px solid var(--line); }
  .stock { color:var(--muted); font-size:.85rem; }
  .fila { display:flex; flex-wrap:wrap; gap:8px; }
  .panel { background:var(--surface); border:1px solid var(--line); border-radius:4px; padding:18px; margin:12px 0; overflow-wrap:anywhere; }
  .pedido-pieza { display:flex; gap:12px; padding:12px 0; border-bottom:1px solid var(--line); }
  .pedido-pieza strong { display:block; }
  .foto { width:72px; height:72px; flex:none; background:linear-gradient(150deg,var(--line),var(--surface)); display:flex; align-items:center; justify-content:center; border-radius:3px; overflow:hidden; color:var(--gold); font-family:"Cormorant Garamond",Georgia,serif; font-size:1.4rem; }
  .foto img { width:100%; height:100%; object-fit:cover; }
  .pedido-total { font-weight:600; margin:12px 0; }
  .datos { white-space:pre-line; }
  dialog { border:1px solid var(--line); border-radius:4px; background:var(--surface); color:var(--ink); padding:22px; width:min(92vw,520px); max-height:90vh; }
  dialog::backdrop { background:rgba(0,0,0,.55); }
  label { display:block; font-size:.85rem; color:var(--muted); margin-top:12px; }
  input, textarea, select { width:100%; font:inherit; padding:10px; border:1px solid var(--line); border-radius:3px; background:var(--bg); color:var(--ink); margin-top:4px; }
  .error { color:#b3261e; min-height:1.2em; }
</style>
</head>
<body>
<header><small>JOYEROS GONZÁLEZ</small><h1>Administración</h1><a href="/">Volver al catálogo</a></header>
<main>
  <p class="stock">Administración local sin contraseña. No expongas este servidor a Internet ni a redes no confiables.</p>
  <div id="mensaje" role="status" aria-live="polite"></div>
  <section><h2>Piezas</h2>
    <div class="fila"><button id="nueva" type="button">Agregar pieza</button><button id="recargar-piezas" class="sec" type="button">Actualizar piezas</button></div>
    <div id="piezas"></div>
  </section>
  <section><h2>Pedidos</h2>
    <button id="recargar-pedidos" class="sec" type="button">Actualizar pedidos</button>
    <div id="pedidos"></div>
  </section>
</main>
<dialog id="dialogo-pieza">
  <form id="form-pieza">
    <h3 id="titulo-pieza">Agregar pieza</h3>
    <div id="datos-tecnicos" class="stock"></div>
    <label>Nombre<input name="nombre" required maxlength="200"></label>
    <label>Descripción<textarea name="descripcion" rows="3" maxlength="5000"></textarea></label>
    <label>Precio (MXN)<input name="precio" required type="text" inputmode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxlength="30"></label>
    <label>Inventario físico<input name="stock" required type="number" min="0" max="2147483647" step="1"></label>
    <label>Foto principal (JPG, PNG o WebP; máximo 3 MB)<input name="foto_archivo" type="file" accept="image/jpeg,image/png,image/webp"></label>
    <div id="foto-actual"></div>
    <label>Fabricante<select name="fabricante_id" id="fabricante"><option value="">Sin fabricante</option></select></label>
    <label>Activa<select name="activa"><option value="true">Sí</option><option value="false">No</option><option value="null">Sin especificar</option></select></label>
    <label>Categoría<input name="categoria" maxlength="100"></label>
    <label>Quilates<input name="quilates" type="text" inputmode="decimal" pattern="[0-9]+([.][0-9]{1,6})?" maxlength="30"></label>
    <label>Fotos adicionales (JPG, PNG o WebP; máximo 3 MB cada una)<input name="fotos_archivos" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>
    <div id="fotos-actuales"></div>
    <label>Permite vender sin inventario<select name="permite_sin_inventario"><option value="false">No</option><option value="true">Sí, sobre pedido</option></select></label>
    <label>Días de fabricación<input name="dias_fabricacion" required type="number" min="0" max="2147483647" step="1"></label>
    <p class="stock">El ID y la fecha de creación se generan automáticamente y no son editables.</p>
    <div id="error-pieza" class="error" role="alert"></div>
    <div class="fila"><button type="button" class="sec" id="cancelar-pieza">Cancelar</button><button type="submit" id="guardar-pieza">Guardar pieza</button></div>
  </form>
</dialog>
<dialog id="dialogo-confirmacion">
  <h3 id="titulo-confirmacion">Confirmar pedido</h3>
  <p id="detalle-confirmacion">Se descontará el inventario físico completo. Esta acción no se puede deshacer desde el panel.</p>
  <div class="fila">
    <button type="button" class="sec" id="cancelar-confirmacion">Cancelar</button>
    <button type="button" id="aceptar-confirmacion">Confirmar pedido</button>
  </div>
</dialog>
<script src="/admin.js" defer></script>
</body>
</html>`;
