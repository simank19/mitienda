import {
  collection, doc, onSnapshot, query, where, runTransaction, serverTimestamp, setDoc, writeBatch, increment, getDocs, getDocsFromCache,
} from "../firestore.js";
import QRCode from "qrcode";
import { db, WEB_URL } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto, mismoCodigo } from "../util.js";
import { gananciaUnitaria } from "../costos.js";
import { promoVigente, importeConPromo, reglaPromo } from "../promos.js";
import { htmlTicket } from "../ticket.js";
import { abrirMovimientoCaja, abrirHistorial, abrirPagoProveedor, momentoVenta } from "./caja.js";
import { modoLocal } from "../nube.js";
import { tomarNumeroTicket } from "../contadores.js";
let reservaInicialPC = null;
// Los tickets abiertos viven aquí para no perderlos al ir a otra pantalla (Inventario, Clientes…) y volver.
// También se guardan en el disco de la PC: si el programa se cierra o se reinicia, los pendientes vuelven.
const CLAVE_TICKETS = "mitienda.ticketsAbiertos";
let guardado = (() => {
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE_TICKETS) || "null");
    if (g && Array.isArray(g.tickets) && g.tickets.length) return g;
  } catch {}
  return null;
})();
let guardarDisco = null;
function guardarTicketsEnDisco() {
  clearTimeout(guardarDisco);
  guardarDisco = setTimeout(() => {
    try { localStorage.setItem(CLAVE_TICKETS, JSON.stringify(guardado)); } catch {}
  }, 300);
}
window.addEventListener("beforeunload", () => { try { if (guardado) localStorage.setItem(CLAVE_TICKETS, JSON.stringify(guardado)); } catch {} });

const MEDIOS_DEFECTO = ["Nequi", "Daviplata", "Bre-B", "Otro"];
const medios = () => window.__config?.mediosTransferencia?.length ? window.__config.mediosTransferencia : MEDIOS_DEFECTO;

// Solo muestra las formas de pago activas en Configuración.
function formasHTML() {
  const f = window.__config?.formasPago || {};
  return [["efectivo", "Efectivo"], ["transferencia", "Transferencia"], ["tarjeta", "Tarjeta"], ["credito", "Crédito (fiado)"]]
    .filter(([k]) => f[k] !== false)
    .map(([k, t]) => `<option value="${k}">${t}</option>`).join("");
}

// Impuesto incluido en el precio: se calcula sobre el total y no cambia el monto cobrado.
function impuestoIncluido(total) {
  const tasa = Number(window.__config?.impuestoTasa) || 0;
  return tasa > 0 ? Math.round((total - total / (1 + tasa / 100)) * 100) / 100 : 0;
}

export function renderVentas(vista) {
  vista.innerHTML = `
    <div class="venta-eleventa">
      <div class="venta-titulo"><span id="tituloTicket">VENTA - Ticket 1</span></div>
      <div class="venta-entrada">
        <label>Código del Producto:</label>
        <input id="codigo" placeholder="Escanea o escribe el código" autofocus data-flechas="propias" />
        <input id="cant" type="number" min="1" step="1" value="1" title="Cantidad" />
        <button class="btn sec" id="btnAgregar">ENTER · Agregar producto</button>
      </div>
      <div class="venta-teclas">
        <div class="grupo-teclas tira-teclas">
          <button class="tecla" id="kF5" title="Pasa al siguiente ticket abierto"><kbd>F5</kbd> Cambiar</button>
          <button class="tecla" id="kF6" title="Guarda el ticket actual para retomarlo después"><kbd>F6</kbd> Pendiente</button>
          <button class="tecla" id="kF7" title="Registra dinero que entra a la caja"><kbd>F7</kbd> Entradas</button>
          <button class="tecla" id="kF8" title="Registra dinero que sale de la caja"><kbd>F8</kbd> Salidas</button>
          <button class="tecla" id="kF9" title="Tomé de caja menor y le pagué a un proveedor (Shift+F9: ver precio)"><kbd>F9</kbd> Proveedor</button>
          <button class="tecla" id="kF10" title="Busca un producto por nombre o código"><kbd>F10</kbd> Buscar</button>
          <button class="tecla" id="kF11" title="Usa el precio de mayoreo en este ticket"><kbd>F11</kbd> Mayoreo</button>
          <button class="tecla" id="kCobrar" title="Cobra la venta e imprime el ticket"><kbd>F12</kbd> Cobrar</button>
          <span class="tira-sep" aria-hidden="true"></span>
          <button class="tecla" id="kInsVarios" title="Artículo sin código"><kbd>Ins</kbd> Varios</button>
          <button class="tecla" id="kCtrlP" title="Busca un artículo común"><kbd>Ctrl+P</kbd> Común</button>
          <button class="tecla" id="kDel" title="Quita el artículo seleccionado de la lista"><kbd>Supr</kbd> Borrar</button>
          <button class="tecla" id="kCajonTecla" title="Abre el cajón de dinero">Abrir cajón</button>
          <button class="tecla" id="kReimprimirTecla" title="Vuelve a imprimir la última venta">Reimprimir</button>
        </div>
      </div>
      <div id="avisoCel" hidden style="background:var(--bg-accent);color:var(--text-accent);border-radius:8px;padding:8px 12px;margin:6px 0;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:14px"></div>
      <div class="venta-tickets" id="pestanas"></div>
      <div class="venta-cuerpo">
        <div class="venta-lista">
          <table>
            <thead><tr><th>Código de Barras</th><th>Descripción del Producto</th><th class="num">Precio Venta</th><th class="num">Cant.</th><th class="num">Importe</th><th class="num">Existencia</th></tr></thead>
            <tbody id="carrito"></tbody>
          </table>
          <p id="msg" class="alerta"></p>
        </div>
        <div class="venta-cobro">
          <button class="btn" id="cobrar" style="width:100%;font-size:18px">F12 · Cobrar e imprimir</button>
          <button class="btn sec" id="cobrarSinTicket" style="width:100%">Cobrar sin ticket</button>
          <div class="venta-gran-total" id="total">$0</div>
          <div class="venta-otros">
            <button class="btn sec" id="btnReimprimir">Reimprimir último ticket</button>
            <button class="btn sec" id="btnCajon">Abrir cajón</button>
            <button class="btn sec" id="btnVentasDia">Ventas del día y devoluciones</button>
            <button class="btn sec" id="vincular">Vincular celular (QR)</button>
          </div>
        </div>
      </div>
      <div class="venta-pie">
        <div><span id="nprod">0</span> Productos en la venta actual.</div>
        <div class="venta-acciones">
          <button class="btn sec" id="btnCambiar">F5 · Cambiar</button>
          <button class="btn sec" id="btnPendiente">F6 · Pendiente</button>
          <button class="btn sec" id="btnEliminar">Eliminar</button>
          <button class="btn sec" id="btnCliente">Asignar cliente</button>
          <button class="btn sec" id="cancelar">Cancelar venta</button>
          <button class="btn sec" id="ventaAnterior" title="Ver el último ticket cobrado (y los anteriores)">◀ Venta anterior</button>
        </div>
        <div class="venta-resumen">
          <div>Total: <strong id="rTotal">$0</strong></div>
          <div>Pagó con: <strong id="rPago">$0</strong></div>
          <div>Cambio: <strong id="rCambio">$0</strong></div>
        </div>
      </div>
      <p id="ultima" style="color:var(--suave);font-size:13px"></p>
    </div>`;

  const codigo = vista.querySelector("#codigo");
  const cant = vista.querySelector("#cant");
  const msg = vista.querySelector("#msg");
  const tbody = vista.querySelector("#carrito");
  const ultima = vista.querySelector("#ultima");
  const pestanas = vista.querySelector("#pestanas");

  let productos = [];
  let clientes = [];
  let promos = [];
  let primeraCarga = true;
  // Varios tickets: cada uno con sus artículos, cliente y modo mayoreo. F6 deja uno pendiente.
  const habiaTickets = !!guardado;
  let tickets = guardado?.tickets || [{ nombre: "Ticket 1", items: [], clienteId: "", mayoreo: false, pendiente: false }];
  let activo = Math.min(guardado?.activo ?? 0, tickets.length - 1);
  let seleccion = -1;
  // focus() sobre la casilla que ya tiene el foco no hace nada, y tras cerrar una ventana esa casilla
  // podía quedar sin recibir teclas: se le quita y se le devuelve el foco.
  { const enfocar = codigo.focus.bind(codigo);
    codigo.focus = (o) => { if (document.activeElement === codigo) codigo.blur(); enfocar(o); }; }
  let numTicket = guardado?.numTicket ?? 1;
  // Las pestañas son Ticket 1, 2, 3… (los abiertos ahora). El número de venta (folio) se toma solo al cobrar.
  const car = () => tickets[activo].items;
  const ticketActual = () => tickets[activo];
  let ultimaVenta = null;

  const unsubs = [
    onSnapshot(collection(db, "productos"), (snap) => {
      productos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }),
    onSnapshot(collection(db, "clientes"), (snap) => {
      clientes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }),
    onSnapshot(collection(db, "promociones"), (snap) => {
      promos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      pintar();
    }),
    // Ventas hechas desde el celular: se guarda su respaldo en la PC al llegar.
    onSnapshot(query(collection(db, "ventas"), where("origen", "==", "celular"), where("dia", "==", hoyISO())), (snap) => {
      if (primeraCarga) { primeraCarga = false; return; }
      snap.docChanges().forEach((ch) => {
        if (ch.type === "added" && !snap.metadata.fromCache) {
          window.mitienda?.guardarRespaldo?.(`venta-celular-${ch.doc.id}.json`, { id: ch.doc.id, ...ch.doc.data() });
          mostrarAvisoCelular(ch.doc.data());
        }
      });
    }),
  ];
  // Aviso de una venta cobrada en el celular; no cambia el ticket que se está cobrando en la PC.
  function mostrarAvisoCelular(v) {
    const av = vista.querySelector("#avisoCel");
    const hora = v.creado?.toDate ? v.creado.toDate().toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" }) : "";
    av.innerHTML = `<span>Venta desde el celular cobrada · ${v.total ? `$${Math.round(v.total).toLocaleString("es-CO")}` : ""} · ${esc(hora)}</span><button class="btn sec" id="cerrarAvisoCel">Cerrar</button>`;
    av.hidden = false;
    av.querySelector("#cerrarAvisoCel").addEventListener("click", () => { av.hidden = true; });
  }
  window.__unsubVista?.();
  // Al salir de Ventas se quitan las teclas y el foco automático. Antes se quedaban puestos y cada visita
  // a Ventas los sumaba otra vez: por eso «+» sumaba 2, 3 o 4 y F10 abría la búsqueda repetida.
  window.__unsubVista = () => {
    unsubs.forEach((u) => u());
    document.removeEventListener("keydown", onKey);
    vista.removeEventListener("focusout", volverAlCodigo);
    vista.removeEventListener("pointerdown", marcarMouse, true);
    window.removeEventListener("focus", alVolverVentana);
  };
  // Cuando la ventana recupera el foco (tras imprimir, el cajón u otra app), el cursor vuelve al código
  function alVolverVentana() {
    setTimeout(() => {
      const el = document.activeElement;
      if (!codigo.isConnected || document.querySelector("dialog[open]")) return;
      if (el && el !== document.body && el !== codigo && el.matches("input, select, textarea")) return;
      codigo.focus({ preventScroll: true });
    }, 30);
  }
  window.addEventListener("focus", alVolverVentana);
  // F11: mayoreo. F12: cobra e imprime el ticket (lo maneja app.js).
  window.__cobrar = (conTicket) => {
    if (!conTicket && car().length) abrirCajon();
    cobrar(conTicket);
  };

  function onKey(e) {
    if (!vista.contains(codigo)) { document.removeEventListener("keydown", onKey); return; }
    // Lector de códigos: si se escanea con el foco en un botón, las teclas van a la casilla del código.
    const act = document.activeElement;
    if (e.key.length === 1 && /[0-9a-zA-Z]/.test(e.key) && !e.ctrlKey && !e.altKey && !document.querySelector("dialog[open]")
        && !(act && act.matches("input, select, textarea"))) { codigo.focus(); return; }
    // F12 cobra (lo maneja app.js); aquí las demás teclas de la venta.
    if (e.key === "F5") { e.preventDefault(); cambiarTicket(); }
    else if (e.key === "F11") { e.preventDefault(); toggleMayoreo(); }
    else if (e.key === "F6") { e.preventDefault(); pendiente(); }
    else if (e.key === "F7") { e.preventDefault(); abrirMovimientoCaja("entrada"); }
    else if (e.key === "F8") { e.preventDefault(); abrirMovimientoCaja("salida"); }
    else if (e.key === "F9" && e.shiftKey) { e.preventDefault(); verificador(); } // Shift+F9: precio
    else if (e.key === "F9") { e.preventDefault(); abrirPagoProveedor(); }
    else if (e.key === "F10") { e.preventDefault(); buscarProducto(); }
    else if (e.key === "Insert") { e.preventDefault(); productoComun("Varios"); }
    else if (e.ctrlKey && e.key.toLowerCase() === "p") { e.preventDefault(); productoComun(""); }
    else if (e.key === "Delete" && document.activeElement !== codigo) { e.preventDefault(); eliminarSeleccion(); }
    else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && document.activeElement === codigo && car().length) {
      // ↑ ↓ en el código eligen el artículo de la lista (luego + / - / Supr actúan sobre él).
      e.preventDefault();
      const n = car().length;
      // La lista se ve al revés (lo más nuevo arriba): ↓ baja hacia los más viejos
      seleccion = seleccion < 0 ? (e.key === "ArrowDown" ? n - 1 : 0) : (seleccion + (e.key === "ArrowDown" ? -1 : 1) + n) % n;
      pintar();
      tbody.querySelector("tr.seleccionada")?.scrollIntoView({ block: "nearest" });
    }
    else if (e.key === "Delete" && document.activeElement === codigo && !codigo.value && seleccion >= 0) { e.preventDefault(); eliminarSeleccion(); }
    else if (e.key === "+" && !document.querySelector("dialog[open]")) { e.preventDefault(); sumarUnidad(1); }
    else if (e.key === "-" && !document.querySelector("dialog[open]") && (document.activeElement !== codigo || !codigo.value)) { e.preventDefault(); sumarUnidad(-1); }
  }

  // Tecla + (o -): suma o resta una unidad al artículo seleccionado, o al último escaneado.
  function sumarUnidad(d) {
    const lista = car();
    if (!lista.length) return;
    const i = seleccion >= 0 && lista[seleccion] ? seleccion : lista.length - 1;
    const item = lista[i];
    const nueva = item.cantidad + d;
    if (nueva < 1) return;
    if (d > 0 && !item.comun) {
      const p = productos.find((x) => x.id === item.productoId);
      const hay = p ? (p.existencia || 0) : item.existencia;
      if (nueva > hay) { msg.textContent = `Existencia insuficiente de ${item.descripcion} (hay ${hay}).`; return; }
    }
    item.cantidad = nueva;
    seleccion = i;
    msg.textContent = "";
    pintar();
    codigo.focus();
  }
  document.addEventListener("keydown", onKey);

  codigo.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    agregarPorCodigo(codigo.value.trim());
  });
  vista.querySelector("#btnAgregar").addEventListener("click", () => agregarPorCodigo(codigo.value.trim()));
  vista.querySelector("#kInsVarios").addEventListener("click", () => productoComun("Varios"));
  vista.querySelector("#kCtrlP").addEventListener("click", () => productoComun(""));
  vista.querySelector("#kF10").addEventListener("click", buscarProducto);
  vista.querySelector("#kF11").addEventListener("click", toggleMayoreo);
  vista.querySelector("#kF7").addEventListener("click", () => abrirMovimientoCaja("entrada"));
  vista.querySelector("#kF8").addEventListener("click", () => abrirMovimientoCaja("salida"));
  vista.querySelector("#kDel").addEventListener("click", eliminarSeleccion);
  vista.querySelector("#kF9").addEventListener("click", abrirPagoProveedor);
  vista.querySelector("#kF5").addEventListener("click", cambiarTicket);
  vista.querySelector("#kF6").addEventListener("click", pendiente);
  vista.querySelector("#kCobrar").addEventListener("click", () => cobrar(true));
  vista.querySelector("#kCajonTecla").addEventListener("click", () => abrirCajon());
  vista.querySelector("#kReimprimirTecla").addEventListener("click", () => {
    if (!ultimaVenta) return toastMsg("Aún no hay ventas para reimprimir.");
    imprimirVenta(ultimaVenta);
  });
  vista.querySelector("#btnCambiar").addEventListener("click", cambiarTicket);
  vista.querySelector("#btnPendiente").addEventListener("click", pendiente);
  vista.querySelector("#btnEliminar").addEventListener("click", eliminarSeleccion);
  vista.querySelector("#btnCliente").addEventListener("click", asignarCliente);
  vista.querySelector("#btnReimprimir").addEventListener("click", () => {
    if (!ultimaVenta) return toastMsg("Aún no hay ventas para reimprimir.");
    imprimirVenta(ultimaVenta);
  });
  vista.querySelector("#btnCajon").addEventListener("click", () => abrirCajon());
  vista.querySelector("#btnVentasDia").addEventListener("click", () => abrirHistorial(imprimirVenta));
  vista.querySelector("#cancelar").addEventListener("click", () => {
    // Cancelar vacía el ticket; si era pendiente y hay otros, se cierra la pestaña y se va a uno libre
    tickets[activo].items = [];
    if (tickets[activo].pendiente && tickets.length > 1) { tickets.splice(activo, 1); irATicketLibre(); }
    else tickets[activo].pendiente = false;
    seleccion = -1;
    msg.textContent = "";
    pintar();
    codigo.focus();
  });
  vista.querySelector("#ventaAnterior").addEventListener("click", verVentasAnteriores);
  vista.querySelector("#cobrar").addEventListener("click", () => cobrar(true));
  vista.querySelector("#cobrarSinTicket").addEventListener("click", () => window.__cobrar(false));
  vista.querySelector("#vincular").addEventListener("click", vincularCelular);

  // Lector de código de barras: el campo de código recupera el foco después de cualquier
  // clic dentro de la venta, salvo que haya una ventana abierta o se esté escribiendo en otro campo.
  // Solo después de un clic: si te mueves con el teclado entre botones, el foco no se devuelve al código.
  let porMouse = false;
  function marcarMouse() { porMouse = true; setTimeout(() => (porMouse = false), 400); }
  vista.addEventListener("pointerdown", marcarMouse, true);
  function volverAlCodigo() { setTimeout(() => {
    const el = document.activeElement;
    if (el === codigo || !vista.contains(codigo) || document.querySelector("dialog[open]")) return;
    if (!porMouse && el && el !== document.body) return;
    if (el && el !== document.body && !vista.contains(el)) return;
    if (el && ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName) && el !== codigo) return;
    codigo.focus();
  }, 0); }
  vista.addEventListener("focusout", volverAlCodigo);
  codigo.focus();

  tbody.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-a]");
    const fila = e.target.closest("tr[data-i]");
    if (fila && !b) { seleccion = Number(fila.dataset.i); pintar(); return; }
    if (!b) return;
    const item = car()[Number(b.dataset.i)];
    if (!item) return;
    if (b.dataset.a === "mas") item.cantidad++;
    if (b.dataset.a === "menos") item.cantidad = Math.max(1, item.cantidad - 1);
    msg.textContent = "";
    pintar();
    codigo.focus();
  });

  function toastMsg(t) { msg.textContent = t; }
  // Al terminar una venta el cursor vuelve solo a la casilla de código para escanear la siguiente
  // (varias veces por si la impresión o el cajón le quitan el foco a la ventana).
  function trasVenta() {
    const ir = () => {
      if (!codigo.isConnected || document.querySelector("dialog[open]")) return;
      const el = document.activeElement;
      if (el && el !== codigo && el !== document.body && el.matches("input, select, textarea")) return;
      if (el !== codigo) codigo.focus({ preventScroll: true });
    };
    ir();
    [80, 300, 800, 1600].forEach((ms) => setTimeout(ir, ms));
    // Si Windows le quitó el teclado a la ventana, se le devuelve (revisa durante 4 segundos)
    let n = 0;
    const vigilar = setInterval(() => {
      if (++n > 16 || !codigo.isConnected) return clearInterval(vigilar);
      if (!document.hasFocus()) window.mitienda?.ventana?.reenfocar?.()?.then?.(ir);
      else ir();
    }, 250);
  }

  function abrirCajon() {
    window.mitienda?.impresion?.cajon?.(window.__config?.impresora || "")
      .catch((err) => toastMsg(err.message)).finally(trasVenta);
  }

  function imprimirVenta(v) {
    const r = window.mitienda?.impresion?.imprimir?.(htmlTicket(v, window.__config), window.__config?.impresora || "", window.__config?.ticketAncho || 80);
    Promise.resolve(r).catch(() => {}).finally(trasVenta);
  }

  // Ventana «Venta anterior»: el último ticket cobrado hoy, con ◀ ▶ para ir a los anteriores
  async function verVentasAnteriores() {
    const q = query(collection(db, "ventas"), where("dia", "==", hoyISO()));
    const snap = await getDocsFromCache(q).catch(() => getDocs(q).catch(() => null));
    const lista = (snap?.docs || []).map((d) => ({ id: d.id, ...d.data() }))
      .filter((v) => v.origen !== "eleventa")
      .map((v) => ({ ...v, _ms: momentoVenta(v) }))
      .sort((a, b) => b._ms - a._ms);
    if (!lista.length) return toastMsg("Hoy todavía no hay ventas cobradas.");
    let i = 0;
    const dlg = document.createElement("dialog");
    dlg.style.minWidth = "560px";
    document.body.appendChild(dlg);
    const pintarV = () => {
      const v = lista[i];
      const hora = v._ms ? new Date(v._ms).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" }) : "";
      const pagos = (v.pagos || []).map((p) => `${p.metodo} ${formatoCOP(p.monto)}`).join(" · ") || v.metodoPago || "";
      dlg.innerHTML = `
        <h3 style="margin:0 0 4px">${v.ticket ? "Ticket " + v.ticket : "Venta #" + v.id.slice(0, 6)} · ${hora}${v.devuelta ? " · <span style='color:var(--alerta)'>DEVUELTA</span>" : ""}</h3>
        <div style="color:var(--suave);font-size:13px;margin-bottom:8px">${i + 1} de ${lista.length} de hoy · ${esc(v.cajero || "")} · ${esc(pagos)}</div>
        <table style="width:100%"><thead><tr><th class="num">Cant.</th><th>Producto</th><th class="num">Precio</th><th class="num">Importe</th></tr></thead>
        <tbody>${(v.items || []).map((it) => `<tr><td class="num">${it.cantidad}</td><td>${esc(it.descripcion || "")}</td>
          <td class="num">${formatoCOP(it.precio || 0)}</td><td class="num">${formatoCOP(it.importe ?? (it.precio || 0) * (it.cantidad || 0))}</td></tr>`).join("")}</tbody></table>
        <div style="display:flex;justify-content:space-between;margin-top:10px;font-size:18px"><b>Total</b><b>${formatoCOP(v.total || 0)}</b></div>
        ${v.cambio ? `<div style="color:var(--suave)">Pagó con ${formatoCOP(v.recibido || 0)} · cambio ${formatoCOP(v.cambio)}</div>` : ""}
        <div style="display:flex;gap:8px;justify-content:space-between;margin-top:14px">
          <span><button class="btn sec" id="vaAnt" ${i >= lista.length - 1 ? "disabled" : ""}>◀ Anterior</button>
          <button class="btn sec" id="vaSig" ${i === 0 ? "disabled" : ""}>Siguiente ▶</button></span>
          <span><button class="btn sec" id="vaImp">Reimprimir</button> <button class="btn" id="vaCerrar">Cerrar</button></span>
        </div>`;
      dlg.querySelector("#vaAnt").onclick = () => { if (i < lista.length - 1) { i++; pintarV(); } };
      dlg.querySelector("#vaSig").onclick = () => { if (i > 0) { i--; pintarV(); } };
      dlg.querySelector("#vaImp").onclick = () => imprimirVenta(lista[i]);
      dlg.querySelector("#vaCerrar").onclick = () => dlg.close();
      dlg.querySelector("#vaCerrar").focus();
    };
    dlg.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft" && i < lista.length - 1) { e.preventDefault(); e.stopPropagation(); i++; pintarV(); }
      else if (e.key === "ArrowRight" && i > 0) { e.preventDefault(); e.stopPropagation(); i--; pintarV(); }
    });
    dlg.addEventListener("close", () => { dlg.remove(); codigo.focus(); });
    pintarV();
    dlg.showModal();
  }

  function cambiarTicket() {
    activo = (activo + 1) % tickets.length;
    seleccion = -1;
    pintar();
    codigo.focus();
  }

  // Ticket nuevo: solo una pestaña más; el número de venta se toma al cobrar.
  // Cada pestaña conserva su número aunque se cobren otras (antes «Ticket 2» pasaba a llamarse «Ticket 1»).
  function nuevoTicket() {
    const usados = new Set(tickets.map((t) => t.n));
    let n = 1; while (usados.has(n)) n++;
    const nuevo = { nombre: "", n, items: [], clienteId: "", mayoreo: false, pendiente: false };
    tickets.push(nuevo);
    return nuevo;
  }
  tickets.forEach((t, i) => { if (!t.n) t.n = i + 1; });
  const nombreTicket = (t) => `Ticket ${t.n || tickets.indexOf(t) + 1}`;
  // Va a un ticket vacío que no esté pendiente (o abre uno nuevo): lo que se escanee nunca cae en un pendiente.
  function irATicketLibre() {
    let i = tickets.findIndex((t) => !t.pendiente && !t.items.length);
    if (i < 0) { nuevoTicket(); i = tickets.length - 1; }
    activo = i;
  }

  function pendiente() {
    const t = tickets[activo];
    if (!t.items.length) return toastMsg("No hay artículos para dejar pendiente.");
    t.pendiente = true;
    irATicketLibre();
    seleccion = -1;
    pintar();
    codigo.focus();
  }

  function eliminarSeleccion() {
    if (seleccion < 0 || !car()[seleccion]) return toastMsg("Selecciona un artículo para eliminarlo.");
    car().splice(seleccion, 1);
    // El selector queda en el artículo que se ve arriba del borrado (el siguiente más nuevo); si no hay, el de abajo
    seleccion = car().length ? Math.min(seleccion, car().length - 1) : -1;
    pintar();
    codigo.focus();
  }

  function toggleMayoreo() {
    ticketActual().mayoreo = !ticketActual().mayoreo;
    toastMsg(ticketActual().mayoreo ? "Precio de mayoreo activado para este ticket." : "Precio normal.");
    pintar();
  }

  function asignarCliente() {
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <form method="dialog" class="card" style="min-width:340px">
        <h3 style="margin-top:0">Asignar cliente</h3>
        <select name="cliente" style="width:100%">
          <option value="">Sin cliente</option>
          ${clientes.map((c) => `<option value="${c.id}" ${c.id === ticketActual().clienteId ? "selected" : ""}>${esc(c.nombre)}</option>`).join("")}
        </select>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
          <button class="btn sec" value="cancel">Cancelar</button>
          <button class="btn" value="ok" id="okCli">Aceptar</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => {
      if (dlg.returnValue === "ok") ticketActual().clienteId = dlg.querySelector("select").value;
      dlg.remove();
      pintar();
    });
    dlg.showModal();
  }

  // Ctrl+P «Producto común» e Ins «Varios»: vender algo que no está en el inventario (como en Eleventa).
  // Solo pide descripción, precio y cantidad; no descuenta existencias.
  function productoComun(desc0) {
    if (document.querySelector("dialog[open]")) return;
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <form method="dialog" class="card" style="min-width:420px">
        <h3 style="margin-top:0">${desc0 ? "Varios (Ins)" : "Producto común (Ctrl+P)"}</h3>
        <p style="margin:0 0 10px;opacity:.75">Para vender algo que no está en el inventario. No descuenta existencias.</p>
        <div class="grid-form">
          <label>Descripción<input name="desc" value="${esc(desc0)}" required placeholder="Ej. Bolsa, servicio, artículo suelto" /></label>
          <label>Precio (COP)<input name="precio" type="number" min="1" step="any" required /></label>
          <label>Cantidad<input name="cant" type="number" min="1" step="1" value="1" required /></label>
        </div>
        <p class="alerta" id="err"></p>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
          <button class="btn sec" value="cancel">Cancelar</button>
          <button class="btn" id="ok" type="button">Agregar</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const f = (n) => dlg.querySelector(`[name=${n}]`);
    const ok = () => {
      const descripcion = f("desc").value.trim() || "Producto común";
      const precio = Math.round(Number(f("precio").value) || 0);
      const cantidad = Math.max(1, Math.round(Number(f("cant").value) || 1));
      if (precio <= 0) { dlg.querySelector("#err").textContent = "Escribe el precio."; f("precio").focus(); return; }
      seleccion = car().length;
      car().push({ productoId: "", comun: true, codigo: "", descripcion, departamento: "Sin Departamento", precio, costo: 0, existencia: 1e9, cantidad });
      dlg.close(); pintar(); codigo.focus();
    };
    dlg.querySelector("#ok").addEventListener("click", ok);
    dlg.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } });
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
    (desc0 ? f("precio") : f("desc")).focus();
  }

  function buscarProducto() {
    if (document.querySelector("dialog[open]")) return; // nunca dos ventanas de búsqueda encima
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <form method="dialog" class="card" style="min-width:520px">
        <h3 style="margin-top:0">Buscar producto (F10)</h3>
        <input id="qBusq" placeholder="Escribe parte del nombre o código" style="width:100%" />
        <div style="max-height:320px;overflow:auto;margin-top:8px"><table><thead><tr><th>Código</th><th>Descripción</th><th class="num">Precio</th><th class="num">Existencia</th></tr></thead><tbody id="resBusq"></tbody></table></div>
        <div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn sec" value="cancel">Cerrar</button></div>
      </form>`;
    document.body.appendChild(dlg);
    const q = dlg.querySelector("#qBusq");
    const res = dlg.querySelector("#resBusq");
    const pintarRes = () => {
      const t = q.value.trim().toLowerCase();
      const lista = productos.filter((p) => p.activo !== false && (!t || (p.descripcion || "").toLowerCase().includes(t) || (p.codigo || "").toLowerCase().includes(t))).slice(0, 50);
      res.innerHTML = lista.map((p) => `<tr data-c="${esc(p.codigo || "")}" tabindex="0" style="cursor:pointer" class="${(p.usaInventario !== false && (p.existencia ?? 0) <= 0) ? "sin-stock" : (p.existencia ?? 0) <= (p.minimo ?? 3) ? "stock-bajo" : ""}"><td>${esc(p.codigo || "")}</td><td>${esc(p.descripcion)}</td><td class="num">${formatoCOP(p.precio)}</td><td class="num existencia">${p.existencia ?? 0}</td></tr>`).join("")
        || `<tr><td colspan="4">Sin resultados</td></tr>`;
    };
    q.addEventListener("input", pintarRes);
    const elegir = (tr) => {
      if (!tr || !tr.dataset.c) return;
      dlg.close();
      codigo.value = "";
      agregarPorCodigo(tr.dataset.c);
      codigo.value = "";
      codigo.focus();
    };
    res.addEventListener("click", (e) => elegir(e.target.closest("tr[data-c]")));
    // Teclado: ↓ desde la búsqueda baja a los resultados, ↑ ↓ entre filas, Enter agrega el producto.
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); res.querySelector("tr[data-c]")?.focus(); }
      else if (e.key === "Enter") { e.preventDefault(); const f = res.querySelectorAll("tr[data-c]"); if (f.length === 1 || (f.length && q.value.trim())) elegir(f[0]); }
    });
    res.addEventListener("keydown", (e) => {
      const tr = e.target.closest("tr[data-c]");
      if (!tr) return;
      if (e.key === "Enter") { e.preventDefault(); elegir(tr); }
      else if (e.key === "ArrowDown") { e.preventDefault(); tr.nextElementSibling?.focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); (tr.previousElementSibling || q).focus(); }
      else if (e.key.length === 1 && !e.ctrlKey && !e.altKey) q.focus(); // escribir vuelve a la búsqueda
    });
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
    pintarRes();
    q.focus();
  }

  function verificador() {
    const texto = codigo.value.trim();
    const p = productos.find((x) => x.activo !== false && mismoCodigo(x.codigo, texto)) || productos.find((x) => mismoCodigo(x.codigo, texto));
    const promo = p ? promoVigente(promos, p.id, hoyISO()) : null;
    msg.textContent = p
      ? `${p.descripcion}: ${formatoCOP(p.precio)} · existencia ${p.existencia ?? 0}${promo ? ` · Promoción: ${reglaPromo(promo, formatoCOP)}` : ""}`
      : "Escribe el código en la casilla y pulsa Shift+F9 para ver su precio.";
  }

  // Importe de una línea del carrito, con la promoción vigente del producto si la hay.
  function infoLinea(i) {
    const promo = promoVigente(promos, i.productoId, hoyISO());
    const { importe } = importeConPromo(i.precio, i.cantidad, promo);
    return { importe, promo };
  }

  function agregarPorCodigo(texto) {
    msg.textContent = "";
    if (!texto) return;
    const p = productos.find((x) => x.activo !== false && mismoCodigo(x.codigo, texto));
    if (!p) {
      msg.textContent = `No existe un producto activo con código ${texto}.`;
      codigo.select();
      return;
    }
    const cantidad = Math.max(1, Number(cant.value) || 1);
    const existente = car().find((i) => i.productoId === p.id);
    const total = (existente?.cantidad || 0) + cantidad;
    if (total > (p.existencia || 0)) {
      msg.textContent = `Existencia insuficiente de ${p.descripcion} (hay ${p.existencia || 0}).`;
      return;
    }
    if (existente) {
      existente.cantidad = total;
    } else {
      const mayoreo = ticketActual().mayoreo && p.precioMayoreo > 0;
      car().push({
        productoId: p.id, codigo: p.codigo || "", descripcion: p.descripcion, departamento: p.departamento || "Sin Departamento",
        precio: mayoreo ? p.precioMayoreo : (p.precio || 0), costo: p.costo || 0, existencia: p.existencia || 0, cantidad,
      });
    }
    codigo.value = "";
    cant.value = 1;
    seleccion = car().findIndex((i) => i.productoId === p.id);
    pintar();
    codigo.focus();
  }

  function pintar() {
    guardado = { tickets, activo, numTicket };
    guardarTicketsEnDisco();
    const lista = car();
    // El último escaneado va ARRIBA y los anteriores quedan debajo (se baja con la rueda o ↓ para verlos)
    tbody.innerHTML = lista.map((i, idx) => {
      const { importe, promo } = infoLinea(i);
      return `<tr data-i="${idx}" class="${idx === seleccion ? "seleccionada" : ""}">
      <td>${esc(i.codigo)}</td>
      <td>${esc(i.descripcion)}${promo ? ` <small class="promo-etiqueta">· ${esc(reglaPromo(promo, formatoCOP))}</small>` : ""}</td>
      <td class="num">${formatoCOP(i.precio)}</td>
      <td class="num"><span class="qty">
        <button data-a="menos" data-i="${idx}">−</button>${i.cantidad}<button data-a="mas" data-i="${idx}">+</button>
      </span></td>
      <td class="num">${formatoCOP(importe)}</td>
      <td class="num">${i.existencia}</td>
    </tr>`;
    }).reverse().join("") || `<tr><td colspan="6">Sin artículos. Escanea un producto para empezar.</td></tr>`;
    tbody.querySelector("tr.seleccionada")?.scrollIntoView({ block: "nearest" });
    const total = totalCarrito();
    vista.querySelector("#total").textContent = formatoCOP(total);
    vista.querySelector("#rTotal").textContent = formatoCOP(total);
    vista.querySelector("#nprod").textContent = lista.reduce((s, i) => s + i.cantidad, 0);
    vista.querySelector("#tituloTicket").textContent = `VENTA - ${nombreTicket(ticketActual())}${ticketActual().mayoreo ? " (Mayoreo)" : ""}`;
    const cli = clientes.find((c) => c.id === ticketActual().clienteId);
    vista.querySelector("#btnCliente").textContent = cli ? `Cliente: ${cli.nombre}` : "Asignar cliente";
    pestanas.innerHTML = tickets.map((t, idx) => `<button class="btn sec ${idx === activo ? "activo" : ""}" data-t="${idx}">🧾 ${nombreTicket(t)}${t.pendiente ? " (pendiente)" : ""}</button>`).join("");
    pestanas.querySelectorAll("button[data-t]").forEach((b) => b.addEventListener("click", () => {
      activo = Number(b.dataset.t); seleccion = -1; pintar(); codigo.focus();
    }));
  }

  function totalCarrito() {
    return car().reduce((s, i) => s + infoLinea(i).importe, 0);
  }

  // ---- Vincular celular: crea una caja y muestra el QR ----
  async function vincularCelular() {
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    // Sin await: en modo local la caja queda en la PC y se sube en la noche.
    setDoc(doc(db, "cajas", id), { activa: true, creada: serverTimestamp(), origen: "pc" }).catch(() => {});
    const info = await window.mitienda?.lan?.info?.().catch(() => null);
    const pc = info?.ips?.[0] ? `${info.ips[0]}:${info.puerto}` : "";
    const url = `${WEB_URL}/?caja=${id}${pc ? `&pc=${pc}` : ""}`;
    const png = await QRCode.toDataURL(url, { width: 280, margin: 2 });
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <div class="card" style="text-align:center;min-width:340px">
        <h3 style="margin-top:0">Vincula tu celular</h3>
        <img src="${png}" alt="QR de la caja" style="background:#fff;padding:8px;border-radius:8px" />
        <p style="margin:8px 0 4px">${pc ? `Red local: <b>${pc}</b>` : "<span style='color:var(--alerta)'>La PC no está conectada a ninguna red wifi o cable</span>"}</p>
        <p id="conectados" style="margin:4px 0;color:var(--ok)"></p>
        <p style="font-size:13px;color:var(--suave)">Escanea el QR desde la app mitienda del celular (📷 QR). El celular y la PC deben estar en la misma red wifi; no hace falta internet.</p>
        <p style="font-size:13px;margin:6px 0">¿El celular dice «Sin PC»? Windows puede estar bloqueando la conexión:</p>
        <button class="btn sec" id="firewallQR" type="button">Permitir el celular en el firewall de Windows</button>
        <p id="firewallMsg" style="font-size:13px;margin:6px 0"></p>
        <button class="btn" id="cerrarQR" style="margin-top:8px">Cerrar</button>
      </div>`;
    document.body.appendChild(dlg);
    const vivo = setInterval(async () => {
      const i = await window.mitienda?.lan?.info?.().catch(() => null);
      const n = i?.conectados?.length || 0;
      const el = dlg.querySelector("#conectados");
      if (el) el.textContent = n ? `${n} celular${n > 1 ? "es" : ""} conectado${n > 1 ? "s" : ""}` : "";
    }, 3000);
    dlg.querySelector("#cerrarQR").addEventListener("click", () => dlg.close());
    dlg.querySelector("#firewallQR").addEventListener("click", async () => {
      const m = dlg.querySelector("#firewallMsg");
      m.textContent = "Windows te va a pedir permiso: elige «Sí».";
      const r = await window.mitienda?.lan?.permitirFirewall?.().catch(() => null);
      m.textContent = r?.ok ? "Listo: el celular ya puede conectarse. En el celular, cierra y abre la app." : "No se pudo: " + (r?.error || "esta versión no lo permite");
    });
    dlg.addEventListener("close", () => { clearInterval(vivo); dlg.remove(); });
    dlg.showModal();
  }

  // ---- Cobro con pago mixto: varias líneas (efectivo, transferencia, tarjeta, cheque, vales, crédito) ----
  function cobrar(conTicket = true) {
    msg.textContent = "";
    if (!car().length) {
      msg.textContent = "No hay artículos en la venta.";
      return;
    }
    const total = totalCarrito();
    let imprimir = conTicket;
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <form method="dialog" class="card" style="min-width:600px" id="fCobro">
        <h3 style="margin-top:0">Cobrar ${formatoCOP(total)}</h3>
        <div id="lineas"></div>
        <button type="button" class="btn sec" id="addPago" style="margin-top:6px">+ Agregar otra forma de pago</button>
        <label style="margin-top:10px">Cliente (obligatorio para crédito)
          <select name="cliente">
            <option value="">Sin cliente</option>
            ${clientes.map((c) => `<option value="${c.id}" ${c.id === ticketActual().clienteId ? "selected" : ""}>${esc(c.nombre)}</option>`).join("")}
          </select>
        </label>
        <div class="venta-resumen" style="margin-top:12px">
          <div>Total: <strong>${formatoCOP(total)}</strong></div>
          <div>Pagado: <strong id="pagado">$0</strong></div>
          <div><span id="faltaCambioTxt">Falta</span>: <strong id="faltaCambio">$0</strong></div>
        </div>
        <p class="alerta" id="errCobro"></p>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
          <small style="margin-right:auto;align-self:center;opacity:.7"><b>F1</b> cobrar e imprimir · <b>F2</b> cobrar sin imprimir · <b>F3</b> a crédito · ↑ ↓ ← → moverse · en listas ← → cambian la opción · + otra forma · Esc cancelar</small>
          <button class="btn sec" value="cancel">Cancelar</button>
          <button class="btn sec" id="sinTicket" type="button">F2 · Sin imprimir</button>
          <button class="btn" id="confirmar" type="button">F1 · Cobrar e imprimir</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const f = dlg.querySelector("#fCobro");
    const lineas = f.querySelector("#lineas");

    const filaHTML = (linea) => `
      <div class="linea-pago" style="display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr auto;gap:6px;align-items:end;margin-bottom:6px">
        <label>Forma<select class="m">${formasHTML()}</select></label>
        <label>Monto (COP)<input class="monto" type="number" min="0" step="any" value="${linea.monto}" /></label>
        <label class="solo-transf">Medio<select class="medio">${medios().map((m) => `<option>${m}</option>`).join("")}</select></label>
        <label class="solo-transf">Referencia<input class="ref" value="${esc(linea.referencia || "")}" /></label>
        <label class="solo-efec">Paga con<input class="pagaCon" type="number" min="0" step="1" placeholder="Exacto" /></label>
        <label class="solo-efec">Devolver<input class="devuelve" readonly tabindex="-1" value="$0" style="font-weight:700" /></label>
        <button type="button" class="btn peligro quitar" tabindex="-1" title="Quitar esta forma de pago">×</button>
      </div>`;

    const agregarLinea = (linea) => {
      const div = document.createElement("div");
      div.innerHTML = filaHTML(linea);
      const el = div.firstElementChild;
      el.querySelector(".m").value = linea.metodo;
      if (linea.medio) el.querySelector(".medio").value = linea.medio;
      lineas.appendChild(el);
      const ajustar = () => {
        const m = el.querySelector(".m").value;
        el.querySelectorAll(".solo-transf").forEach((x) => (x.hidden = m !== "transferencia"));
        el.querySelectorAll(".solo-efec").forEach((x) => (x.hidden = m !== "efectivo"));
      };
      el.querySelector(".m").addEventListener("change", () => { ajustar(); recalcular(); });
      el.querySelector(".monto").addEventListener("input", recalcular);
      el.querySelector(".pagaCon").addEventListener("input", recalcular);
      el.querySelector(".quitar").addEventListener("click", () => { el.remove(); recalcular(); });
      ajustar();
    };

    const leer = () => [...lineas.querySelectorAll(".linea-pago")].map((el) => ({
      metodo: el.querySelector(".m").value,
      monto: Math.max(0, Math.round(Number(el.querySelector(".monto").value) || 0)),
      medio: el.querySelector(".m").value === "transferencia" ? el.querySelector(".medio").value : "",
      referencia: el.querySelector(".m").value === "transferencia" ? el.querySelector(".ref").value.trim() : "",
      pagaCon: el.querySelector(".m").value === "efectivo" ? Math.round(Number(el.querySelector(".pagaCon").value) || 0) : 0,
      el,
    }));
    // Efectivo: lo que entrega el cliente (si no escribe nada, paga exacto).
    const recibidoDe = (p) => (p.metodo === "efectivo" ? Math.max(p.monto, p.pagaCon || 0) : p.monto);

    const recalcular = () => {
      const pagos = leer();
      const pagado = pagos.reduce((s, p) => s + p.monto, 0);
      const efectivo = pagos.filter((p) => p.metodo === "efectivo").reduce((s, p) => s + p.monto, 0);
      for (const p of pagos) if (p.metodo === "efectivo") {
        p.el.querySelector(".devuelve").value = formatoCOP(Math.max(0, recibidoDe(p) - p.monto));
      }
      const extra = pagos.reduce((s, p) => s + (recibidoDe(p) - p.monto), 0);
      const diferencia = pagado - total + extra;
      f.querySelector("#pagado").textContent = formatoCOP(pagado);
      f.querySelector("#faltaCambioTxt").textContent = diferencia < 0 ? "Falta" : "Cambio";
      f.querySelector("#faltaCambio").textContent = formatoCOP(Math.abs(diferencia));
      f.querySelector("#faltaCambio").dataset.efectivo = efectivo;
    };

    f.querySelector("#addPago").addEventListener("click", () => {
      const pagado = leer().reduce((s, p) => s + p.monto, 0);
      agregarLinea({ metodo: "efectivo", monto: Math.max(0, total - pagado) });
      recalcular();
    });
    // Todo con teclado: ← → (y ↑ ↓ fuera de las listas) pasan de campo en campo; ↑ ↓ en una lista cambian la opción;
    // Enter cobra; Esc cancela; + agrega otra forma de pago.
    const campos = () => [...f.querySelectorAll("select, input:not([readonly]), button")].filter((x) => !x.closest("[hidden]") && !x.disabled);
    f.addEventListener("keydown", (e) => {
      const t = e.target;
      // F1 cierra la venta e imprime el ticket; F2 la cierra sin imprimir.
      if (e.key === "F1" || e.key === "F2") {
        e.preventDefault();
        e.stopPropagation();
        imprimir = e.key === "F1";
        f.querySelector("#confirmar").click();
        return;
      }
      // F3: todo a crédito (fiado). Deja una sola línea de crédito y lleva a elegir el cliente.
      if (e.key === "F3") {
        e.preventDefault();
        e.stopPropagation();
        if (!formasHTML().includes('value="credito"')) { f.querySelector("#errCobro").textContent = "El crédito está desactivado en Configuración."; return; }
        lineas.innerHTML = "";
        agregarLinea({ metodo: "credito", monto: total });
        recalcular();
        const sel = f.querySelector("[name=cliente]");
        sel.focus();
        if (!sel.value) f.querySelector("#errCobro").textContent = "Elige el cliente con ← → (o escribiendo su nombre) y luego F1 o F2.";
        return;
      }
      if (e.key === "Enter" && t.tagName !== "BUTTON") {
        e.preventDefault();
        f.querySelector("#confirmar").click();
        return;
      }
      if (e.key === "+") { e.preventDefault(); f.querySelector("#addPago").click(); return; }
      // Listas: ← → cambian la opción, ↑ ↓ pasan de campo (igual que en el resto de la app)
      const esLista = t.tagName === "SELECT";
      const sig = (e.key === "ArrowRight" && !esLista) || e.key === "ArrowDown";
      const ant = (e.key === "ArrowLeft" && !esLista) || e.key === "ArrowUp";
      if (!sig && !ant) return;
      const l = campos();
      const i = l.indexOf(t);
      if (i < 0) return;
      e.preventDefault();
      const n = l[(i + (sig ? 1 : -1) + l.length) % l.length];
      n.focus();
      if (n.select && n.tagName === "INPUT") n.select();
    });
    f.querySelector("#sinTicket").addEventListener("click", () => { imprimir = false; f.querySelector("#confirmar").click(); });
    f.querySelector("#confirmar").addEventListener("click", async (ev) => {
      if (ev.isTrusted) imprimir = true; // clic con el mouse en «Cobrar e imprimir»
      const leidos = leer().filter((p) => p.monto > 0);
      const malPaga = leidos.find((p) => p.metodo === "efectivo" && p.pagaCon && p.pagaCon < p.monto);
      if (malPaga) return (f.querySelector("#errCobro").textContent = `Con ${formatoCOP(malPaga.pagaCon)} no alcanza para ${formatoCOP(malPaga.monto)} en efectivo.`);
      const pagos = leidos.map(({ el, pagaCon, ...p }) => ({ ...p, monto: recibidoDe({ ...p, pagaCon }) }));
      const pagado = pagos.reduce((s, p) => s + p.monto, 0);
      const efectivo = pagos.filter((p) => p.metodo === "efectivo").reduce((s, p) => s + p.monto, 0);
      const credito = pagos.filter((p) => p.metodo === "credito").reduce((s, p) => s + p.monto, 0);
      const cliente = f.querySelector("[name=cliente]").value;
      const err = f.querySelector("#errCobro");
      if (!pagos.length) return (err.textContent = "Agrega al menos una forma de pago.");
      if (pagado < total) return (err.textContent = `Faltan ${formatoCOP(total - pagado)} por cobrar.`);
      const cambio = pagado - total;
      if (cambio > efectivo) return (err.textContent = "El cambio solo se puede devolver en efectivo. Ajusta los montos.");
      if (credito > 0 && !cliente) return (err.textContent = "Selecciona el cliente para la parte a crédito.");
      const pago = {
        pagos,
        metodo: pagos.length > 1 ? "mixto" : pagos[0].metodo,
        medio: pagos.find((p) => p.metodo === "transferencia")?.medio || "",
        referencia: pagos.find((p) => p.metodo === "transferencia")?.referencia || "",
        recibido: efectivo,
        cambio,
        credito,
        clienteId: cliente,
      };
      try {
        const venta = await procesarVenta(pago, total);
        ultimaVenta = venta;
        if (imprimir) imprimirVenta(venta);
        if (window.__config?.cajonAuto && pagos.some((p) => p.metodo === "efectivo")) abrirCajon();
        dlg.close();
        tickets.splice(activo, 1);
        // Tras cobrar se queda en un ticket nuevo/vacío, no salta a un pendiente
        irATicketLibre();
        seleccion = -1;
        pintar();
        ultima.textContent = `${venta.ticket ? "Ticket " + venta.ticket : "Venta #" + venta.id.slice(0, 6)} registrado · ${cambio > 0 ? "cambio " + formatoCOP(cambio) : "sin cambio"}`;
        trasVenta();
      } catch (e2) {
        err.textContent = e2.message;
      }
    });
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
    agregarLinea({ metodo: "efectivo", monto: total });
    recalcular();
    // Arranca en «Paga con» para escribir con cuánto paga el cliente y ver de una vez cuánto devolver.
    lineas.querySelector(".pagaCon")?.focus();
  }

  // Transacción: valida existencias, descuenta inventario, guarda la venta, sus movimientos
  // y, si es a crédito, aumenta el saldo del cliente.
  async function procesarVenta(pago, total) {
    const dia = hoyISO();
    const items = car().map((i) => {
      const { importe, promo } = infoLinea(i);
      return { ...i, importe, promocion: promo ? reglaPromo(promo, formatoCOP) : "" };
    });
    // Ganancia real: lo cobrado en la línea (con promoción) menos el costo de lo vendido.
    const ganancia = items.reduce((s, i) => s + (i.importe - (Number(i.costo) || 0) * i.cantidad), 0);
    const cambio = pago.cambio || 0;
    const impuesto = impuestoIncluido(total);
    const cliente = pago.clienteId ? clientes.find((c) => c.id === pago.clienteId) : null;
    let ventaId = "";

    const ventaRef = doc(collection(db, "ventas"));
    ventaId = ventaRef.id;
    // Número de venta (folio) compartido con el celular: se toma ahora, al cobrar. Sin internet sale de la PC.
    const folio = await tomarNumeroTicket().catch(() => null);
    const datosVenta = {
      items: items.map((i) => ({
        productoId: i.productoId, codigo: i.codigo, descripcion: i.descripcion, departamento: i.departamento || "Sin Departamento",
        precio: i.precio, costo: i.costo, cantidad: i.cantidad, importe: i.importe, promocion: i.promocion || "",
      })),
      total, ganancia, cambio, impuesto,
      metodo: pago.metodo, pagos: pago.pagos, medio: pago.medio, referencia: pago.referencia, recibido: pago.recibido,
      clienteId: cliente?.id || "", clienteNombre: cliente?.nombre || "",
      origen: "pc", ticket: folio, cajero: window.__cajero?.nombre || "", dia, fechaTexto: fechaHoraTexto(), creadoMs: Date.now(), creado: serverTimestamp(),
    };
    const movimiento = (it, ex) => ({
      productoId: it.productoId, tipo: "venta", cantidad: it.cantidad, sentido: "−",
      existenciaAnterior: ex, existenciaResultante: ex - it.cantidad,
      precioVenta: it.precio, costoPromedio: it.costo,
      motivo: `Venta #${ventaId.slice(0, 6)}`, dia, fecha: serverTimestamp(), fechaTexto: fechaHoraTexto(),
    });

    // Sin internet: las transacciones de Firestore no funcionan, así que se valida con la copia local
    // y se guarda en lote con incrementos; Firestore lo sube solo cuando vuelve la conexión.
    const sinInternet = async () => {
      for (const it of items) {
        if (!it.productoId) continue;
        const p = productos.find((x) => x.id === it.productoId);
        if (!p) throw new Error(`${it.descripcion} ya no existe.`);
        const pedidas = items.filter((x) => x.productoId === it.productoId).reduce((s, x) => s + x.cantidad, 0);
        if ((p.existencia || 0) < pedidas) throw new Error(`Existencia insuficiente de ${it.descripcion} (hay ${p.existencia || 0}).`);
      }
      const b = writeBatch(db);
      b.set(ventaRef, { ...datosVenta, sinConexion: true });
      if (cliente && pago.credito > 0) b.update(doc(db, "clientes", cliente.id), { saldo: increment(pago.credito) });
      for (const it of items) {
        if (!it.productoId) continue;
        const p = productos.find((x) => x.id === it.productoId);
        b.update(doc(db, "productos", it.productoId), { existencia: increment(-it.cantidad) });
        b.set(doc(collection(db, "movimientos")), movimiento(it, p.existencia || 0));
      }
      // commit() sin internet no termina hasta sincronizar: no se espera, queda en cola local.
      b.commit().catch((e) => toastMsg("No se pudo sincronizar una venta: " + (e?.message || e)));
    };

    const enLinea = () => runTransaction(db, async (tx) => {
      const leidos = [];
      for (const it of items) {
        if (!it.productoId) continue; // producto común / varios: no está en el inventario
        const ref = doc(db, "productos", it.productoId);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error(`${it.descripcion} ya no existe.`);
        const ex = snap.data().existencia || 0;
        if (ex < it.cantidad) throw new Error(`Existencia insuficiente de ${it.descripcion} (hay ${ex}).`);
        leidos.push({ ref, ex, it });
      }
      let clienteRef = null;
      let saldoAnt = 0;
      if (cliente) {
        clienteRef = doc(db, "clientes", cliente.id);
        const snapC = await tx.get(clienteRef);
        saldoAnt = snapC.data()?.saldo || 0;
      }
      tx.set(ventaRef, datosVenta);
      if (clienteRef && pago.credito > 0) tx.update(clienteRef, { saldo: saldoAnt + pago.credito });
      for (const { ref, ex, it } of leidos) {
        tx.update(ref, { existencia: ex - it.cantidad });
        tx.set(doc(collection(db, "movimientos")), movimiento(it, ex));
      }
    });

    if (!navigator.onLine || modoLocal()) {
      await sinInternet();
    } else {
      // Si la red se cae a mitad y la transacción falla por conexión, se guarda igual sin internet.
      try {
        await enLinea();
      } catch (e) {
        // También si se acabó la cuota diaria de lecturas de Firebase: se guarda con la copia local.
        if (["unavailable", "deadline-exceeded", "resource-exhausted"].includes(e?.code) || !navigator.onLine) await sinInternet();
        else throw e;
      }
    }

    const venta = { id: ventaId, ticket: folio, total, cambio, recibido: pago.recibido, metodo: pago.metodo, pagos: pago.pagos, medio: pago.medio, referencia: pago.referencia, dia, items, impuesto, cajero: window.__cajero?.nombre || "", fechaTexto: fechaHoraTexto() };
    // Respaldo local en la PC (Documentos\mitienda-respaldos\AAAA-MM-DD).
    await window.mitienda?.guardarRespaldo?.(`venta-${ventaId}.json`, { ...venta, fechaTexto: fechaHoraTexto() });
    return venta;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
