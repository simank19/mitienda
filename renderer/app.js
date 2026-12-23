import { renderVentas } from "./vistas/ventas.js";
import { renderClientes } from "./vistas/clientes.js";
import { renderProductos } from "./vistas/productos.js";
import { renderInventario } from "./vistas/inventario.js";
import { renderCreditos } from "./vistas/creditos.js";
import { renderCompras } from "./vistas/compras.js";
import { renderConfiguracion } from "./vistas/configuracion.js";
import { renderFacturas } from "./vistas/facturas.js";
import { renderCorte } from "./vistas/corte.js";
import { renderReportes } from "./vistas/reportes.js";
import { pedirLogin } from "./login.js";
import { iniciarConfig, respaldoDiarioSiCorresponde } from "./config.js";
import { pedirEfectivoInicial } from "./turno.js";
import { sesionLista, db } from "./firebase.js";
import { iniciarLAN } from "./lan.js";
import { alCambiarNube, cfgNube, guardarCfgNube, iniciarNube, subirAhora } from "./nube.js";
import { iniciarResumen } from "./resumen.js";
import { collection, onSnapshot } from "./firestore.js";
import { respaldoAntesDeSalir } from "./respaldo.js";

// Teclas como en el punto de venta de referencia: F1 a F4 para las pantallas principales;
// F5 a F12 quedan para la venta (ver ventas.js). Lo demás se abre desde el menú.
const MODULOS = [
  { tecla: "F1", nombre: "Ventas", render: renderVentas },
  { tecla: "F2", nombre: "Clientes", render: renderClientes },
  { tecla: "F3", nombre: "Productos", render: renderProductos },
  { tecla: "F4", nombre: "Inventario", render: renderInventario },
  { tecla: null, nombre: "Créditos", render: renderCreditos },
  { tecla: null, nombre: "Compras", render: renderCompras },
  { tecla: null, nombre: "Configuración", render: renderConfiguracion },
  { tecla: null, nombre: "Facturas", render: renderFacturas },
  { tecla: null, nombre: "Corte", render: renderCorte },
  { tecla: null, nombre: "Reportes", render: renderReportes },
];
const INDICE_CORTE = 8; // F9

// Icono de cada pestaña del menú.
const ICONOS = {
  Ventas: "🧾", Clientes: "👥", Productos: "🏷️", Inventario: "📦", "Créditos": "💳",
  Compras: "🛒", "Configuración": "⚙️", Facturas: "📄", Corte: "🧮", Reportes: "📊",
};

const TEMAS = [["oscuro", "Oscuro"], ["claro", "Claro"], ["azul", "Azul"], ["verde", "Verde"]];

const menu = document.getElementById("menu");
const vista = document.getElementById("vista");
const estado = document.getElementById("estado");
const fecha = document.getElementById("status-fecha");
const selTema = document.getElementById("tema");
const sesion = document.getElementById("sesion");

// ---- Temas: el botón Fondo alterna entre blanco (claro) y negro (oscuro) ----
function aplicarTema(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("tema", t);
  selTema.value = t;
}
selTema.innerHTML = TEMAS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
aplicarTema(localStorage.getItem("tema") || "oscuro");
selTema.addEventListener("change", () => aplicarTema(selTema.value));
document.getElementById("btnFondo").onclick = () =>
  aplicarTema(document.documentElement.dataset.theme === "claro" ? "oscuro" : "claro");

// ---- Ventana y turno ----
// Antes de cerrar la ventana se guarda el respaldo completo con barra de progreso.
window.mitienda?.alSalir?.(() => respaldoAntesDeSalir());
document.getElementById("btnMin").onclick = () => window.mitienda?.ventana?.minimizar();
document.getElementById("btnCerrarTurno").onclick = () => {
  if (confirm("¿Cerrar turno? Se guardará el corte y volverá el inicio de sesión.")) cerrarTurno(false);
};
document.getElementById("btnSalir").onclick = () => {
  if (confirm("¿Cerrar turno y salir de mitienda?")) cerrarTurno(true);
};

async function cerrarTurno(salir) {
  try {
    activar(INDICE_CORTE); // el cierre usa los datos del día que muestra el Corte
    for (let i = 0; i < 40 && !window.__corteListo; i++) await new Promise((r) => setTimeout(r, 100));
    await window.__cerrarTurno?.();
  } catch (err) {
    alert("No se pudo cerrar el turno: " + err.message);
    return;
  }
  if (salir) {
    window.mitienda?.ventana?.salir();
    return;
  }
  window.__cajero = null;
  await iniciarSesion();
}

async function iniciarSesion() {
  const c = await pedirLogin();
  sesion.textContent = `Cajero: ${c.nombre}`;
  await pedirEfectivoInicial(c);
  await respaldoDiarioSiCorresponde().catch((err) => console.warn("Respaldo diario:", err));
  const primero = MODULOS.findIndex((_, i) => puedeVer(i));
  activar(primero >= 0 ? primero : 0);
  aplicarPermisos();
}

// ---- Módulos ----
let moduloActual = 0;
function activar(indice) {
  moduloActual = indice;
  window.__cobrar = null; // solo Ventas cobra (F11 con ticket, F12 sin ticket)
  window.__unsubVista?.();
  window.__unsubVista = null;
  const modulo = MODULOS[indice];
  botonesModulo.forEach((b, i) => b.classList.toggle("activo", i === indice));
  ultimoFoco = null; // pantalla nueva: no se "devuelve" el foco a un elemento de la anterior
  vista.innerHTML = "";
  modulo.render(vista);
  // Con teclado: al abrir una pantalla, el cursor queda en su casilla de búsqueda o código (si tiene),
  // si no en el primer elemento. Sin saltar al final de la página.
  setTimeout(() => {
    if (document.querySelector("dialog[open]") || vista.contains(document.activeElement)) return;
    const l = enfocables(vista);
    const prim = vista.querySelector("[autofocus]")
      || l.find((el) => el.tagName === "INPUT" && /buscar|código|codigo|escanea/i.test(el.placeholder || "")) || l[0];
    prim?.focus({ preventScroll: true });
  }, 60);
}

// Barra principal como en Eleventa; el resto de pantallas va en el menú "Más".
const PRINCIPALES = ["Ventas", "Clientes", "Productos", "Inventario", "Configuración", "Corte"];
const masMenu = document.getElementById("masMenu");
const botonesModulo = [];
MODULOS.forEach((m, i) => {
  const b = document.createElement("button");
  b.innerHTML = `${m.tecla ? `<kbd>${m.tecla}</kbd>` : ""}<span class="ico" aria-hidden="true">${ICONOS[m.nombre] || ""}</span>${m.nombre}`;
  b.onclick = () => { activar(i); cerrarDesplegables(); };
  (PRINCIPALES.includes(m.nombre) ? menu : masMenu).appendChild(b);
  botonesModulo.push(b);
});

// Menús desplegables (Más y Turno): se abren y cierran con un clic.
function cerrarDesplegables() {
  document.querySelectorAll(".dropdown").forEach((d) => (d.hidden = true));
}
function alternarDesplegable(panel) {
  const abrir = panel.hidden;
  cerrarDesplegables();
  panel.hidden = !abrir;
}
document.getElementById("btnMas").onclick = (e) => { e.stopPropagation(); alternarDesplegable(masMenu); };
document.getElementById("btnTurno").onclick = (e) => { e.stopPropagation(); alternarDesplegable(document.getElementById("turnoMenu")); };
document.addEventListener("click", cerrarDesplegables);

// Un módulo se ve si no está oculto en Configuración (Opciones habilitadas) y el cajero tiene permiso.
// Configuración no se puede ocultar, para poder volver a activar los demás.
function puedeVer(i) {
  const nombre = MODULOS[i].nombre;
  const ocultos = window.__config?.modulosOcultos || [];
  if (nombre !== "Configuración" && ocultos.includes(nombre)) return false;
  const cajero = window.__cajero;
  if (!cajero || cajero.rol === "admin" || !cajero.permisos) return true;
  return cajero.permisos.includes(nombre);
}

function aplicarPermisos() {
  botonesModulo.forEach((b, i) => (b.hidden = !puedeVer(i)));
  if (!puedeVer(moduloActual)) {
    const primero = MODULOS.findIndex((_, i) => puedeVer(i));
    if (primero >= 0) activar(primero);
  }
}
window.addEventListener("config-cambio", aplicarPermisos);

// F12 cobra e imprime el ticket. Desde cualquier pantalla, lleva a Ventas si hace falta.
function cobrarDesdeTecla(conTicket) {
  if (!window.__cobrar && puedeVer(0)) activar(0);
  window.__cobrar?.(conTicket);
}

document.getElementById("btnCerrarApp").onclick = () => {
  if (confirm("¿Cerrar la aplicación? Antes se guardará un respaldo completo de la tienda.")) {
    window.mitienda?.ventana?.salir();
  }
};
// Mientras se muestra el inicio de sesión, las teclas F no abren pantallas detrás.
document.addEventListener("keydown", (e) => {
  const login = document.getElementById("login");
  if (login && !login.hidden && /^F\d+$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "F12" && !document.querySelector("dialog[open]")) {
    e.preventDefault();
    cobrarDesdeTecla(true);
    return;
  }
  // Con una ventana abierta (p. ej. el cobro), las teclas F las maneja esa ventana.
  if (document.querySelector("dialog[open]")) return;
  // En Ventas, F5 a F11 son de la venta (cambiar, pendiente, entradas, salidas, precio, buscar, mayoreo).
  if (moduloActual === 0 && /^F(5|6|7|8|9|10|11)$/.test(e.key)) return;
  // F1 a F4 abren las pantallas principales.
  const n = Number(e.key.replace("F", ""));
  if (/^F\d+$/.test(e.key) && n >= 1 && n <= 4 && puedeVer(n - 1)) {
    e.preventDefault();
    activar(n - 1);
  }
});

// ---- Estado de conexión y fecha ----
// La barra de abajo dice si la PC está en modo local (sube de noche), subiendo o al día.
alCambiarNube((e) => {
  estado.textContent = e.texto;
  estado.classList.toggle("online", e.clase === "online");
  estado.title = "Clic: subir a la nube ahora · Alt+N: cambiar la hora de subida";
});
estado.style.cursor = "pointer";
estado.tabIndex = 0;
estado.onclick = () => subirAhora();
estado.onkeydown = (e) => { if (e.key === "Enter") subirAhora(); };
document.addEventListener("keydown", (e) => { if (e.altKey && e.key.toLowerCase() === "n") { e.preventDefault(); dialogoNube(); } });
function dialogoNube() {
  const c = cfgNube();
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `<form method="dialog" class="card" style="min-width:380px">
    <h3 style="margin-top:0">Subida a la nube</h3>
    <p style="color:var(--suave);margin-top:0">Durante el día todo queda en esta PC (no gasta la cuota de Firebase y el cobro no espera a internet). Se sube todo al cerrar la jornada y al cerrar la app.</p>
    <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="nAct" ${c.activo ? "checked" : ""}/> Trabajar en modo local</label>
    <label>¿Cuándo subir?<select id="nCuando">
      <option value="cierre" ${c.cuando === "cierre" ? "selected" : ""}>Al hacer el corte del día (cerrar jornada)</option>
      <option value="hora" ${c.cuando === "hora" ? "selected" : ""}>A una hora fija</option></select></label>
    <label>Hora de subida (si es a hora fija)<input type="time" id="nHora" value="${c.hora}" /></label>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
      <button class="btn sec" type="button" id="nYa">Subir ahora</button>
      <button class="btn sec" value="cancel">Cancelar</button>
      <button class="btn" id="nOk" type="button">Guardar</button>
    </div></form>`;
  document.body.appendChild(dlg);
  dlg.querySelector("#nOk").onclick = () => { guardarCfgNube({ activo: dlg.querySelector("#nAct").checked, cuando: dlg.querySelector("#nCuando").value, hora: dlg.querySelector("#nHora").value || "22:00" }); dlg.close(); };
  dlg.querySelector("#nYa").onclick = () => { dlg.close(); subirAhora(); };
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

function actualizarFecha() {
  fecha.textContent = new Date().toLocaleString("es-CO", { dateStyle: "full", timeStyle: "short" });
}
actualizarFecha();
setInterval(actualizarFecha, 30000);

// Primero se inicia la sesión del equipo (lo exigen las reglas de Firestore),
// luego la configuración y el inicio de sesión del cajero; al final abre Ventas.
sesionLista
  .then(() => {
    // Ahorro de lecturas: estas colecciones quedan escuchando todo el tiempo. Las pantallas que las abren
    // comparten esta misma escucha y Firestore no vuelve a cobrar todos los productos cada vez que se cambia de pestaña.
    for (const c of ["productos", "clientes", "promociones"]) onSnapshot(collection(db, c), () => {}, () => {});
    iniciarNube();
    iniciarLAN();
    iniciarResumen();
    iniciarConfig();
    iniciarSesion();
  })
  .catch((err) => {
    alert("No se pudo conectar con la nube de mitienda: " + err.message
      + "\n\nRevisa la conexión a internet. La primera vez se necesita internet para vincular este equipo.");
  });

// ---- Toda la plataforma con teclado ----
// Flechas: ← → pasan entre botones del mismo grupo (pestañas, barra de teclas); ↑ ↓ al anterior/siguiente
// elemento de la pantalla. En campos de texto y listas las flechas siguen funcionando normal.
// Esc cierra menús abiertos. Alt+M abre «Más», Alt+T abre «Turno».
const ENFOCABLES = "button:not([disabled]), a[href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea, [tabindex]:not([tabindex='-1'])";
const visible = (el) => !el.closest("[hidden]") && el.offsetParent !== null;
function enfocables(dentro) { return [...dentro.querySelectorAll(ENFOCABLES)].filter(visible); }
function moverFoco(lista, actual, paso) {
  const i = lista.indexOf(actual);
  if (i < 0 || lista.length < 2) return false;
  const n = lista[(i + paso + lista.length) % lista.length];
  n.focus();
  n.scrollIntoView?.({ block: "nearest" });
  return true;
}
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey) return;
  const t = document.activeElement;
  if (e.key === "Escape") {
    const abierto = [...document.querySelectorAll(".dropdown")].find((d) => !d.hidden);
    if (abierto) { e.preventDefault(); cerrarDesplegables(); abierto.previousElementSibling?.focus?.(); }
    return;
  }
  if (e.altKey && /^[mt]$/i.test(e.key)) {
    const id = e.key.toLowerCase() === "m" ? "masMenu" : "turnoMenu";
    const dd = document.getElementById(id);
    if (dd) { e.preventDefault(); dd.previousElementSibling?.click?.(); setTimeout(() => enfocables(dd)[0]?.focus(), 0); }
    return;
  }
  if (!/^(Arrow(Left|Right|Up|Down)|PageUp|PageDown)$/.test(e.key)) return;
  if (!t || t === document.body) {
    // Nada seleccionado: la flecha pone el foco en el primer elemento de la pantalla.
    const primero = enfocables(document.querySelector("dialog[open]") || document.getElementById("vista") || document.body)[0];
    if (primero) { e.preventDefault(); primero.focus(); }
    return;
  }
  if (t.dataset?.flechas === "propias") return; // la pantalla maneja sus flechas (p. ej. el código en Ventas)
  const tag = t.tagName;
  const vertical = /Up|Down/.test(e.key);
  // Notas (varias líneas): ↓ sale solo desde la última línea y ↑ solo desde la primera.
  if (tag === "TEXTAREA") {
    if (!vertical || e.key.startsWith("Page")) return;
    const v = t.value, pos = t.selectionStart;
    if (e.key === "ArrowDown" ? v.indexOf("\n", pos) !== -1 : v.lastIndexOf("\n", pos - 1) !== -1) return;
  }
  // Listas desplegables: ← → cambian la opción; ↑ ↓ pasan al campo de arriba/abajo (antes se quedaban atrapadas).
  if (tag === "SELECT" && !vertical) return;
  // En campos de texto ← → mueven el cursor dentro del texto; ↑ ↓ pasan al campo de arriba/abajo.
  if (tag === "INPUT" && !["checkbox", "radio", "button", "submit"].includes(t.type) && !vertical) return;
  const raiz = t.closest("dialog[open]") || document.body;
  const paso = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "PageDown" ? 10 : e.key === "PageUp" ? -10 : -1;
  // Tablas: ↑ ↓ van a la misma columna de la fila de arriba/abajo; ← → recorren los botones de la fila.
  const celda = t.closest("td");
  const fila = celda?.closest("tr");
  if (fila && fila.closest("tbody")) {
    const filas = [...fila.parentElement.children].filter((r) => enfocables(r).length);
    const i = filas.indexOf(fila);
    if (vertical) {
      const col = enfocables(fila).indexOf(t);
      const otra = filas[Math.max(0, Math.min(filas.length - 1, i + paso))];
      if (otra && otra !== fila) {
        const dest = enfocables(otra)[Math.min(col, enfocables(otra).length - 1)];
        e.preventDefault(); ir(dest);
        return;
      }
    } else if (moverFoco(enfocables(fila), t, paso)) { e.preventDefault(); return; }
  }
  if (e.key.startsWith("Page")) {
    const l = enfocables(raiz); const i = l.indexOf(t);
    if (i >= 0) { e.preventDefault(); ir(l[Math.max(0, Math.min(l.length - 1, i + paso))]); }
    return;
  }
  // Campos de un formulario: ↑ ↓ van al campo anterior/siguiente (como Tab), aunque estén en la misma fila.
  if (vertical && t.matches("input, select, textarea")) {
    const l = enfocables(raiz); const i = l.indexOf(t);
    const dest = l[i + paso];
    if (i >= 0 && dest) { e.preventDefault(); ir(dest); }
    return;
  }
  // Lo demás se mueve por la pantalla según lo que se ve: ↓ va a lo que está debajo (aunque esté en otro
  // grupo, p. ej. de las pestañas a la lista), → a lo que está a la derecha en la misma fila.
  // Primero dentro de la pantalla; la barra de arriba y la de abajo solo si no hay nada más.
  const zona = raiz === document.body && vista.contains(t) ? vista : raiz;
  let dest = vecino(t, e.key, enfocables(zona));
  if (!dest && zona !== raiz) {
    // Nada más abajo/arriba en la pantalla: se desplaza la página para leer (reportes, cortes), sin saltar a la barra.
    if (vertical) {
      let c = t.parentElement;
      while (c && c !== document.body && !(c.scrollHeight > c.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(c).overflowY))) c = c.parentElement;
      const sc = c && c !== document.body ? c : document.scrollingElement;
      const alFinal = paso > 0 ? sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2 : sc.scrollTop <= 0;
      if (!alFinal) { e.preventDefault(); sc.scrollBy({ top: paso * 160, behavior: "smooth" }); return; }
      // Ya arriba del todo: ↑ sube a la barra de pantallas (F1…); abajo del todo: ↓ baja a la barra de estado.
    }
    dest = vecino(t, e.key, enfocables(raiz));
  }
  if (dest) { e.preventDefault(); ir(dest); return; }
  if (!vertical) {
    let g = t.parentElement;
    while (g && g !== raiz && enfocables(g).length < 2) g = g.parentElement;
    if (g && moverFoco(enfocables(g), t, paso)) e.preventDefault();
  }
});

function ir(dest) {
  if (!dest) return;
  dest.focus();
  dest.scrollIntoView?.({ block: "nearest" });
  if (dest.select && dest.tagName === "INPUT" && !["checkbox", "radio"].includes(dest.type)) dest.select();
}

// El elemento más cercano en la dirección de la flecha.
function vecino(t, tecla, lista) {
  const r = t.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let mejor = null, puntaje = Infinity;
  for (const el of lista) {
    if (el === t) continue;
    const q = el.getBoundingClientRect();
    if (!q.width && !q.height) continue;
    const qx = q.left + q.width / 2, qy = q.top + q.height / 2;
    let d, lado;
    // «lado»: cuánto se aleja hacia los lados (0 si se cruzan); así una casilla ancha debajo cuenta como «debajo».
    const ladoX = Math.max(0, q.left - r.right, r.left - q.right) + Math.abs(qx - cx) * 0.05;
    if (tecla === "ArrowDown") { if (q.top < r.bottom - 4) continue; d = q.top - r.bottom; lado = ladoX; }
    else if (tecla === "ArrowUp") { if (q.bottom > r.top + 4) continue; d = r.top - q.bottom; lado = ladoX; }
    else if (tecla === "ArrowRight") { if (q.left < r.right - 4 || q.bottom < r.top || q.top > r.bottom) continue; d = q.left - r.right; lado = Math.abs(qy - cy); }
    else { if (q.right > r.left + 4 || q.bottom < r.top || q.top > r.bottom) continue; d = r.left - q.right; lado = Math.abs(qy - cy); }
    const p = d + lado * 0.6;
    if (p < puntaje) { puntaje = p; mejor = el; }
  }
  return mejor;
}

// Enter dentro de una ventana: guarda con su botón principal. Antes Enter "enviaba" el formulario con el
// primer botón, que casi siempre es Cancelar, y la ventana se cerraba sin guardar.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.defaultPrevented || e.shiftKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  const dlg = t.closest?.("dialog[open]");
  if (!dlg || t.tagName === "TEXTAREA" || t.tagName === "BUTTON" || t.tagName === "A") return;
  if (t.tagName === "INPUT" && ["checkbox", "radio"].includes(t.type)) return;
  const principal = [...dlg.querySelectorAll("button.btn:not(.sec):not(.peligro):not([value=cancel])")].filter(visible).pop();
  if (!principal) return;
  e.preventDefault();
  principal.click();
});

// Electron (Chromium 130): al cerrar una ventana <dialog>, la casilla que recibe el foco queda «enfocada»
// pero NO recibe lo que se escribe (el lector de códigos escribía en ninguna parte hasta hacer clic).
// Se arregla quitándole y devolviéndole el foco justo después de cerrar cualquier ventana.
document.addEventListener("close", (e) => {
  if (!(e.target instanceof HTMLDialogElement)) return;
  setTimeout(() => {
    const a = document.activeElement;
    if (!a || a === document.body || !a.matches("input, textarea") || a.closest("dialog[open]")) return;
    a.blur(); a.focus({ preventScroll: true });
  }, 0);
}, true);

// Al abrir una ventana, el cursor va a su primer campo (no al botón Cerrar).
const showModalOriginal = HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.showModal = function (...a) {
  showModalOriginal.apply(this, a);
  setTimeout(() => {
    const act = document.activeElement;
    if (this.contains(act) && act.matches("input, select, textarea")) return;
    const l = enfocables(this);
    const campo = l.find((el) => el.matches("input:not([type=checkbox]):not([type=radio]), select, textarea"));
    (campo || l.find((el) => !/cerrar|cancelar/i.test(el.textContent || "")) || l[0])?.focus();
  }, 80);
};

// alert() y confirm(): al cerrarlos, Windows deja la app sin teclado hasta hacer clic. Se le devuelve el foco.
for (const k of ["alert", "confirm"]) {
  const original = window[k].bind(window);
  window[k] = (...a) => {
    const antes = document.activeElement;
    const r = original(...a);
    window.mitienda?.ventana?.reenfocar?.();
    setTimeout(() => { if (antes?.isConnected) antes.focus(); }, 60);
    return r;
  };
}

// Cuando una pantalla se vuelve a dibujar (por ejemplo al cambiar existencias), el elemento con el foco
// desaparece y el teclado quedaba «perdido». Se devuelve el foco al equivalente nuevo (mismo id, mismos datos o misma posición).
let ultimoFoco = null;
document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (!(el instanceof HTMLElement) || el === document.body) return;
  const datos = [...el.attributes].filter((a) => a.name.startsWith("data-") || a.name === "name").map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join("");
  const raiz = el.closest("dialog[open]") || vista;
  ultimoFoco = { el, id: el.id, sel: el.tagName.toLowerCase() + datos, idx: raiz.contains(el) ? enfocables(raiz).indexOf(el) : -1, raiz };
});
new MutationObserver(() => {
  const f = ultimoFoco;
  if (!f || f.el.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
  const raiz = f.raiz.isConnected ? f.raiz : vista;
  const nuevo = (f.id && document.getElementById(f.id)) || (f.sel.includes("[") && raiz.querySelector(f.sel))
    || (f.idx >= 0 && enfocables(raiz)[Math.min(f.idx, enfocables(raiz).length - 1)]);
  if (nuevo && nuevo.isConnected) { nuevo.focus({ preventScroll: true }); ultimoFoco = { ...f, el: nuevo }; }
}).observe(document.body, { childList: true, subtree: true });

// Aviso de actualización de la PC: descargando (con %) y lista para instalar.
(() => {
  const act = window.mitienda?.actualizacion;
  if (!act) return;
  let version = "";
  const esc = (t) => String(t ?? "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
  // Botón «Buscar actualizaciones» (menú Turno)
  document.getElementById("btnBuscarAct")?.addEventListener("click", () => {
    cerrarDesplegables();
    Promise.resolve(act.buscar?.()).catch(() => pintarAviso({ fase: "error", mensaje: "Solo funciona en la app instalada." }));
  });
  let quitar = null;
  act.alEstado((e) => pintarAviso(e));
  function pintarAviso(e) {
    if (e.version) version = e.version;
    let d = document.getElementById("avisoActPC");
    if (!d) {
      d = document.createElement("div");
      d.id = "avisoActPC";
      d.style.cssText = "position:fixed;right:14px;bottom:40px;z-index:60;background:#1d4ed8;color:#fff;border-radius:10px;padding:10px 12px;display:flex;gap:10px;align-items:center;font-size:14px;box-shadow:0 4px 16px rgba(0,0,0,.35)";
      document.body.appendChild(d);
    }
    if (e.fase === "descargando") {
      d.innerHTML = `<span>Descargando actualización ${esc(version)}… ${e.porcentaje || 0}%</span>`;
    } else if (e.fase === "lista") {
      d.innerHTML = `<span>Actualización ${esc(version)} lista.</span>
        <button class="btn" id="actYa" style="background:#fff;color:#1d4ed8">Reiniciar y actualizar</button>
        <button class="btn sec" id="actLuego" title="Se instala sola al cerrar mitienda">Al cerrar</button>`;
      d.querySelector("#actYa").onclick = () => act.instalar();
      d.querySelector("#actLuego").onclick = () => d.remove();
    } else if (e.fase === "buscando") {
      d.innerHTML = `<span>Buscando actualizaciones… (versión actual ${esc(e.actual || "")})</span>`;
    } else if (e.fase === "aldia" || e.fase === "error") {
      d.innerHTML = e.fase === "aldia" ? `<span>✓ mitienda está al día (versión ${esc(e.actual || "")})</span>` : `<span>${esc(e.mensaje || "No se pudo revisar")}</span>`;
      clearTimeout(quitar); quitar = setTimeout(() => d.remove(), 5000);
      return;
    }
    clearTimeout(quitar);
  }
})();
