// Servidor de la red local (wifi del local): las cajas del celular venden contra la PC sin internet.
// Los datos los pone la pantalla (renderer) y los pedidos que escriben se le pasan a ella por IPC,
// porque es la que tiene Firestore; así todo queda en la PC y se sube a la nube en la subida de la noche.
const http = require("http");
const os = require("os");
const { ipcMain } = require("electron");

const PUERTO = 8787;
const productos = new Map(); // id -> { ...producto, _rev }
const borrados = new Map(); // id -> rev
let rev = 0;
let extras = { promos: [], config: {}, cajas: [], nombre: "mitienda" };
const vistos = new Map(); // cajaId -> último contacto (ms)
const esperando = new Map();
let pedidoN = 0;
let ventana = null;

function ipsLocales() {
  const out = [];
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const i of lista || []) if (i.family === "IPv4" && !i.internal) out.push(i.address);
  }
  // Primero las de redes de casa/local (192.168, 10., 172.16-31)
  return out.sort((a, b) => (/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(b) ? 1 : 0) - (/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a) ? 1 : 0));
}

function responder(res, code, obj) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, X-Caja",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Private-Network": "true",
  });
  res.end(JSON.stringify(obj));
}

function pedirAPantalla(ruta, cuerpo, cajaId) {
  return new Promise((resolve) => {
    if (!ventana || ventana.isDestroyed()) return resolve({ error: "La app de la PC no está lista" });
    const id = ++pedidoN;
    const t = setTimeout(() => { esperando.delete(id); resolve({ error: "La PC tardó en responder" }); }, 20000);
    esperando.set(id, (r) => { clearTimeout(t); resolve(r); });
    ventana.webContents.send("lan:pedido", { id, ruta, cuerpo, cajaId });
  });
}

function iniciarServidorLAN(win) {
  ventana = win;
  ipcMain.handle("lan:productos", (_e, cambios, quitados, completo) => {
    if (completo) { productos.clear(); borrados.clear(); }
    for (const p of cambios || []) productos.set(p.id, { ...p, _rev: ++rev });
    for (const id of quitados || []) { productos.delete(id); borrados.set(id, ++rev); }
  });
  ipcMain.handle("lan:extras", (_e, e) => { extras = { ...extras, ...e }; rev++; });
  ipcMain.handle("lan:respuesta", (_e, id, r) => { esperando.get(id)?.(r); esperando.delete(id); });
  // Abre el puerto en el firewall de Windows (pide permiso de administrador con la ventana de Windows).
  // Hace falta cuando Windows no preguntó por «Redes privadas» y bloqueó al celular sin avisar.
  ipcMain.handle("lan:firewall", () => new Promise((resolve) => {
    if (process.platform !== "win32") return resolve({ ok: false, error: "Solo en Windows" });
    const { execFile } = require("child_process");
    // Un solo permiso de administrador para las tres reglas (cmd /c … & …)
    const cmd = [
      `netsh advfirewall firewall delete rule name="mitienda caja celular"`,
      `netsh advfirewall firewall add rule name="mitienda caja celular" dir=in action=allow protocol=TCP localport=${PUERTO} profile=any`,
      `netsh advfirewall firewall add rule name="mitienda caja celular" dir=in action=allow program="${process.execPath}" profile=any`,
    ].join(" & ");
    const reglas = `Start-Process cmd -ArgumentList '/c ${cmd.replace(/'/g, "''")}' -Verb RunAs -Wait -WindowStyle Hidden`;
    execFile("powershell.exe", ["-NoProfile", "-Command", reglas], { windowsHide: true }, (err) => resolve(err ? { ok: false, error: "No se dio el permiso" } : { ok: true }));
  }));
  ipcMain.handle("lan:info", () => ({
    ips: ipsLocales(), puerto: PUERTO,
    conectados: [...vistos.entries()].filter(([, t]) => Date.now() - t < 60000).map(([c]) => c),
  }));

  const server = http.createServer((req, res) => {
    if (req.method === "OPTIONS") return responder(res, 204, {});
    const url = new URL(req.url, "http://x");
    const cajaId = String(req.headers["x-caja"] || url.searchParams.get("caja") || "");
    if (url.pathname === "/api/ping") {
      const ok = extras.cajas.includes(cajaId);
      if (ok) vistos.set(cajaId, Date.now());
      return responder(res, ok ? 200 : 403, { ok, nombre: extras.nombre, error: ok ? undefined : "Esta caja no está activa en la PC" });
    }
    if (!extras.cajas.includes(cajaId)) return responder(res, 403, { error: "Esta caja no está activa en la PC" });
    vistos.set(cajaId, Date.now());
    if (req.method === "GET" && url.pathname === "/api/datos") {
      const desde = Number(url.searchParams.get("desde") || 0);
      const cambios = [...productos.values()].filter((p) => p._rev > desde);
      const quitados = desde ? [...borrados.entries()].filter(([, r]) => r > desde).map(([id]) => id) : [];
      return responder(res, 200, { rev, completo: !desde, productos: cambios, quitados, promos: extras.promos, config: extras.config });
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/")) {
      let cuerpo = "";
      req.on("data", (c) => { cuerpo += c; if (cuerpo.length > 2e6) req.destroy(); });
      req.on("end", async () => {
        let datos = {};
        try { datos = cuerpo ? JSON.parse(cuerpo) : {}; } catch { return responder(res, 400, { error: "Datos inválidos" }); }
        const r = await pedirAPantalla(url.pathname.slice(5), datos, cajaId);
        responder(res, r?.error ? 500 : 200, r || {});
      });
      return;
    }
    responder(res, 404, { error: "No existe" });
  });
  server.on("error", (e) => console.error("Servidor LAN:", e.message));
  server.listen(PUERTO, "0.0.0.0");
}

module.exports = { iniciarServidorLAN };
