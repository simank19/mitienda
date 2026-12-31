import "./actualizar.js";
// Caja del celular: se vincula con el QR de la PC (?caja=ID).
// Sin QR abre el panel: inventario, ventas, devoluciones, movimientos, cortes, reportes y kárdex.
// Usa el mismo Firestore que la PC, así que todo se sincroniza en tiempo real.
import {
  collection, doc, getDoc, onSnapshot, writeBatch, increment, serverTimestamp, disableNetwork,
} from "firebase/firestore";
import { db, sesionLista } from "../renderer/firebase.js";
import { promoVigente, importeConPromo, reglaPromo } from "../renderer/promos.js";
import { iniciarPanel } from "./paneles.js";
import { tomarNumeroTicket } from "../renderer/contadores.js";
import { devolverVenta } from "../renderer/devolucion.js";
import { query, where } from "firebase/firestore";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";

// Formatos de códigos de tienda (EAN, UPC, Code 128) y QR. Con pistas y buena resolución se leen mejor.
const HINTS_CAMARA = new Map([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.QR_CODE]],
  [DecodeHintType.TRY_HARDER, true],
]);

const app = document.getElementById("app");
// El celular queda vinculado como caja: el código del QR se guarda y al abrir la app entra directo a la caja.
// «Salir de caja» abre el panel (?panel) sin desvincular; desde ahí se puede volver o desvincular.
const params = new URLSearchParams(location.search);
const leerGuardada = () => { try { return localStorage.getItem("mitiendaCaja"); } catch { return null; } };
const cajaId = params.get("caja") || (params.has("panel") ? null : leerGuardada());
// Dirección de la PC en la red local (viene en el QR). Con ella la caja trabaja solo por wifi, sin internet.
let pcAddr = (() => { const p = params.get("pc"); try { if (p) localStorage.setItem("mitiendaPC", p); return p || localStorage.getItem("mitiendaPC"); } catch { return p; } })();
const lan = !!(cajaId && pcAddr);
let pcOk = null; // null = aún no sabe, true/false = respondió o no
const cola = (() => { try { return JSON.parse(localStorage.getItem("mitiendaCola") || "[]"); } catch { return []; } })();
const guardarCola = () => { try { localStorage.setItem("mitiendaCola", JSON.stringify(cola)); } catch {} };
async function pedirPC(ruta, cuerpo) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(`http://${pcAddr}/api/${ruta}`, cuerpo === undefined
      ? { headers: { "X-Caja": cajaId }, signal: ctl.signal }
      : { method: "POST", headers: { "X-Caja": cajaId, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `La PC respondió ${r.status}`), { status: r.status });
    return j;
  } finally { clearTimeout(t); }
}

const formato = (v) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(Number(v) || 0);
const hoy = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fechaHora = () => new Date().toLocaleString("es-CO", { dateStyle: "short", timeStyle: "medium" });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let productos = [];
let promos = [];
let carrito = []; // {productoId, codigo, descripcion, precio, costo, existencia, cantidad}
let numTicket = 1; // número del ticket que se está cobrando en este celular
let stopScan = null;
// Forma de pago elegida: se guarda aparte para que no vuelva a «Efectivo» cada vez que se escanea o cambia el inventario.
const pago = { metodo: "efectivo", medio: "", referencia: "", recibido: "" };
let config = {};
const FORMAS_CEL = [["efectivo", "💵 Efectivo"], ["transferencia", "📲 Transferencia"], ["tarjeta", "💳 Tarjeta"]];
const formasCel = () => FORMAS_CEL.filter(([k]) => config.formasPago?.[k] !== false);
const mediosCel = () => (config.mediosTransferencia?.length ? config.mediosTransferencia : ["Nequi", "Daviplata", "Bre-B", "Otro"]);

// Importe de una línea con la promoción vigente hoy (si la hay).
function infoLinea(i) {
  const promo = promoVigente(promos, i.productoId, hoy());
  return { ...importeConPromo(i.precio, i.cantidad, promo), promo };
}

if (!cajaId) {
  iniciarPanel(app);
} else {
  iniciar();
}

async function iniciar() {
  if (lan) return iniciarLAN();
  let caja;
  try {
    await sesionLista;
    caja = await getDoc(doc(db, "cajas", cajaId));
  } catch (e) {
    caja = null;
    // Sin internet: si este celular ya estaba vinculado a esta caja, se sigue usando sin verificar.
    if (leerGuardada() !== cajaId) {
      app.innerHTML = `<div class="aviso">No hay conexión para verificar la caja. Intenta con internet.</div>`;
      return;
    }
  }
  if (caja && (!caja.exists() || caja.data().activa === false)) {
    try { if (leerGuardada() === cajaId) localStorage.removeItem("mitiendaCaja"); } catch {}
    app.innerHTML = `<div class="aviso">Esta caja no está activa. Genera un nuevo QR desde la PC.</div>`;
    return;
  }
  try { localStorage.setItem("mitiendaCaja", cajaId); } catch {}
  // Deja la dirección limpia con el código, para que al recargar o crear acceso directo siga siendo la caja.
  if (params.get("caja") !== cajaId) history.replaceState(null, "", `${location.pathname}?caja=${encodeURIComponent(cajaId)}`);

  onSnapshot(collection(db, "productos"), (snap) => {
    productos = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.activo !== false);
    pintar();
  });
  onSnapshot(doc(db, "config", "tienda"), (snap) => { config = snap.data() || {}; pintar(); }, () => {});
  onSnapshot(collection(db, "promociones"), (snap) => {
    promos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    pintar();
  });
  pintar();
}

// ---- Caja por red local (wifi con la PC, sin internet) ----
let rev = 0;
let guardarTimer = null;
async function iniciarLAN() {
  try { localStorage.setItem("mitiendaCaja", cajaId); } catch {}
  if (params.get("caja") !== cajaId || params.get("pc") !== pcAddr) history.replaceState(null, "", `${location.pathname}?caja=${encodeURIComponent(cajaId)}&pc=${encodeURIComponent(pcAddr)}`);
  // La caja no usa internet: todo va a la PC, que lo sube en la noche.
  disableNetwork(db).catch(() => {});
  try {
    const c = JSON.parse(localStorage.getItem("mitiendaDatosPC") || "null");
    if (c) { productos = c.productos || []; promos = c.promos || []; config = c.config || {}; rev = c.rev || 0; }
  } catch {}
  numTicket = Number(localStorage.getItem("mitiendaTicket") || 1);
  pintar();
  try { await pedirPC("ping"); } catch (e) {
    if (e.status === 403) { try { localStorage.removeItem("mitiendaCaja"); } catch {} app.innerHTML = `<div class="aviso">Esta caja no está activa en la PC. Genera un nuevo QR desde la PC.</div>`; return; }
  }
  await sincronizarPC();
  setInterval(sincronizarPC, 10000);
}
async function sincronizarPC() {
  try {
    const d = await pedirPC(`datos?desde=${rev}`);
    if (d.completo) productos = [];
    const m = new Map(productos.map((p) => [p.id, p]));
    for (const p of d.productos || []) m.set(p.id, p);
    for (const id of d.quitados || []) m.delete(id);
    productos = [...m.values()].filter((p) => p.activo !== false);
    promos = d.promos || promos; config = d.config || config; rev = d.rev;
    pcOk = true;
    await enviarCola();
    clearTimeout(guardarTimer);
    guardarTimer = setTimeout(() => { try { localStorage.setItem("mitiendaDatosPC", JSON.stringify({ productos, promos, config, rev })); } catch {} }, 2000);
  } catch { pcOk = false; fallosPC++; if (fallosPC >= 2) buscarPCenRed(); }
  if (pcOk) fallosPC = 0;
  if (!document.querySelector("#video:not([hidden])")) pintarEstadoPC();
}
// Si la PC cambió de dirección en el wifi (el router le da otra IP al reiniciar), el celular la busca
// solo en la misma red (x.x.x.1 a x.x.x.254, puerto 8787) y guarda la nueva dirección.
let fallosPC = 0, buscandoPC = false, ultimaBusqueda = 0;
async function buscarPCenRed() {
  if (buscandoPC || Date.now() - ultimaBusqueda < 60000) return;
  const m = String(pcAddr || "").match(/^(\d+\.\d+\.\d+)\.(\d+):(\d+)$/);
  if (!m) return;
  buscandoPC = true; ultimaBusqueda = Date.now();
  const [, red, propia, puerto] = m;
  const probar = async (ip) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
    try {
      const r = await fetch(`http://${ip}:${puerto}/api/ping`, { headers: { "X-Caja": cajaId }, signal: ctl.signal });
      const j = await r.json().catch(() => ({}));
      return r.ok && j.ok ? ip : null;
    } catch { return null; } finally { clearTimeout(t); }
  };
  try {
    const ips = []; for (let i = 1; i < 255; i++) if (String(i) !== propia) ips.push(`${red}.${i}`);
    for (let k = 0; k < ips.length; k += 32) {
      const hallada = (await Promise.all(ips.slice(k, k + 32).map(probar))).find(Boolean);
      if (hallada) {
        pcAddr = `${hallada}:${puerto}`;
        try { localStorage.setItem("mitiendaPC", pcAddr); } catch {}
        history.replaceState(null, "", `${location.pathname}?caja=${encodeURIComponent(cajaId)}&pc=${encodeURIComponent(pcAddr)}`);
        fallosPC = 0;
        sincronizarPC();
        break;
      }
    }
  } finally { buscandoPC = false; }
}
async function enviarCola() {
  while (cola.length) {
    try {
      const r = await pedirPC("venta", cola[0]); cola.shift(); guardarCola(); pcOk = true;
      if (r.ticket && !r.repetida) { const a = document.querySelector(".ok"); if (a && /PC le pone/.test(a.textContent)) a.textContent = a.textContent.replace(/^Venta registrada/, `Ticket ${r.ticket} registrado`).replace(" La PC le pone el número de ticket.", ""); }
    }
    catch (e) { pcOk = e.status ? true : false; break; }
  }
  pintarEstadoPC();
}
function pintarEstadoPC() {
  const el = document.getElementById("estadoPC");
  if (!el || !lan) return;
  const n = cola.length;
  el.textContent = pcOk ? (n ? `Enviando ${n}…` : "Conectado a la PC") : pcOk === false ? `Sin PC${n ? ` · ${n} en espera` : ""}` : "Buscando la PC…";
  el.style.background = pcOk ? "rgba(34,197,94,.15)" : "rgba(245,158,11,.18)";
  el.style.color = pcOk ? "var(--ok, #22c55e)" : "var(--alerta, #f59e0b)";
}

// Producto común: algo sin código (pan, bolsa, varios). Se cobra con su descripción y precio; no toca el inventario.
function productoComunCel() {
  const dlg = document.createElement("dialog");
  dlg.style.cssText = "width:min(92vw,420px);border:none;border-radius:14px;padding:16px";
  dlg.innerHTML = `
    <h3 style="margin:0 0 10px">Producto común</h3>
    <label style="display:block;margin-bottom:8px">Descripción<input name="desc" placeholder="Producto común" style="width:100%" /></label>
    <label style="display:block;margin-bottom:8px">Precio<input name="precio" type="number" inputmode="numeric" min="1" step="any" style="width:100%;font-size:20px" /></label>
    <label style="display:block;margin-bottom:8px">Cantidad<input name="cant" type="number" inputmode="numeric" min="1" step="1" value="1" style="width:100%" /></label>
    <p class="alerta" id="errC" style="min-height:1em;margin:4px 0"></p>
    <div style="display:flex;gap:8px"><button class="btn sec" id="noC" style="flex:1">Cancelar</button><button class="btn" id="siC" style="flex:2">Agregar</button></div>`;
  document.body.appendChild(dlg);
  const f = (n) => dlg.querySelector(`[name=${n}]`);
  const ok = () => {
    const precio = Math.round(Number(f("precio").value) || 0);
    if (precio <= 0) { dlg.querySelector("#errC").textContent = "Escribe el precio."; f("precio").focus(); return; }
    carrito.push({
      productoId: "comun-" + Date.now().toString(36), comun: true, codigo: "", descripcion: f("desc").value.trim() || "Producto común",
      precio, costo: 0, existencia: 0, cantidad: Math.max(1, Math.round(Number(f("cant").value) || 1)),
    });
    dlg.close(); pintar();
  };
  dlg.querySelector("#siC").onclick = ok;
  dlg.querySelector("#noC").onclick = () => dlg.close();
  dlg.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } });
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
  setTimeout(() => f("precio").focus(), 50);
}

function pintar() {
  const total = carrito.reduce((s, i) => s + infoLinea(i).importe, 0);
  app.innerHTML = `
    ${lan ? `<div style="text-align:right;margin:-4px 0 6px"><span id="estadoPC" style="font-size:12px;padding:3px 10px;border-radius:999px"></span></div>`
      : (cajaId ? `<p style="font-size:12px;color:var(--suave);margin:0 0 6px">Para vender sin internet, escanea otra vez el QR de la PC (📷 QR en el panel).</p>` : "")}
    <div style="display:flex;align-items:center;gap:6px;margin:0 0 8px">
      <div style="font-size:17px;font-weight:700;flex:1">🧾 Venta nueva</div>
      <button id="verVentas" class="btn sec" style="padding:8px 10px;font-size:13px">Ventas y devoluciones</button>
      <button id="salirCaja" class="btn sec" style="padding:8px 10px;font-size:13px">Salir de caja</button>
    </div>
    <div class="fila">
      <input id="codigo" placeholder="Código de barras" inputmode="numeric" />
      <button id="escanear" class="btn sec" title="Escanear con cámara">📷</button>
      <button id="agregar" class="btn">Agregar</button>
    </div>
    <div style="margin:-2px 0 6px"><button id="comun" class="btn sec" style="width:100%">＋ Producto común (sin código)</button></div>
    <p id="msg" class="alerta"></p>
    <div class="lista">
      ${carrito.map((i) => { const li = infoLinea(i); return `<div class="item">
        <div><strong>${esc(i.descripcion)}</strong><br><small>${formato(i.precio)} × ${i.cantidad} = ${formato(li.importe)}${li.promo ? ` · ${esc(reglaPromo(li.promo, formato))}` : ""}</small></div>
        <div class="acc">
          <button data-a="menos" data-id="${i.productoId}">−</button>
          <input class="cant-cel" data-id="${i.productoId}" type="number" inputmode="numeric" min="1" step="1" value="${i.cantidad}"
            style="width:56px;text-align:center;font-size:18px;font-weight:700;padding:6px 2px" aria-label="Cantidad" />
          <button data-a="mas" data-id="${i.productoId}">+</button>
          <button data-a="quitar" data-id="${i.productoId}">×</button>
        </div></div>`; }).join("") || `<div class="vacio">Sin artículos</div>`}
    </div>
    <div class="cobro">
      <div class="total">${formato(total)}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">${formasCel().map(([k, t]) => `<button type="button" class="btn ${pago.metodo === k ? "" : "sec"}" data-forma="${k}" style="flex:1;padding:10px 6px;font-size:14px">${t}</button>`).join("")}</div>
      <div id="extra"></div>
      <button id="cobrar" class="btn grande" ${carrito.length ? "" : "disabled"}>Cobrar</button>
      <button id="vaciar" class="btn sec">Cancelar venta</button>
    </div>
    <div id="video" hidden></div>`;

  const codigo = document.getElementById("codigo");
  const msg = document.getElementById("msg");
  const extra = document.getElementById("extra");
  if (!formasCel().some(([k]) => k === pago.metodo)) pago.metodo = formasCel()[0]?.[0] || "efectivo";

  const pintarExtra = () => {
    if (pago.metodo === "efectivo") {
      extra.innerHTML = `<input id="recibido" type="number" min="0" step="1" inputmode="numeric" placeholder="Paga con (vacío = exacto)" value="${esc(pago.recibido)}" />
        <div id="devolver" style="font-size:16px"></div>`;
      const r = extra.querySelector("#recibido");
      const dev = () => {
        pago.recibido = r.value;
        const rec = Number(r.value) || 0;
        extra.querySelector("#devolver").innerHTML = rec ? (rec >= total ? `Devolver: <b>${formato(rec - total)}</b>` : `<span style="color:var(--alerta)">Faltan ${formato(total - rec)}</span>`) : "";
      };
      r.oninput = dev; dev();
    } else if (pago.metodo === "transferencia") {
      if (!mediosCel().includes(pago.medio)) pago.medio = mediosCel()[0];
      extra.innerHTML = `<div style="display:flex;gap:6px;flex-wrap:wrap">${mediosCel().map((m) => `<button type="button" class="btn ${pago.medio === m ? "" : "sec"}" data-medio="${esc(m)}" style="flex:1;padding:8px 6px;font-size:13px">${esc(m)}</button>`).join("")}</div>
        <input id="referencia" placeholder="Referencia (opcional)" value="${esc(pago.referencia)}" />`;
      extra.querySelectorAll("[data-medio]").forEach((b) => b.onclick = () => { pago.medio = b.dataset.medio; pintarExtra(); });
      extra.querySelector("#referencia").oninput = (e) => { pago.referencia = e.target.value; };
    } else extra.innerHTML = "";
  };
  document.querySelectorAll("[data-forma]").forEach((b) => b.onclick = () => {
    pago.metodo = b.dataset.forma;
    document.querySelectorAll("[data-forma]").forEach((x) => x.classList.toggle("sec", x !== b));
    pintarExtra();
  });
  pintarExtra();

  const agregar = (texto) => {
    msg.textContent = "";
    const lc = (c) => String(c ?? "").replace(/[^0-9a-z]/gi, "").toUpperCase();
    const p = productos.find((x) => x.activo !== false && lc(x.codigo) && lc(x.codigo) === lc(texto));
    if (!p) { msg.textContent = `No existe el código ${texto}.`; return; }
    const existente = carrito.find((i) => i.productoId === p.id);
    const nuevaCant = (existente?.cantidad || 0) + 1;
    if (nuevaCant > (p.existencia || 0)) { msg.textContent = `Solo hay ${p.existencia || 0} de ${p.descripcion}.`; return; }
    if (existente) existente.cantidad = nuevaCant;
    else carrito.push({ productoId: p.id, codigo: p.codigo, descripcion: p.descripcion, precio: p.precio || 0, costo: p.costo || 0, existencia: p.existencia || 0, cantidad: 1 });
    pintar();
  };

  document.getElementById("agregar").onclick = () => agregar(codigo.value);
  document.getElementById("comun").onclick = productoComunCel;
  codigo.addEventListener("keydown", (e) => { if (e.key === "Enter") agregar(codigo.value); });
  document.getElementById("escanear").onclick = () => escanear(agregar);
  document.getElementById("vaciar").onclick = () => { if (carrito.length && !confirm("¿Cancelar esta venta? Se quitan todos los artículos del ticket.")) return; carrito = []; pintar(); };
  // Volver al panel completo (inventario, ventas, cortes, reportes…) como administrador
  document.getElementById("salirCaja").onclick = () => { if (carrito.length && !confirm("Hay artículos en el ticket. ¿Salir de la caja de todos modos?")) return; location.href = `${location.pathname}?panel`; };
  document.getElementById("verVentas").onclick = () => ventasDelDia();
  document.getElementById("cobrar").onclick = () => cobrar(msg);
  pintarEstadoPC();
  app.querySelectorAll(".acc button").forEach((b) => b.onclick = () => {
    const i = carrito.find((x) => x.productoId === b.dataset.id);
    if (!i) return;
    if (b.dataset.a === "mas" && (i.comun || i.cantidad < i.existencia)) i.cantidad++;
    if (b.dataset.a === "menos") i.cantidad = Math.max(1, i.cantidad - 1);
    if (b.dataset.a === "quitar") carrito = carrito.filter((x) => x !== i);
    pintar();
  });
  // Cantidad escrita a mano: tocas el número, pones 2 (o 10) y listo, sin volver a escanear
  app.querySelectorAll(".cant-cel").forEach((inp) => {
    inp.onfocus = () => inp.select();
    const aplicar = () => {
      const i = carrito.find((x) => x.productoId === inp.dataset.id);
      if (!i) return;
      let n = Math.round(Number(inp.value) || 0);
      if (n < 1) n = 1;
      if (i.existencia && n > i.existencia && !String(i.productoId).startsWith("comun")) { n = i.existencia; msg.textContent = `Solo hay ${i.existencia} de ${i.descripcion}.`; }
      i.cantidad = n;
      pintar();
    };
    inp.onchange = aplicar;
    inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); aplicar(); } };
  });
  codigo.focus();
}

// Lector de códigos con la cámara. Usa ZXing, así funciona en la app de Android y en cualquier navegador.
export async function escanear(onCodigo) {
  if (!navigator.mediaDevices?.getUserMedia) {
    alert("Este equipo no tiene cámara disponible. Escribe el código.");
    return;
  }
  const cont = document.getElementById("video");
  cont.hidden = false;
  cont.innerHTML = `<video playsinline muted style="width:100%;border-radius:10px"></video>
    <p id="msgCam" style="color:var(--suave);font-size:13px;margin:6px 0">Apunta la cámara al código de barras.</p>
    <button class="btn sec" id="cerrarCam">Cerrar cámara</button>`;
  const video = cont.querySelector("video");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, focusMode: { ideal: "continuous" } },
    });
  } catch (err) {
    cont.querySelector("#msgCam").textContent = "No se pudo usar la cámara. Revisa el permiso de cámara de la app.";
    return;
  }
  video.srcObject = stream;
  await video.play();
  let controles = null;
  let cerrado = false;
  const cerrar = () => {
    if (cerrado) return;
    cerrado = true;
    controles?.stop();
    stream.getTracks().forEach((t) => t.stop());
    cont.hidden = true;
    cont.innerHTML = "";
  };
  cont.querySelector("#cerrarCam").onclick = cerrar;
  // Se usan los dos lectores a la vez y gana el primero que lea. El nativo (BarcodeDetector) depende de
  // un modelo de Google que el celular descarga por internet: sin datos no leía nada. ZXing viene dentro
  // de la app y funciona sin conexión.
  let nativoActivo = true;
  const leido = (texto) => {
    if (cerrado || !texto) return;
    cerrar();
    onCodigo(texto);
  };
  const reader = new BrowserMultiFormatReader(HINTS_CAMARA, 100);
  const zx = await reader.decodeFromVideoElement(video, (resultado) => { if (resultado) leido(resultado.getText()); });
  controles = { stop: () => { nativoActivo = false; try { zx.stop(); } catch {} } };
  if ("BarcodeDetector" in window) {
    try {
      const soportados = await window.BarcodeDetector.getSupportedFormats?.() || [];
      if (soportados.length) {
        const detector = new window.BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"].filter((f) => soportados.includes(f)) });
        const bucle = async () => {
          if (!nativoActivo || cerrado) return;
          try {
            const lectura = await detector.detect(video);
            if (lectura.length) return leido(lectura[0].rawValue);
          } catch { /* sin modelo o sin conexión: queda ZXing */ }
          setTimeout(bucle, 120);
        };
        bucle();
      }
    } catch { /* queda ZXing */ }
  }
  if (cerrado) controles.stop();
}

// Cobro: descuenta inventario, guarda la venta y sus movimientos en un solo lote.
// El lote queda en cola si no hay internet y se envía al reconectar.
async function cobrar(msg) {
  msg.textContent = "";
  const total = carrito.reduce((s, i) => s + infoLinea(i).importe, 0);
  const metodoPago = pago.metodo;
  const recibido = metodoPago === "efectivo" ? (Number(pago.recibido) || total) : total;
  if (metodoPago === "efectivo" && recibido < total) {
    msg.textContent = "El efectivo recibido no alcanza para el total.";
    return;
  }
  for (const i of carrito) {
    if (i.comun) continue; // producto común: no lleva inventario
    const p = productos.find((x) => x.id === i.productoId);
    if (!p || (p.existencia || 0) < i.cantidad) {
      msg.textContent = `Existencia insuficiente de ${i.descripcion}.`;
      return;
    }
  }

  const dia = hoy();
  const cambio = metodoPago === "efectivo" ? Math.max(0, recibido - total) : 0;
  const ganancia = carrito.reduce((s, i) => s + (infoLinea(i).importe - (Number(i.costo) || 0) * i.cantidad), 0);
  if (lan) return cobrarLAN({ total, ganancia, cambio, metodoPago, recibido, dia });
  // Número de venta: se toma al cobrar (máx. 3 s; sin internet la venta se guarda sin número)
  const folio = await Promise.race([tomarNumeroTicket().catch(() => null), new Promise((r) => setTimeout(() => r(null), 3000))]);
  const batch = writeBatch(db);
  const ventaRef = doc(collection(db, "ventas"));
  batch.set(ventaRef, {
    items: carrito.map((i) => {
      const li = infoLinea(i);
      return { productoId: i.comun ? "" : i.productoId, ...(i.comun ? { comun: true } : {}), codigo: i.codigo, descripcion: i.descripcion, precio: i.precio, costo: i.costo, cantidad: i.cantidad, importe: li.importe, promocion: li.promo ? reglaPromo(li.promo, formato) : "" };
    }),
    total, ganancia, cambio, metodo: metodoPago,
    medio: metodoPago === "transferencia" ? pago.medio || "" : "",
    referencia: metodoPago === "transferencia" ? pago.referencia.trim() : "",
    recibido, clienteId: "", clienteNombre: "",
    origen: "celular", cajaId, ticket: folio, dia, fechaTexto: fechaHora(), creado: serverTimestamp(),
  });
  for (const i of carrito) {
    if (i.comun) continue;
    const p = productos.find((x) => x.id === i.productoId);
    batch.update(doc(db, "productos", i.productoId), { existencia: increment(-i.cantidad) });
    batch.set(doc(collection(db, "movimientos")), {
      productoId: i.productoId, tipo: "venta", cantidad: i.cantidad, sentido: "−",
      existenciaAnterior: p.existencia, existenciaResultante: (p.existencia || 0) - i.cantidad,
      precioVenta: i.precio, costoPromedio: i.costo,
      motivo: `Venta celular #${ventaRef.id.slice(0, 6)}`, dia, fecha: serverTimestamp(), fechaTexto: fechaHora(),
    });
  }
  batch.commit(); // no se espera: sin internet queda en cola y se envía al reconectar
  const ticketCobrado = folio;
  carrito = [];
  Object.assign(pago, { metodo: "efectivo", recibido: "", referencia: "" });
  pintar();
  const aviso = document.createElement("p");
  aviso.className = "ok";
  aviso.textContent = `${ticketCobrado ? "Ticket " + ticketCobrado : "Venta"} registrada${cambio ? ` · cambio ${formato(cambio)}` : ""}. Se sincroniza con la PC.`;
  app.prepend(aviso);
  setTimeout(() => aviso.remove(), 5000);
}

// Venta por red local: queda en la cola del celular y se manda a la PC (de una vez si está conectada).
function cobrarLAN({ total, ganancia, cambio, metodoPago, recibido, dia }) {
  const id = `cel-${cajaId.slice(0, 4)}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  cola.push({
    id, items: carrito.map((i) => {
      const li = infoLinea(i);
      return { productoId: i.comun ? "" : i.productoId, ...(i.comun ? { comun: true } : {}), codigo: i.codigo, descripcion: i.descripcion, precio: i.precio, costo: i.costo, cantidad: i.cantidad, importe: li.importe, promocion: li.promo ? reglaPromo(li.promo, formato) : "" };
    }),
    total, ganancia, cambio, metodo: metodoPago,
    medio: metodoPago === "transferencia" ? pago.medio || "" : "",
    referencia: metodoPago === "transferencia" ? pago.referencia.trim() : "",
    recibido, clienteId: "", clienteNombre: "", ticket: null, dia, fechaTexto: fechaHora(), creadoMs: Date.now(),
  });
  guardarCola();
  // Existencias en el celular de una vez (la PC confirma al sincronizar)
  for (const i of carrito) { const p = productos.find((x) => x.id === i.productoId); if (p) p.existencia = (p.existencia || 0) - i.cantidad; }
  const ticketCobrado = null; // el número lo pone la PC al recibir la venta
  carrito = [];
  Object.assign(pago, { metodo: "efectivo", recibido: "", referencia: "" });
  pintar();
  enviarCola();
  const aviso = document.createElement("p");
  aviso.className = "ok";
  aviso.textContent = `Venta registrada${cambio ? ` · cambio ${formato(cambio)}` : ""}. La PC le pone el número de ticket.`;
  app.prepend(aviso);
  setTimeout(() => aviso.remove(), 5000);
}

// Ventas de hoy en esta caja (y las demás), con botón para devolver una venta completa: regresa el inventario y la marca como devuelta.
let desVentas = null;
function ventasDelDia() {
  const dlg = document.createElement("div");
  dlg.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:50;display:flex;align-items:flex-end;justify-content:center";
  dlg.innerHTML = `<div style="background:var(--panel);border:1px solid var(--borde);border-radius:16px 16px 0 0;width:100%;max-width:560px;max-height:85vh;overflow:auto;padding:14px">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><b style="flex:1;font-size:17px">Ventas</b><button class="btn sec" id="cerrarV">Cerrar</button></div>
    <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px">
      <button class="btn sec" id="diaAnt" style="padding:8px 12px">◀</button>
      <input type="date" id="diaV" value="${hoy()}" max="${hoy()}" style="flex:1;margin:0" />
      <button class="btn sec" id="diaSig" style="padding:8px 12px">▶</button>
    </div>
    <label style="display:flex;gap:8px;align-items:center;font-size:14px;color:var(--suave);margin-bottom:8px"><input type="checkbox" id="soloCaja" checked style="width:auto"> Solo las de este celular</label>
    <div id="listaV"><p class="vacio">Cargando…</p></div></div>`;
  document.body.appendChild(dlg);
  const cerrar = () => { desVentas?.(); desVentas = null; dlg.remove(); };
  dlg.querySelector("#cerrarV").onclick = cerrar;
  dlg.addEventListener("click", (e) => { if (e.target === dlg) cerrar(); });
  let ventas = [];
  const pintarV = () => {
    const solo = dlg.querySelector("#soloCaja").checked;
    const lista = ventas.filter((v) => !solo || v.cajaId === cajaId).sort((a, b) => (b.creadoMs || b.creadoCelular || (typeof b.creado === "number" ? b.creado : b.creado?.toMillis?.()) || 0) - (a.creadoMs || a.creadoCelular || (typeof a.creado === "number" ? a.creado : a.creado?.toMillis?.()) || 0));
    const nombreForma = { efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta", credito: "Crédito", mixto: "Mixto" };
    const formasDe = (v) => (v.pagos?.length ? v.pagos : [{ metodo: v.metodo, monto: v.total, medio: v.medio }])
      .map((p) => ({ forma: nombreForma[p.metodo] || p.metodo || "—", medio: p.medio || "", monto: Number(p.monto) || 0 }));
    const hora = (v) => typeof (v.creado ?? v.creadoMs) === "number" ? new Date(v.creado ?? v.creadoMs).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" }) : v.creado?.toDate ? v.creado.toDate().toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" }) : (String(v.fechaTexto || "").split(/,\s*/).pop() || "");
    // Totales del día por forma de pago (sin las devueltas). En efectivo cuenta lo cobrado, no lo recibido.
    const tot = {};
    for (const v of lista) if (!v.devuelta) {
      const fs = formasDe(v);
      const sumaF = fs.reduce((s, f) => s + f.monto, 0) || 1;
      for (const f of fs) tot[f.forma] = (tot[f.forma] || 0) + Math.round(f.monto * (v.total / sumaF));
    }
    const totalDia = lista.filter((v) => !v.devuelta).reduce((s, v) => s + (v.total || 0), 0);
    dlg.querySelector("#listaV").innerHTML = (lista.length ? `
      <div class="item" style="flex-wrap:wrap;gap:6px 14px;font-size:14px">
        <div style="width:100%"><b>${lista.filter((v) => !v.devuelta).length} tickets · ${formato(totalDia)}</b></div>
        ${Object.entries(tot).map(([k, m]) => `<span>${esc(k)}: <b>${formato(m)}</b></span>`).join("")}
      </div>` : "") + lista.map((v) => `
      <div class="item" style="display:block;${v.devuelta ? "opacity:.55" : ""}">
        <div style="display:flex;align-items:center;gap:8px">
          <b style="flex:1">Ticket ${v.ticket ? esc(String(v.ticket)) : "#" + v.id.slice(0, 6)}</b>
          <span style="color:var(--suave);font-size:13px">${esc(String(v.dia || "").split("-").reverse().join("/"))} · ${esc(hora(v))}</span>
        </div>
        <div style="border-top:1px dashed var(--borde);border-bottom:1px dashed var(--borde);margin:6px 0;padding:4px 0;font-size:13px">
          ${(v.items || []).map((it) => `<div style="display:flex;gap:6px"><span style="flex:1">${it.cantidad}× ${esc(it.descripcion)}</span><span>${formato(it.importe ?? it.precio * it.cantidad)}</span></div>`).join("")}
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <div style="flex:1;font-size:13px;color:var(--suave)">${formasDe(v).map((f) => `${esc(f.forma)}${f.medio ? " (" + esc(f.medio) + ")" : ""}`).join(" + ")}${v.cambio ? ` · cambio ${formato(v.cambio)}` : ""}${v.cajero ? ` · ${esc(v.cajero)}` : v.origen === "celular" ? " · celular" : ""}</div>
          <b>${formato(v.total)}</b>
          ${v.enEspera ? `<small style="color:var(--alerta)">EN ESPERA</small>` : ""}
          ${v.devuelta ? `<small style="color:var(--alerta)">DEVUELTA</small>` : `<button class="btn sec" data-dev="${v.id}" style="padding:6px 10px;font-size:13px">Devolver</button>`}
        </div>
      </div>`).join("") || `<p class="vacio">Sin ventas este día${solo ? " en este celular" : ""}.</p>`;
    dlg.querySelectorAll("[data-dev]").forEach((b) => b.onclick = async () => {
      try {
        b.disabled = true;
        const v = ventas.find((x) => x.id === b.dataset.dev);
        if (lan) {
          if (!confirm(`¿Devolver el ticket ${v.ticket || ""} por ${formato(v.total)}? Se regresa el inventario.`)) return;
          const k = cola.findIndex((x) => x.id === v.id);
          if (k >= 0) { // aún no llegó a la PC: se anula aquí mismo
            cola.splice(k, 1); guardarCola();
            for (const i of v.items) { const p = productos.find((x) => x.id === i.productoId); if (p) p.existencia = (p.existencia || 0) + i.cantidad; }
          } else await pedirPC("devolver", { id: v.id, quien: "Caja celular" });
          await dlg._recargar?.();
          return;
        }
        await devolverVenta(v, "Caja celular");
        // El inventario cambió: se vuelve a cargar al recibir los productos
      } catch (e) { alert(e.message || "No se pudo devolver"); }
      finally { b.disabled = false; }
    });
  };
  dlg.querySelector("#soloCaja").onchange = pintarV;
  // Ventas de cualquier día: con la fecha o con ◀ ▶
  const diaV = dlg.querySelector("#diaV");
  const mover = (n) => { const d = new Date(diaV.value + "T12:00:00"); d.setDate(d.getDate() + n); const iso = d.toISOString().slice(0, 10); if (iso <= hoy()) { diaV.value = iso; diaV.onchange(); } };
  dlg.querySelector("#diaAnt").onclick = () => mover(-1);
  dlg.querySelector("#diaSig").onclick = () => mover(1);
  if (lan) {
    const cargarLAN = async () => {
      const dia = diaV.value || hoy();
      const espera = cola.filter((v) => v.dia === dia).map((v) => ({ ...v, cajaId, enEspera: true }));
      dlg.querySelector(".alerta")?.remove();
      try { const r = await pedirPC("ventas-dia", { dia }); ventas = [...espera, ...(r.ventas || [])]; }
      catch { ventas = espera; dlg.querySelector("#listaV").insertAdjacentHTML("beforebegin", `<p class="alerta" style="margin:0 0 8px">Sin conexión con la PC: solo se ven las ventas en espera de este celular.</p>`); }
      pintarV();
    };
    desVentas = () => {};
    diaV.onchange = cargarLAN;
    cargarLAN();
    dlg._recargar = cargarLAN;
    return;
  }
  const escuchar = () => {
    desVentas?.();
    dlg.querySelector("#listaV").innerHTML = `<p class="vacio">Cargando…</p>`;
    desVentas = onSnapshot(query(collection(db, "ventas"), where("dia", "==", diaV.value || hoy())), (s) => { ventas = s.docs.map((d) => ({ id: d.id, ...d.data() })); pintarV(); });
  };
  diaV.onchange = escuchar;
  escuchar();
}
