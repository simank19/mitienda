import { collection, getDocs, query, where } from "firebase/firestore";
import Chart from "chart.js/auto";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, rangoPeriodo } from "../util.js";

const PERIODOS = [
  ["dia", "Día"], ["semana", "Semana"], ["mes", "Mes"],
  ["trimestre", "Trimestre"], ["semestre", "Semestre"], ["anio", "Año"],
];

export function renderReportes(vista) {
  vista.innerHTML = `
    <h2>Reportes</h2>
    <div class="card" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
      <label>Período
        <select id="periodo">${PERIODOS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>
      </label>
      <label>Fecha de referencia<input type="date" id="fecha" value="${hoyISO()}" /></label>
      <button class="btn" id="ver">Generar</button>
      <span id="etiqueta" style="color:var(--suave)"></span>
    </div>
    <div class="resumen" id="resumen"></div>
    <div class="ventas" style="grid-template-columns:1fr 1fr">
      <div class="card"><h3 style="margin-top:0">Ventas por día</h3><canvas id="cVentas" height="200"></canvas></div>
      <div class="card"><h3 style="margin-top:0">Forma de pago</h3><canvas id="cMetodos" height="200"></canvas></div>
    </div>
    <div class="card" style="overflow:auto"><h3 style="margin-top:0">Productos más vendidos</h3>
      <table><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Total</th><th class="num">Ganancia</th></tr></thead>
      <tbody id="top"></tbody></table></div>`;

  const periodo = vista.querySelector("#periodo");
  const fecha = vista.querySelector("#fecha");
  const resumen = vista.querySelector("#resumen");
  const etiqueta = vista.querySelector("#etiqueta");
  const top = vista.querySelector("#top");
  let charts = [];

  vista.querySelector("#ver").addEventListener("click", generar);
  window.__unsubVista?.();
  window.__unsubVista = () => charts.forEach((c) => c.destroy());

  async function generar() {
    const { desde, hasta, etiqueta: et } = rangoPeriodo(periodo.value, fecha.value);
    etiqueta.textContent = `${et} (${desde} a ${hasta})`;
    const snap = await getDocs(query(collection(db, "ventas"), where("dia", ">=", desde), where("dia", "<=", hasta)));
    const ventas = snap.docs.map((d) => d.data());

    const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
    const ganancia = ventas.reduce((s, v) => s + (v.ganancia || 0), 0);
    const ticket = ventas.length ? total / ventas.length : 0;
    resumen.innerHTML = `
      <div class="card metrica"><div>Ventas</div><div class="valor">${formatoCOP(total)}</div></div>
      <div class="card metrica"><div>Ganancia</div><div class="valor">${formatoCOP(ganancia)}</div>
        <div style="color:var(--suave)">${total ? ((ganancia / total) * 100).toFixed(1) : "0.0"}% margen</div></div>
      <div class="card metrica"><div>Facturas</div><div class="valor">${ventas.length}</div></div>
      <div class="card metrica"><div>Ticket promedio</div><div class="valor">${formatoCOP(ticket)}</div></div>`;

    // Serie por día
    const porDia = {};
    ventas.forEach((v) => (porDia[v.dia] = (porDia[v.dia] || 0) + (v.total || 0)));
    const dias = Object.keys(porDia).sort();

    // Por forma de pago
    const porMetodo = {};
    ventas.forEach((v) => {
      const k = v.metodo === "transferencia" && v.medio ? `Transf. ${v.medio}` : v.metodo;
      porMetodo[k] = (porMetodo[k] || 0) + (v.total || 0);
    });

    // Productos más vendidos
    const prod = {};
    ventas.forEach((v) => (v.items || []).forEach((i) => {
      const p = (prod[i.descripcion] = prod[i.descripcion] || { c: 0, t: 0, g: 0 });
      p.c += i.cantidad || 0;
      p.t += i.importe || 0;
      p.g += ((i.precio || 0) - (i.costo || 0)) * (i.cantidad || 0);
    }));
    top.innerHTML = Object.entries(prod).sort((a, b) => b[1].t - a[1].t).slice(0, 15).map(([n, p]) =>
      `<tr><td>${esc(n)}</td><td class="num">${p.c}</td><td class="num">${formatoCOP(p.t)}</td><td class="num">${formatoCOP(p.g)}</td></tr>`).join("")
      || `<tr><td colspan="4">Sin ventas en el período</td></tr>`;

    charts.forEach((c) => c.destroy());
    charts = [
      new Chart(vista.querySelector("#cVentas"), {
        type: "bar",
        data: { labels: dias, datasets: [{ label: "Ventas (COP)", data: dias.map((d) => porDia[d]), backgroundColor: "#3b82f6" }] },
        options: { plugins: { legend: { display: false } } },
      }),
      new Chart(vista.querySelector("#cMetodos"), {
        type: "doughnut",
        data: { labels: Object.keys(porMetodo), datasets: [{ data: Object.values(porMetodo) }] },
      }),
    ];
  }

  generar();
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
