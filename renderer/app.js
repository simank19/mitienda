import { db } from "./firebase.js";
import { renderInventario } from "./vistas/inventario.js";
import { renderProductos } from "./vistas/productos.js";
import { renderVentas } from "./vistas/ventas.js";
import { renderPendiente } from "./vistas/pendiente.js";

// Mismo orden y teclas que el menú de Eleventa.
const MODULOS = [
  { tecla: "F1", nombre: "Ventas", render: renderVentas },
  { tecla: "F2", nombre: "Créditos", render: renderPendiente("Créditos") },
  { tecla: "F3", nombre: "Productos", render: renderProductos },
  { tecla: "F4", nombre: "Inventario", render: renderInventario },
  { tecla: "F5", nombre: "Clientes", render: renderPendiente("Clientes") },
  { tecla: "F6", nombre: "Compras", render: renderPendiente("Compras") },
  { tecla: "F7", nombre: "Configuración", render: renderPendiente("Configuración") },
  { tecla: "F8", nombre: "Facturas", render: renderPendiente("Facturas") },
  { tecla: "F9", nombre: "Corte", render: renderPendiente("Corte") },
  { tecla: "F10", nombre: "Reportes", render: renderPendiente("Reportes") },
];

const menu = document.getElementById("menu");
const vista = document.getElementById("vista");
const estado = document.getElementById("estado");
const fecha = document.getElementById("status-fecha");

function activar(indice) {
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

// Teclas de función como en el punto de venta.
document.addEventListener("keydown", (e) => {
  const n = Number(e.key.replace("F", ""));
  if (/^F\d+$/.test(e.key) && n >= 1 && n <= MODULOS.length) {
    e.preventDefault();
    activar(n - 1);
  }
});

// Estado de conexión usando la caché de Firestore.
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

activar(2); // Abre Productos al inicio

export { db };
