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
import { sesionLista } from "./firebase.js";
import { respaldoAntesDeSalir } from "./respaldo.js";

// Teclas de función en el mismo orden del punto de venta de referencia.
const MODULOS = [
  { tecla: "F1", nombre: "Ventas", render: renderVentas },
  { tecla: "F2", nombre: "Clientes", render: renderClientes },
  { tecla: "F3", nombre: "Productos", render: renderProductos },
  { tecla: "F4", nombre: "Inventario", render: renderInventario },
  { tecla: "F5", nombre: "Créditos", render: renderCreditos },
  { tecla: "F6", nombre: "Compras", render: renderCompras },
  { tecla: "F7", nombre: "Configuración", render: renderConfiguracion },
  { tecla: "F8", nombre: "Facturas", render: renderFacturas },
  { tecla: "F9", nombre: "Corte", render: renderCorte },
  { tecla: "F10", nombre: "Reportes", render: renderReportes },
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
  [...menu.children].forEach((b, i) => b.classList.toggle("activo", i === indice));
  vista.innerHTML = "";
  modulo.render(vista);
}

const botonesModulo = [];
MODULOS.forEach((m, i) => {
  const b = document.createElement("button");
  b.innerHTML = `<kbd>${m.tecla}</kbd><span class="ico" aria-hidden="true">${ICONOS[m.nombre] || ""}</span>${m.nombre}`;
  b.onclick = () => activar(i);
  menu.appendChild(b);
  botonesModulo.push(b);
});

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

// F11 cobra e imprime el ticket; F12 cobra sin ticket (y abre el cajón). Desde cualquier pantalla, lleva a Ventas si hace falta.
function cobrarDesdeTecla(conTicket) {
  if (!window.__cobrar && puedeVer(0)) activar(0);
  window.__cobrar?.(conTicket);
}

document.getElementById("btnCerrarApp").onclick = () => {
  if (confirm("¿Cerrar la aplicación? Antes se guardará un respaldo completo de la tienda.")) {
    window.mitienda?.ventana?.salir();
  }
};
[["F11", "Cobrar e imprimir", true], ["F12", "Cobrar sin ticket", false]].forEach(([tecla, nombre, conTicket]) => {
  const b = document.createElement("button");
  b.innerHTML = `<kbd>${tecla}</kbd>${nombre}`;
  b.onclick = () => cobrarDesdeTecla(conTicket);
  menu.appendChild(b);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "F11" || e.key === "F12") {
    e.preventDefault();
    cobrarDesdeTecla(e.key === "F11");
    return;
  }
  // En Ventas, F5 a F10 son de la venta (cambiar, pendiente, entradas, salidas, verificador, buscar).
  if (moduloActual === 0 && /^F(5|6|7|8|9|10)$/.test(e.key)) return;
  const n = Number(e.key.replace("F", ""));
  if (/^F\d+$/.test(e.key) && n >= 1 && n <= MODULOS.length && puedeVer(n - 1)) {
    e.preventDefault();
    activar(n - 1);
  }
});

// ---- Estado de conexión y fecha ----
window.addEventListener("online", () => setEstado(true));
window.addEventListener("offline", () => setEstado(false));
function setEstado(online) {
  estado.textContent = online ? "En línea · sincronizado" : "Sin conexión · se sincronizará";
  estado.classList.toggle("online", online);
}
setEstado(navigator.onLine);

function actualizarFecha() {
  fecha.textContent = new Date().toLocaleString("es-CO", { dateStyle: "full", timeStyle: "short" });
}
actualizarFecha();
setInterval(actualizarFecha, 30000);

// Primero se inicia la sesión del equipo (lo exigen las reglas de Firestore),
// luego la configuración y el inicio de sesión del cajero; al final abre Ventas.
sesionLista
  .then(() => {
    iniciarConfig();
    iniciarSesion();
  })
  .catch((err) => {
    alert("No se pudo conectar con la nube de mitienda: " + err.message
      + "\n\nRevisa la conexión a internet. La primera vez se necesita internet para vincular este equipo.");
  });
