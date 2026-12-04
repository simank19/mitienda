import { collection, onSnapshot, query, orderBy, limit } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO } from "../util.js";

export function renderInventario(vista) {
  vista.innerHTML = `
    <h2>Inventario</h2>
    <div class="resumen" id="resumen"></div>
    <div class="card"><h3 style="margin-top:0">Alertas de vencimiento</h3><div id="alertas"></div></div>
    <div class="card" style="overflow:auto">
      <h3 style="margin-top:0">Kárdex (últimos movimientos)</h3>
      <table>
        <thead><tr>
          <th>Fecha y hora</th><th>Producto</th><th>Tipo</th>
          <th class="num">Cantidad</th><th class="num">Existencia</th><th>Nota</th>
        </tr></thead>
        <tbody id="kardex"></tbody>
      </table>
    </div>`;

  let productos = [];
  const mapa = new Map();

  const unsubProd = onSnapshot(collection(db, "productos"), (snap) => {
    productos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    productos.forEach((p) => mapa.set(p.id, p.descripcion));
    pintarResumen();
  });

  const unsubMov = onSnapshot(
    query(collection(db, "movimientos"), orderBy("fecha", "desc"), limit(200)),
    (snap) => {
      vista.querySelector("#kardex").innerHTML = snap.docs.map((d) => {
        const m = d.data();
        const fecha = m.fechaTexto || (m.fecha?.toDate ? m.fecha.toDate().toLocaleString("es-CO") : "");
        return `<tr>
          <td>${fecha}</td>
          <td>${esc(mapa.get(m.productoId) || m.productoId)}</td>
          <td>${m.tipo}</td>
          <td class="num">${m.sentido || (m.tipo === "salida" ? "−" : m.tipo === "entrada" ? "+" : "")}${m.cantidad ?? ""}</td>
          <td class="num">${m.existenciaResultante ?? ""}</td>
          <td>${esc(m.motivo || m.nota || "")}</td>
        </tr>`;
      }).join("") || `<tr><td colspan="6">Sin movimientos</td></tr>`;
    });

  function pintarResumen() {
    const hoy = hoyISO();
    const activos = productos.filter((p) => p.activo !== false);
    const costoTotal = activos.reduce((s, p) => s + (p.costo || 0) * (p.existencia || 0), 0);
    const valorVenta = activos.reduce((s, p) => s + (p.precio || 0) * (p.existencia || 0), 0);
    const ganancia = valorVenta - costoTotal;
    const margen = valorVenta > 0 ? (ganancia / valorVenta) * 100 : 0;
    const unidades = activos.reduce((s, p) => s + (p.existencia || 0), 0);
    const bajos = activos.filter((p) => (p.existencia || 0) <= 3).length;
    const vencidos = activos.filter((p) => p.perecedero && p.vencimiento && p.vencimiento < hoy && p.existencia > 0);

    vista.querySelector("#resumen").innerHTML = `
      <div class="card"><div>Costo del inventario</div><div class="valor">${formatoCOP(costoTotal)}</div></div>
      <div class="card"><div>Valor a precio de venta</div><div class="valor">${formatoCOP(valorVenta)}</div></div>
      <div class="card"><div>Ganancia potencial</div><div class="valor">${formatoCOP(ganancia)}</div><div>Margen ${margen.toFixed(1)}%</div></div>
      <div class="card"><div>Productos activos</div><div class="valor">${activos.length}</div><div>${unidades} unidades · ${bajos} bajos (≤3)</div></div>`;

    vista.querySelector("#alertas").innerHTML = vencidos.length
      ? vencidos.map((p) => `<div class="alerta">⚠ ${esc(p.descripcion)} venció el ${p.vencimiento} y aún tiene ${p.existencia} unidad(es)</div>`).join("")
      : "<div>Sin productos vencidos con existencias.</div>";
  }

  // Limpieza al salir del módulo.
  window.__unsubVista?.();
  window.__unsubVista = () => { unsubProd(); unsubMov(); };
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
