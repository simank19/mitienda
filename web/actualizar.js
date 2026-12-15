// Actualizaciones automáticas de la app del celular (APK):
// 1) El código de la caja y el panel se baja solo de la página de mitienda y se usa al reiniciar la app
//    (sin reinstalar). Aviso «Actualización lista · Aplicar».
// 2) Si cambió la parte nativa (permisos, voz, etc.) hay una APK nueva: aviso para descargarla e instalarla.
import { WEB_URL } from "../renderer/firebase.js";
const REPO = "simank19/mitienda";
const nativo = () => !!window.Capacitor?.isNativePlatform?.();
// El código arrancó bien: se quita la marca que deja el cargador antes de usar un código bajado
setTimeout(() => { try { localStorage.removeItem("mt.probando"); } catch {} }, 3000);

function aviso(texto, boton, accion) {
  document.getElementById("avisoAct")?.remove();
  const d = document.createElement("div");
  d.id = "avisoAct";
  d.style.cssText = "position:fixed;left:10px;right:10px;bottom:10px;z-index:80;background:#1d4ed8;color:#fff;border-radius:12px;padding:12px;display:flex;gap:8px;align-items:center;font-size:14px;box-shadow:0 4px 16px rgba(0,0,0,.3)";
  d.innerHTML = `<span style="flex:1">${texto}</span>
    <button id="actSi" style="background:#fff;color:#1d4ed8;border:0;border-radius:8px;padding:8px 12px;font-weight:700">${boton}</button>
    <button id="actNo" style="background:transparent;color:#fff;border:1px solid #fff8;border-radius:8px;padding:8px 10px">Luego</button>`;
  document.body.appendChild(d);
  d.querySelector("#actSi").onclick = accion;
  d.querySelector("#actNo").onclick = () => d.remove();
}

async function revisarCodigo() {
  const r = await fetch(`${WEB_URL}/version.json`, { cache: "no-store" });
  if (!r.ok) return false;
  const remota = await r.json();
  if (!(remota.web > (window.__webVersion || 0))) return false;
  const c = await caches.open("mitienda-codigo");
  const ya = await c.match("version");
  if (ya && (await ya.json()).web >= remota.web) { // ya bajada: solo falta reiniciar
    aviso("Actualización de mitienda lista.", "Aplicar", () => location.reload());
    return true;
  }
  const js = await fetch(`${WEB_URL}/dist/app.js`, { cache: "no-store" });
  if (!js.ok) return false;
  const texto = await js.text();
  if (texto.length < 10000) return false; // respuesta rara: no se usa
  await c.put("app.js", new Response(texto, { headers: { "Content-Type": "text/javascript" } }));
  await c.put("version", new Response(JSON.stringify(remota), { headers: { "Content-Type": "application/json" } }));
  aviso("Actualización de mitienda lista.", "Aplicar", () => location.reload());
  return true;
}

async function revisarApk() {
  const actual = (await (await fetch("./version.json", { cache: "no-store" })).json()).apk || 0;
  if (!actual) return;
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=15`, { cache: "no-store" });
  if (!r.ok) return;
  const apk = (await r.json()).filter((x) => /^apk-\d+$/.test(x.tag_name))
    .map((x) => ({ n: Number(x.tag_name.slice(4)), url: x.assets?.find((a) => a.name.endsWith(".apk"))?.browser_download_url }))
    .filter((x) => x.url).sort((a, b) => b.n - a.n)[0];
  if (!apk || apk.n <= actual) return;
  // Capacitor abre las direcciones externas en el navegador del celular, que descarga la APK
  aviso(`Hay una app nueva de mitienda (${apk.n}) para instalar.`, "Descargar", () => { location.href = apk.url; });
}

async function revisar() {
  if (!nativo() || !navigator.onLine) return; // en el navegador la página ya se actualiza sola
  try { if (await revisarCodigo()) return; } catch {}
  try { await revisarApk(); } catch {}
}
setTimeout(revisar, 4000);
setInterval(revisar, 30 * 60 * 1000);
