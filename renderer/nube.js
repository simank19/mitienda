// Subida nocturna: durante el día la PC trabaja solo con su copia local (no gasta la cuota de Firebase)
// y los cambios quedan en cola. A la hora elegida (o al cerrar la app) se conecta y sube todo.
import { collection, disableNetwork, enableNetwork, getDocsFromCache, limit, query, waitForPendingWrites } from "firebase/firestore";
import { db } from "./firebase.js";

const CLAVE = "mitienda.nube";
export function cfgNube() {
  // cuando: "cierre" = sube solo al hacer el corte del día (o al cerrar la app); "hora" = a la hora elegida
  try { return { activo: true, hora: "22:00", cuando: "cierre", ...JSON.parse(localStorage.getItem(CLAVE) || "{}") }; }
  catch { return { activo: true, hora: "22:00", cuando: "cierre" }; }
}
// Desde el 19-dic: la subida pasa a ser solo al cerrar la jornada (subir a las 10 p. m. hacía lento el cobro y el cajón).
if (!localStorage.getItem("mitienda.nube.v3")) {
  try { const c = JSON.parse(localStorage.getItem(CLAVE) || "{}"); localStorage.setItem(CLAVE, JSON.stringify({ ...c, cuando: "cierre" })); } catch {}
  localStorage.setItem("mitienda.nube.v3", "1");
}
// La hora pasó a ser las 10 p. m. (antes 9 p. m.).
if (!localStorage.getItem("mitienda.nube.v2")) {
  try { const c = JSON.parse(localStorage.getItem(CLAVE) || "{}"); if (c.hora === "21:00") localStorage.setItem(CLAVE, JSON.stringify({ ...c, hora: "22:00" })); } catch {}
  localStorage.setItem("mitienda.nube.v2", "1");
}
export function guardarCfgNube(c) { localStorage.setItem(CLAVE, JSON.stringify({ ...cfgNube(), ...c })); revisar(); }

let apagada = false;
let subiendo = false;
let ultima = localStorage.getItem("mitienda.nube.ultima") || "";
const oyentes = new Set();
export const modoLocal = () => apagada || (subiendo && cfgNube().activo);
export function alCambiarNube(fn) { oyentes.add(fn); fn(estadoNube()); return () => oyentes.delete(fn); }
export function estadoNube() {
  const c = cfgNube();
  if (subiendo) return { texto: "Subiendo cambios a la nube…", clase: "online" };
  if (!navigator.onLine) return { texto: "Sin internet · todo queda en la PC", clase: "" };
  if (apagada) return { texto: `Modo local · ${c.cuando === "cierre" ? "sube al cerrar la jornada" : "sube a las " + c.hora}${ultima ? ` · última subida ${ultima}` : ""}`, clase: "local" };
  return { texto: c.activo ? `Nube al día${ultima ? ` · ${ultima}` : ""}` : "En línea · sincronizado", clase: "online" };
}
const avisar = () => { const e = estadoNube(); oyentes.forEach((f) => f(e)); };

function enVentana() {
  if (cfgNube().cuando === "cierre") return false;
  const [h, m] = String(cfgNube().hora || "22:00").split(":").map(Number);
  const d = new Date();
  const min = d.getHours() * 60 + d.getMinutes();
  return min >= h * 60 + (m || 0) || min < 6 * 60; // desde la hora elegida hasta las 6 a. m.
}

async function apagar() {
  if (apagada || subiendo) return;
  await disableNetwork(db).catch(() => {});
  apagada = true;
  avisar();
}

/** Conecta, sube lo pendiente (máx. `espera` ms) y, si no es hora de quedarse en línea, vuelve a modo local. */
export async function subirAhora(espera = 120000) {
  if (subiendo) return false;
  subiendo = true; avisar();
  let ok = false;
  try {
    await enableNetwork(db);
    apagada = false;
    ok = await Promise.race([waitForPendingWrites(db).then(() => true), new Promise((r) => setTimeout(() => r(false), espera))]);
    if (ok) {
      ultima = new Date().toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
      localStorage.setItem("mitienda.nube.ultima", ultima);
      localStorage.setItem("mitienda.nube.dia", new Date().toDateString());
    }
  } catch { ok = false; }
  subiendo = false;
  if (cfgNube().activo && !enVentana()) await apagar();
  avisar();
  return ok;
}

async function revisar() {
  const c = cfgNube();
  if (!c.activo) {
    if (apagada) { await enableNetwork(db).catch(() => {}); apagada = false; }
    return avisar();
  }
  if (enVentana()) {
    // Una subida por noche; después se queda en línea hasta las 6 a. m.
    if (localStorage.getItem("mitienda.nube.dia") !== new Date().toDateString() || apagada) await subirAhora();
  } else await apagar();
}

export async function iniciarNube() {
  // Equipo nuevo (sin copia local de productos): primero se descarga todo con internet.
  try {
    const s = await getDocsFromCache(query(collection(db, "productos"), limit(1)));
    if (s.empty && navigator.onLine) await new Promise((r) => setTimeout(r, 60000));
  } catch {}
  await revisar();
  setInterval(revisar, 60000);
  window.addEventListener("online", avisar);
  window.addEventListener("offline", avisar);
}
