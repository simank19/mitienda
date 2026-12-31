// Panel del celular: inventario, ventas, devoluciones, movimientos de caja, cortes,
// reportes y kárdex. Todo se lee de Firestore en tiempo real, igual que en la PC.
import { collection, doc, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db, sesionLista } from "../renderer/firebase.js";
import { hoyISO, rangoPeriodo, mismoCodigo } from "../renderer/util.js";
import { escanear } from "./app.js";
import { ORDENES, ordenar } from "../renderer/ordenProductos.js";
import { devolverVenta } from "../renderer/devolucion.js";

const formato = (v) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(Number(v) || 0);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hora = (d) => (d?.toDate ? d.toDate().toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })
  : typeof d === "number" && d ? new Date(d).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" }) : "");
const tarjeta = (titulo, valor) => `<div class="pv-tarjeta"><small>${esc(titulo)}</small><b>${valor}</b></div>`;
const ms = (d) => d?.toMillis?.() || (typeof d === "number" ? d : 0);
// Ventas del día pedidas a la PC por el wifi: la PC sube a Firebase solo en la noche, así el celular las ve al instante.
async function ventasDesdePC(dia) {
  let pc, caja;
  try { pc = localStorage.getItem("mitiendaPC"); caja = localStorage.getItem("mitiendaCaja"); } catch {}
  if (!pc || !caja) return null;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(`http://${pc}/api/ventas-dia`, { method: "POST", headers: { "X-Caja": caja, "Content-Type": "application/json" }, body: JSON.stringify({ dia }), signal: ctl.signal });
    const j = await r.json();
    return r.ok && Array.isArray(j.ventas) ? j.ventas : null;
  } catch { return null; } finally { clearTimeout(t); }
}

const ESTILOS = `
  .pv-tabs{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;margin-bottom:8px}
  .pv-tabs button{flex:0 0 auto;background:var(--panel);color:var(--texto);border:1px solid var(--borde);border-radius:10px;padding:10px 12px;font-size:14px;cursor:pointer}
  .pv-tabs button.on{background:var(--acento);border-color:var(--acento);color:#fff}
  .pv-tarjetas{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
  .pv-tarjeta{background:var(--panel);border:1px solid var(--borde);border-radius:12px;padding:10px}
  .pv-tarjeta small{color:var(--suave);display:block}
  .pv-tarjeta b{font-size:16px}
  .pv-fila{display:flex;justify-content:space-between;gap:8px;padding:9px 0;border-bottom:1px solid var(--borde);font-size:14px}
  .pv-fila small{color:var(--suave)}
  .pv-bajo{color:var(--alerta)}
  .pv-botones{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
  .pv-botones button{background:transparent;color:var(--texto);border:1px solid var(--borde);border-radius:10px;padding:8px 10px;font-size:13px;cursor:pointer}
  .pv-botones button.on{background:var(--acento);border-color:var(--acento);color:#fff}
  .pv-barras{display:grid;gap:6px;margin-bottom:12px}
  .pv-barra{display:grid;grid-template-columns:70px 1fr 110px;gap:8px;align-items:center;font-size:13px}
  .pv-barra i{display:block;height:12px;background:var(--acento);border-radius:6px}
  input,select{background:#0c0e13;color:var(--texto);border:1px solid var(--borde);border-radius:10px;padding:10px;font-size:15px;width:100%}
  .vacio{color:var(--suave);padding:14px 0;text-align:center}
`;

const VISTAS = [
  ["inv", "Inventario", vistaInventario],
  ["ventas", "Ventas hoy", vistaVentas],
  ["cierre", "Cierre del día", vistaCierre],
  ["dev", "Devoluciones", vistaDevoluciones],
  ["mov", "Movimientos", vistaMovimientos],
  ["cortes", "Cortes", vistaCortes],
  ["rep", "Reportes", vistaReportes],
  ["kar", "Kárdex", vistaKardex],
];

// Suscripciones activas: se cancelan al cambiar de pestaña.
const suscripciones = [];
// Productos pedidos a la PC por el wifi: la PC sube a Firebase solo al cerrar la jornada, así el celular
// ve al instante los productos creados o cambiados hoy (antes no aparecían, p. ej. los Tampicos).
async function productosDesdePC() {
  let pc, caja;
  try { pc = localStorage.getItem("mitiendaPC"); caja = localStorage.getItem("mitiendaCaja"); } catch {}
  if (!pc || !caja) return null;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(`http://${pc}/api/datos?desde=0`, { headers: { "X-Caja": caja }, signal: ctl.signal });
    const j = await r.json();
    return r.ok && Array.isArray(j.productos) ? j.productos : null;
  } catch { return null; } finally { clearTimeout(t); }
}
const escuchar = (ref, cb) => suscripciones.push(onSnapshot(ref, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() })))));

let escuchaFija = null;
export function iniciarPanel(app) {
  // Una sola escucha permanente de productos: las pestañas la comparten y no se vuelven a cobrar todas las lecturas.
  escuchaFija ??= onSnapshot(collection(db, "productos"), () => {}, () => {});
  if (!document.getElementById("pvEstilos")) {
    const st = document.createElement("style");
    st.id = "pvEstilos";
    st.textContent = ESTILOS;
    document.head.appendChild(st);
  }
  let vinculada = null;
  try { vinculada = localStorage.getItem("mitiendaCaja"); } catch {}
  app.innerHTML = `
    ${vinculada ? `<div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;font-size:14px">
      <span style="flex:1;color:var(--suave)">Este celular está vinculado como caja.</span>
      <button class="btn" id="volverCaja" style="white-space:nowrap">Volver a la caja</button>
      <button class="btn sec" id="desvincular" style="white-space:nowrap">Desvincular</button>
    </div>` : ""}
    <div style="display:flex;gap:6px;margin-bottom:8px">
      <input id="codigoCaja" placeholder="Enlace o código de la caja del PC" />
      <button class="btn sec" id="escanearQR" title="Escanear el QR de la PC" style="white-space:nowrap">📷 QR</button>
      <button class="btn" id="vincular" style="white-space:nowrap">Vincular caja</button>
    </div>
    <div id="videoQR" hidden></div>
    <nav class="pv-tabs">${VISTAS.map(([k, t]) => `<button data-k="${k}">${t}</button>`).join("")}</nav>
    <section id="pv"></section>`;
  app.querySelector(".pv-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-k]");
    if (b) mostrar(app, b.dataset.k);
  });
  // Vincula la caja: pegas el enlace del QR (o su código) y la app pasa al modo caja.
  const vincularCon = (texto) => {
    const id = (String(texto).match(/caja=([A-Za-z0-9_-]+)/) || [, String(texto).trim()])[1];
    const pc = (String(texto).match(/pc=([0-9.]+:\d+)/) || [])[1];
    if (pc) { try { localStorage.setItem("mitiendaPC", pc); } catch {} }
    if (!/^[A-Za-z0-9_-]{6,}$/.test(id || "")) return alert("Ese enlace o código no es válido.");
    location.href = `${location.pathname}?caja=${encodeURIComponent(id)}`;
  };
  if (vinculada) {
    app.querySelector("#volverCaja").onclick = () => { location.href = `${location.pathname}?caja=${encodeURIComponent(vinculada)}`; };
    app.querySelector("#desvincular").onclick = () => {
      if (!confirm("¿Desvincular este celular? Para volver a usarlo como caja tendrás que escanear el QR de nuevo.")) return;
      try { localStorage.removeItem("mitiendaCaja"); localStorage.removeItem("mitiendaPC"); localStorage.removeItem("mitiendaDatosPC"); } catch {}
      location.href = `${location.pathname}?panel`;
    };
  }
  app.querySelector("#vincular").onclick = () => vincularCon(app.querySelector("#codigoCaja").value);
  // Escanea el QR que muestra la PC con la cámara del celular y vincula la caja.
  app.querySelector("#escanearQR").onclick = async () => {
    const cont = app.querySelector("#videoQR");
    if (!navigator.mediaDevices?.getUserMedia) return alert("Este equipo no tiene cámara disponible. Pega el enlace.");
    cont.hidden = false;
    cont.innerHTML = `<video playsinline muted style="width:100%;border-radius:10px"></video>
      <p style="color:var(--suave);font-size:13px;margin:6px 0">Apunta la cámara al QR de la PC.</p>
      <button class="btn sec" id="cerrarQR">Cerrar cámara</button>`;
    const video = cont.querySelector("video");
    let stream;
    let controles = null;
    const cerrar = () => {
      controles?.stop();
      stream?.getTracks().forEach((t) => t.stop());
      cont.hidden = true;
      cont.innerHTML = "";
    };
    cont.querySelector("#cerrarQR").onclick = cerrar;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      video.srcObject = stream;
      await video.play();
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      controles = await new BrowserMultiFormatReader().decodeFromVideoElement(video, (r) => {
        if (!r) return;
        const texto = r.getText();
        cerrar();
        vincularCon(texto);
      });
    } catch (err) {
      cerrar();
      alert("No se pudo usar la cámara. Revisa el permiso de cámara del navegador.");
    }
  };
  mostrar(app, "inv");
}

async function mostrar(app, clave) {
  suscripciones.splice(0).forEach((u) => u());
  app.querySelectorAll(".pv-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.k === clave));
  const cont = app.querySelector("#pv");
  cont.innerHTML = `<p class="vacio">Cargando…</p>`;
  await sesionLista;
  const vista = VISTAS.find((v) => v[0] === clave);
  vista[2](cont);
}

// ---- Inventario ----
function vistaInventario(cont) {
  cont.innerHTML = `<input id="buscar" placeholder="Buscar producto o código" style="margin-bottom:10px" />
    <div class="pv-botones"><button id="soloHoy">Ingresados hoy</button>
      <select id="orden" style="width:auto">${ORDENES.map((o) => `<option value="${o.id}">${o.texto}</option>`).join("")}</select></div>
    <div class="pv-tarjetas" id="res"></div><div id="lista"></div>`;
  let productos = [];
  let soloHoy = false;
  const inicioHoy = new Date(hoyISO() + "T00:00:00").getTime();
  const pintar = () => {
    const q = cont.querySelector("#buscar").value.trim().toLowerCase();
    cont.querySelector("#soloHoy").classList.toggle("on", soloHoy);
    const activos = productos.filter((p) => p.activo !== false && (!soloHoy || ms(p.creado) >= inicioHoy));
    const bajo = (p) => (p.existencia || 0) <= (p.minimo ?? 3);
    const valor = activos.reduce((s, p) => s + (p.existencia || 0) * (p.costo || 0), 0);
    cont.querySelector("#res").innerHTML = tarjeta("Productos", activos.length)
      + tarjeta("Bajo mínimo", activos.filter(bajo).length) + tarjeta("Valor a costo", formato(valor));
    const lista = ordenar(activos
      .filter((p) => !q || String(p.descripcion || "").toLowerCase().includes(q) || String(p.codigo || "").includes(q)),
      cont.querySelector("#orden").value);
    cont.querySelector("#lista").innerHTML = lista.map((p) => `
      <div class="pv-fila ${bajo(p) ? "pv-bajo" : ""}">
        <span><strong>${esc(p.descripcion)}</strong><br><small>${esc(p.codigo || "")} · ${esc(p.departamento || "")}</small></span>
        <span style="text-align:right">${p.existencia ?? 0} ${esc(p.unidad || "")}<br><small>${formato(p.precio)}</small></span>
      </div>`).join("") || `<p class="vacio">Sin productos.</p>`;
  };
  cont.querySelector("#buscar").addEventListener("input", pintar);
  cont.querySelector("#soloHoy").addEventListener("click", () => { soloHoy = !soloHoy; pintar(); });
  cont.querySelector("#orden").addEventListener("change", pintar);
  let deNube = [], dePC = null;
  const juntar = () => {
    if (!dePC) { productos = deNube; return pintar(); }
    const m = new Map(deNube.map((p) => [p.id, p]));
    for (const p of dePC) m.set(p.id, { ...(m.get(p.id) || {}), ...p }); // la PC manda: es lo más nuevo
    productos = [...m.values()];
    pintar();
  };
  escuchar(collection(db, "productos"), (lista) => { deNube = lista; juntar(); });
  const traer = async () => { const l = await productosDesdePC(); if (l) { dePC = l; juntar(); } };
  traer();
  const reloj = setInterval(() => { if (!cont.isConnected) return clearInterval(reloj); if (!document.hidden) traer(); }, 30000);
}

// ---- Ventas de hoy y días anteriores (desde el 1 de diciembre de 2026) ----
const VENTAS_DESDE_CEL = "2026-12-01";
function vistaVentas(cont) {
  let dia = hoyISO();
  let desuscribir = null;
  const diaAnterior = (iso) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); };
  cont.innerHTML = `
    <div style="display:flex;gap:6px;margin-bottom:10px">
      <button class="btn sec" id="vAyer" style="flex:0 0 auto">‹ Ayer</button>
      <input type="date" id="vFecha" min="${VENTAS_DESDE_CEL}" max="${hoyISO()}" style="flex:1" />
      <button class="btn sec" id="vHoy" style="flex:0 0 auto">Hoy</button>
    </div>
    <div class="pv-tarjetas" id="res"></div><div id="lista"></div>`;
  const fecha = cont.querySelector("#vFecha");
  const cargarDia = () => {
    desuscribir?.();
    fecha.value = dia;
    cont.querySelector("#vAyer").disabled = dia <= VENTAS_DESDE_CEL;
    let deNube = [], dePC = [], actualizadoNube = 0, conPC = false;
    const pintarDia = () => {
      // Se juntan las de Firebase y las de la PC (sin repetir); manda la versión de la PC, que es la más nueva
      const m = new Map(deNube.map((v) => [v.id, v]));
      for (const v of dePC) m.set(v.id, v);
      const lista = [...m.values()];
      const t = (v) => ms(v.creado) || v.creadoMs || v.creadoCelular || 0;
      lista.forEach((v) => { if (!ms(v.creado)) v.creado = t(v) || v.creado; });
      const ordenadas = lista.sort((a, b) => t(b) - t(a));
      const validas = ordenadas.filter((v) => !v.devuelta);
      const total = validas.reduce((t, v) => t + (v.total || 0), 0);
      const ganancia = validas.reduce((t, v) => t + (v.ganancia || 0), 0);
      const origen = conPC ? "En vivo desde la PC (wifi)" : actualizadoNube
        ? `Desde la nube · actualizado ${new Date(actualizadoNube).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" })}` : "";
      cont.querySelector("#res").innerHTML = (origen ? `<div style="grid-column:1/-1;font-size:12px;opacity:.75">${origen}</div>` : "") + tarjeta("Ventas", validas.length) + tarjeta("Total", formato(total))
        + tarjeta("Ganancia", formato(ganancia)) + tarjeta("Devueltas", ordenadas.length - validas.length);
      cont.querySelector("#lista").innerHTML = ordenadas.map((v) => `
        <div class="pv-fila ${v.devuelta ? "pv-bajo" : ""}">
          <span><strong>${hora(v.creado)}</strong> · ${esc(v.cajero || "")}<br><small>${(v.items || []).map((it) => `${it.cantidad}× ${esc(it.descripcion)}`).join(", ") || "Sin artículos"} · ${esc(v.origen || "")}</small></span>
          <span style="text-align:right">${formato(v.total)}<br>${v.devuelta ? "<small>DEVUELTA</small>" : v._resumen ? "" : `<button class="btn sec" data-dev="${v.id}" style="padding:6px 10px;font-size:13px;margin-top:4px">Devolver</button>`}</span>
        </div>`).join("") || `<p class="vacio">Sin ventas ese día.</p>`;
      cont.querySelectorAll("[data-dev]").forEach((b) => b.onclick = async () => {
        try { b.disabled = true; await devolverVenta(lista.find((x) => x.id === b.dataset.dev), "Celular (admin)"); }
        catch (e) { alert(e.message || "No se pudo devolver"); }
        finally { b.disabled = false; }
      });
    };
    const diaPedido = dia;
    // Hoy: el resumen que la PC sube cada 2 minutos (1 documento, sirve estando lejos). Días anteriores: ventas subidas.
    const unsubNube = dia === hoyISO()
      ? onSnapshot(doc(db, "resumenes", dia), (s) => {
          const r = s.data();
          deNube = (r?.ventas || []).map((v) => ({
            id: v.id, creado: v.t, ticket: v.ticket, total: v.total, ganancia: v.ganancia, cajero: v.cajero,
            origen: v.origen, devuelta: v.devuelta, _resumen: true,
            items: (v.items || []).map((i) => ({ descripcion: i.d, cantidad: i.c, importe: i.i })),
          }));
          actualizadoNube = r?.actualizado || 0;
          pintarDia();
        }, () => {})
      : onSnapshot(query(collection(db, "ventas"), where("dia", "==", dia)), (s) => {
          deNube = s.docs.map((d) => ({ id: d.id, ...d.data() }));
          pintarDia();
        }, () => {});
    const traerPC = async () => {
      const v = await ventasDesdePC(diaPedido);
      conPC = !!v;
      if (v && diaPedido === dia) { dePC = v; pintarDia(); }
    };
    traerPC();
    const reloj = setInterval(() => { if (!document.hidden) traerPC(); }, 15000);
    desuscribir = () => { unsubNube(); clearInterval(reloj); };
  };
  cont.querySelector("#vAyer").addEventListener("click", () => { dia = diaAnterior(dia); cargarDia(); });
  cont.querySelector("#vHoy").addEventListener("click", () => { dia = hoyISO(); cargarDia(); });
  fecha.addEventListener("change", () => {
    if (!fecha.value) return;
    dia = fecha.value < VENTAS_DESDE_CEL ? VENTAS_DESDE_CEL : fecha.value > hoyISO() ? hoyISO() : fecha.value;
    cargarDia();
  });
  suscripciones.push(() => desuscribir?.());
  cargarDia();
}

// ---- Cierre del día (solo para ver) ----
function vistaCierre(cont) {
  cont.innerHTML = `<div class="pv-tarjetas" id="res"></div><div id="pagos"></div>`;
  const hoy = hoyISO();
  let ventasHoy = [];
  let turnosHoy = [];
  const pintarCierre = () => {
    const validas = ventasHoy.filter((v) => !v.devuelta);
    const devueltas = ventasHoy.filter((v) => v.devuelta);
    const total = validas.reduce((s, v) => s + (v.total || 0), 0);
    const ganancia = validas.reduce((s, v) => s + (v.ganancia || 0), 0);
    const pagado = (m) => validas.reduce((s, v) => s + ((v.pagos || []).filter((p) => p.metodo === m).reduce((t, p) => t + (p.monto || 0), 0)), 0);
    const efectivo = pagado("efectivo");
    const cajaInicial = turnosHoy.reduce((s, t) => s + (t.efectivoInicial || 0), 0);
    const hayCaja = turnosHoy.length > 0;
    const devolucionesEfectivo = devueltas.reduce((s, v) => s + (v.totalDevuelto || 0), 0);
    cont.querySelector("#res").innerHTML = tarjeta("Total vendido", formato(total))
      + tarjeta("Ventas", validas.length) + tarjeta("Ganancia", formato(ganancia))
      + tarjeta("Caja inicial", hayCaja ? formato(cajaInicial) : "Sin registrar")
      + tarjeta("Efectivo esperado", hayCaja ? formato(cajaInicial + efectivo - devolucionesEfectivo) : formato(efectivo))
      + tarjeta("Devoluciones", formato(devolucionesEfectivo));
    cont.querySelector("#pagos").innerHTML = `
      <div class="pv-fila"><span>Efectivo</span><span>${formato(efectivo)}</span></div>
      <div class="pv-fila"><span>Tarjeta</span><span>${formato(pagado("tarjeta"))}</span></div>
      <div class="pv-fila"><span>Vales</span><span>${formato(pagado("vales"))}</span></div>
      <div class="pv-fila"><span>Crédito</span><span>${formato(pagado("credito"))}</span></div>`;
  };
  escuchar(query(collection(db, "ventas"), where("dia", "==", hoy)), (lista) => { ventasHoy = lista; pintarCierre(); });
  escuchar(query(collection(db, "turnos"), where("dia", "==", hoy)), (lista) => { turnosHoy = lista; pintarCierre(); });
}

// ---- Devoluciones ----
function vistaDevoluciones(cont) {
  cont.innerHTML = `<div class="pv-tarjetas" id="res"></div><div id="lista"></div>`;
  escuchar(query(collection(db, "ventas"), where("devuelta", "==", true)), (lista) => {
    const ordenadas = lista.sort((a, b) => ms(b.creado) - ms(a.creado));
    const total = ordenadas.reduce((s, v) => s + (v.total || 0), 0);
    cont.querySelector("#res").innerHTML = tarjeta("Devoluciones", ordenadas.length) + tarjeta("Total devuelto", formato(total));
    cont.querySelector("#lista").innerHTML = ordenadas.slice(0, 100).map((v) => `
      <div class="pv-fila">
        <span><strong>${esc(v.devueltaTexto || hora(v.creado))}</strong><br><small>Venta del ${esc(v.dia)} · por ${esc(v.devueltaCajero || v.cajero || "")}</small></span>
        <span style="text-align:right">${formato(v.total)}</span>
      </div>`).join("") || `<p class="vacio">Sin devoluciones.</p>`;
  });
}

// ---- Movimientos de caja del día (entradas y salidas de efectivo) ----
function vistaMovimientos(cont) {
  cont.innerHTML = `<div class="pv-tarjetas" id="res"></div><div id="lista"></div>`;
  escuchar(query(collection(db, "caja_movimientos"), where("dia", "==", hoyISO())), (lista) => {
    const ordenadas = lista.sort((a, b) => ms(b.creado) - ms(a.creado));
    const suma = (t) => ordenadas.filter((m) => m.tipo === t).reduce((s, m) => s + (m.monto || 0), 0);
    cont.querySelector("#res").innerHTML = tarjeta("Entradas", formato(suma("entrada"))) + tarjeta("Salidas", formato(suma("salida")));
    cont.querySelector("#lista").innerHTML = ordenadas.map((m) => `
      <div class="pv-fila">
        <span><strong>${m.tipo === "entrada" ? "Entrada" : "Salida"}</strong> · ${esc(m.concepto || "")}<br><small>${esc(m.fechaTexto || "")} · ${esc(m.cajero || "")}</small></span>
        <span style="text-align:right;${m.tipo === "salida" ? "color:var(--alerta)" : ""}">${m.tipo === "salida" ? "−" : "+"}${formato(m.monto)}</span>
      </div>`).join("") || `<p class="vacio">Sin movimientos hoy.</p>`;
  });
}

// ---- Cortes guardados ----
function vistaCortes(cont) {
  cont.innerHTML = `<div id="lista"></div>`;
  escuchar(query(collection(db, "cortes"), orderBy("creado", "desc"), limit(30)), (lista) => {
    cont.querySelector("#lista").innerHTML = lista.map((c) => `
      <div class="pv-fila">
        <span><strong>${c.modo === "dia" ? "Corte del día" : "Corte de cajero"} · ${esc(c.dia || "")}</strong><br>
          <small>${esc(c.cajero || "")} · ${c.n ?? 0} ventas · ganancia ${formato(c.ganancia)}</small><br>
          <small>${esc(c.cerradoTexto || "")}</small></span>
        <span style="text-align:right">${formato(c.totalVentas)}<br><small>En caja ${formato(c.enCaja)}</small></span>
      </div>`).join("") || `<p class="vacio">Sin cortes todavía.</p>`;
  });
}

// ---- Reportes por periodo, con barras en tiempo real ----
const PERIODOS = [
  ["dia", "Diario"], ["semana", "Semanal"], ["quincena", "Quincenal"], ["mes", "Mensual"],
  ["trimestre", "Trimestral"], ["semestre", "Semestral"], ["anio", "Anual"],
];

function rangoDe(clave) {
  const hoy = hoyISO();
  if (clave !== "quincena") return rangoPeriodo(clave, hoy);
  const h = new Date();
  const primera = h.getDate() <= 15;
  const desde = new Date(h.getFullYear(), h.getMonth(), primera ? 1 : 16);
  const hasta = new Date(h.getFullYear(), h.getMonth(), primera ? 15 : new Date(h.getFullYear(), h.getMonth() + 1, 0).getDate());
  return { desde: hoyISO(desde), hasta: hoyISO(hasta), etiqueta: `${primera ? "1.ª" : "2.ª"} quincena` };
}

function vistaReportes(cont) {
  cont.innerHTML = `
    <div class="pv-botones" id="periodos">${PERIODOS.map(([k, t]) => `<button data-p="${k}">${t}</button>`).join("")}</div>
    <p id="titulo" style="color:var(--suave);font-size:13px;margin:0 0 8px"></p>
    <div class="pv-tarjetas" id="res"></div>
    <h4 style="margin:8px 0">Ventas por día</h4><div class="pv-barras" id="barras"></div>
    <h4 style="margin:8px 0">Productos más vendidos</h4><div id="top"></div>`;
  let parar = null;
  const cargar = (clave) => {
    parar?.();
    cont.querySelectorAll("#periodos button").forEach((b) => b.classList.toggle("on", b.dataset.p === clave));
    const r = rangoDe(clave);
    cont.querySelector("#titulo").textContent = `${r.etiqueta || ""} · ${r.desde} a ${r.hasta}`;
    parar = onSnapshot(query(collection(db, "ventas"), where("dia", ">=", r.desde), where("dia", "<=", r.hasta)), (s) => {
      const ventas = s.docs.map((d) => d.data()).filter((v) => !v.devuelta);
      pintarReporte(cont, ventas);
    });
    suscripciones.push(() => parar?.());
  };
  cont.querySelector("#periodos").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-p]");
    if (b) cargar(b.dataset.p);
  });
  cargar("mes");
}

function pintarReporte(cont, ventas) {
  const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
  const ganancia = ventas.reduce((s, v) => s + (v.ganancia || 0), 0);
  cont.querySelector("#res").innerHTML = tarjeta("Ventas", formato(total)) + tarjeta("Ganancia", formato(ganancia))
    + tarjeta("Facturas", ventas.length) + tarjeta("Ticket promedio", formato(ventas.length ? total / ventas.length : 0));

  const porDia = {};
  ventas.forEach((v) => (porDia[v.dia] = (porDia[v.dia] || 0) + (v.total || 0)));
  const dias = Object.entries(porDia).sort((a, b) => a[0].localeCompare(b[0]));
  const max = Math.max(1, ...dias.map(([, t]) => t));
  cont.querySelector("#barras").innerHTML = dias.map(([d, t]) => `
    <div class="pv-barra"><span>${esc(d.slice(5))}</span><i style="width:${Math.round((t / max) * 100)}%"></i><span>${formato(t)}</span></div>`).join("")
    || `<p class="vacio">Sin ventas en el periodo.</p>`;

  const prod = {};
  ventas.forEach((v) => (v.items || []).forEach((i) => {
    const p = (prod[i.descripcion] = prod[i.descripcion] || { c: 0, t: 0 });
    p.c += i.cantidad || 0;
    p.t += i.importe || 0;
  }));
  cont.querySelector("#top").innerHTML = Object.entries(prod).sort((a, b) => b[1].t - a[1].t).slice(0, 10)
    .map(([n, p]) => `<div class="pv-fila"><span>${esc(n)}<br><small>${p.c} vendidos</small></span><span>${formato(p.t)}</span></div>`).join("")
    || `<p class="vacio">Sin productos vendidos.</p>`;
}

// ---- Kárdex: movimientos de un producto (entradas, salidas, devoluciones y ajustes) ----
function vistaKardex(cont) {
  cont.innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:10px">
      <input id="codKar" placeholder="Escanea o escribe el código" autocomplete="off" enterkeyhint="search" />
      <button class="btn sec" id="camKar" title="Escanear con cámara" style="flex:0 0 auto;width:auto">📷</button>
    </div>
    <div id="video" hidden style="margin-bottom:10px"></div>
    <select id="prod" style="margin-bottom:10px"><option value="">Elige un producto…</option></select><div id="lista"></div>`;
  // Escanear (cámara o lector) muestra los movimientos de ese producto
  const porCodigo = (codigo) => {
    const p = productos.find((x) => mismoCodigo(x.codigo, codigo));
    const sel = cont.querySelector("#prod");
    sel.value = p?.id || "";
    sel.dispatchEvent(new Event("change"));
    if (!p) cont.querySelector("#lista").innerHTML = `<p class="vacio">No existe un producto con código ${esc(codigo)}.</p>`;
  };
  const cod = cont.querySelector("#codKar");
  cod.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const v = cod.value.trim(); cod.value = "";
    if (v) porCodigo(v);
  });
  cont.querySelector("#camKar").onclick = () => { cont.querySelector("#cerrarCam")?.click(); escanear(porCodigo); };
  suscripciones.push(() => cont.querySelector("#cerrarCam")?.click());
  let productos = [];
  let parar = null;
  escuchar(collection(db, "productos"), (lista) => {
    productos = lista.filter((p) => p.activo !== false).sort((a, b) => String(a.descripcion).localeCompare(String(b.descripcion), "es"));
    const sel = cont.querySelector("#prod");
    const actual = sel.value;
    sel.innerHTML = `<option value="">Elige un producto…</option>` + productos.map((p) => `<option value="${esc(p.id)}">${esc(p.descripcion)}</option>`).join("");
    sel.value = actual;
  });
  cont.querySelector("#prod").addEventListener("change", (e) => {
    parar?.();
    const id = e.target.value;
    if (!id) { cont.querySelector("#lista").innerHTML = ""; return; }
    parar = onSnapshot(query(collection(db, "movimientos"), where("productoId", "==", id)), (s) => {
      const movs = s.docs.map((d) => d.data()).sort((a, b) => ms(b.fecha) - ms(a.fecha));
      const p = productos.find((x) => x.id === id);
      cont.querySelector("#lista").innerHTML = `<p style="margin:0 0 6px"><strong>${esc(p?.descripcion || "")}</strong><br><small>Existencia actual ${p?.existencia ?? 0}</small></p>` + (movs.map((m) => `
        <div class="pv-fila">
          <span><strong>${esc(m.tipo || "")}</strong> · ${esc(m.motivo || "")}<br><small>${esc(m.fechaTexto || "")}</small></span>
          <span style="text-align:right">${esc(m.sentido || "")}${m.cantidad ?? ""}<br><small>Queda ${m.existenciaResultante ?? "—"}</small></span>
        </div>`).join("") || `<p class="vacio">Sin movimientos para este producto.</p>`);
    });
    suscripciones.push(() => parar?.());
  });
}
