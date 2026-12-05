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

const TEMAS = [["oscuro", "Oscuro"], ["claro", "Claro"], ["azul", "Azul"], ["verde", "Verde"]];

const menu = document.getElementById("menu");
const vista = document.getElementById("vista");
const estado = document.getElementById("estado");
const fecha = document.getElementById("status-fecha");
const selTema = document.getElementById("tema");

// ---- Temas ----
const temaGuardado = localStorage.getItem("tema") || "oscuro";
document.documentElement.dataset.theme = temaGuardado;
selTema.innerHTML = TEMAS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
selTema.value = temaGuardado;
selTema.addEventListener("change", () => {
  document.documentElement.dataset.theme = selTema.value;
  localStorage.setItem("tema", selTema.value);
});

// ---- Módulos ----
function activar(indice) {
  window.__f12 = null; // solo Ventas usa F12
  window.__unsubVista?.();
  window.__unsubVista = null;
  const modulo = MODULOS[indice];
  [...menu.children].forEach((b, i) => b.classList.toggle("activo", i === indice));
  vista.innerHTML = "";
  modulo.render(vista);
}

MODULOS.forEach((m, i) => {
  const b = document.createElement("button");
  b.innerHTML = `<kbd>${m.tecla}</kbd>${m.nombre}`;
  b.onclick = () => activar(i);
  menu.appendChild(b);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "F12") {
    e.preventDefault();
    window.__f12?.();
    return;
  }
  const n = Number(e.key.replace("F", ""));
  if (/^F\d+$/.test(e.key) && n >= 1 && n <= MODULOS.length) {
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

activar(0); // Abre Ventas al iniciar
