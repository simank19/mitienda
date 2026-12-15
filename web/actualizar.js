// Actualizaciones automáticas de la app del celular (APK): al abrir y cada hora revisa en GitHub si hay
// una compilación más nueva y muestra un aviso para descargarla e instalarla (Android no deja instalar solo).
const REPO = "simank19/mitienda";

async function revisar() {
  if (!window.Capacitor?.isNativePlatform?.()) return; // en el navegador la página ya se actualiza sola
  try {
    const actual = (await (await fetch("./version.json", { cache: "no-store" })).json()).apk || 0;
    if (!actual) return;
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=15`, { cache: "no-store" });
    if (!r.ok) return;
    const apk = (await r.json()).filter((x) => /^apk-\d+$/.test(x.tag_name))
      .map((x) => ({ n: Number(x.tag_name.slice(4)), url: x.assets?.find((a) => a.name.endsWith(".apk"))?.browser_download_url }))
      .filter((x) => x.url).sort((a, b) => b.n - a.n)[0];
    if (!apk || apk.n <= actual || document.getElementById("avisoAct")) return;
    const d = document.createElement("div");
    d.id = "avisoAct";
    d.style.cssText = "position:fixed;left:10px;right:10px;bottom:10px;z-index:80;background:#1d4ed8;color:#fff;border-radius:12px;padding:12px;display:flex;gap:8px;align-items:center;font-size:14px;box-shadow:0 4px 16px rgba(0,0,0,.3)";
    d.innerHTML = `<span style="flex:1">Hay una versión nueva de mitienda (${apk.n}).</span>
      <button id="actSi" style="background:#fff;color:#1d4ed8;border:0;border-radius:8px;padding:8px 12px;font-weight:700">Actualizar</button>
      <button id="actNo" style="background:transparent;color:#fff;border:1px solid #fff8;border-radius:8px;padding:8px 10px">Luego</button>`;
    document.body.appendChild(d);
    // Capacitor abre las direcciones externas en el navegador del celular, que descarga la APK
    d.querySelector("#actSi").onclick = () => { location.href = apk.url; };
    d.querySelector("#actNo").onclick = () => d.remove();
  } catch {}
}
revisar();
setInterval(revisar, 60 * 60 * 1000);
