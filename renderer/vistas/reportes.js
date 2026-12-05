import { collection, getDocs, query, where } from "firebase/firestore";
import Chart from "chart.js/auto";
import { db } from "../firebase.js";
import { porcionesPago, etiquetaPago, formatoCOP, hoyISO, rangoPeriodo } from "../util.js";

// Accesos rápidos de Eleventa: semana, mes, mes anterior, año; y periodo personalizado.
function rangoRapido(clave) {
  const hoy = hoyISO();
  if (clave === "semana") return rangoPeriodo("semana", hoy);
  if (clave === "mes") return rangoPeriodo("mes", hoy);
  if (clave === "mesAnt") {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    return rangoPeriodo("mes", hoyISO(d));
  }
  if (clave === "anio") return rangoPeriodo("anio", hoy);
  return null;
}

export function renderReportes(vista) {
  vista.innerHTML = `
    <h2>Reportes</h2>
    <div class="card" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn sec" data-r="semana">Semana actual</button>
      <button class="btn sec" data-r="mes">Mes actual</button>
      <button class="btn sec" data-r="mesAnt">Mes anterior</button>
      <button class="btn sec" data-r="anio">Año actual</button>
      <button class="btn sec" data-r="periodo">Periodo…</button>
      <span id="perZona" hidden style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <select id="tipo">
          <option value="dia">Día</option><option value="semana">Semana</option><option value="mes">Mes</option>
          <option value="trimestre">Trimestre</option><option value="semestre">Semestre</option><option value="anio">Año</option>
        </select>
        <input type="date" id="fecha" value="${hoyISO()}" />
        <button class="btn" id="verPer">Ver</button>
      </span>
      <span style="flex:1"></span>
    </div>
    <div class="card" style="display:flex;gap:8px">
      <button class="btn" id="tabVentas">Reporte de ventas</button>
      <button class="btn sec" id="tabClientes">Ventas por cliente</button>
    </div>
    <div class="card"><h3 id="titulo" style="margin-top:0"></h3></div>
    <div class="resumen" id="resumen"></div>
    <div id="vistaVentas">
      <div class="ventas" style="grid-template-columns:1fr 1fr">
        <div class="card"><h3 style="margin-top:0">Ventas por día</h3><canvas id="cVentas" height="200"></canvas></div>
        <div class="card"><h3 style="margin-top:0">Forma de pago</h3><canvas id="cMetodos" height="200"></canvas></div>
      </div>
      <div class="card" style="overflow:auto"><h3 style="margin-top:0">Productos más vendidos</h3>
        <table><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Total</th><th class="num">Ganancia</th></tr></thead>
        <tbody id="top"></tbody></table></div>
    </div>
    <div class="card" id="vistaClientes" hidden style="overflow:auto"><h3 style="margin-top:0">Ventas por cliente</h3>
      <table><thead><tr><th>Cliente</th><th class="num">Compras</th><th class="num">Total</th></tr></thead><tbody id="tbClientes"></tbody></table>
    </div>`;

  const perZona = vista.querySelector("#perZona");
  const tipo = vista.querySelector("#tipo");
  const fecha = vista.querySelector("#fecha");
  const resumen = vista.querySelector("#resumen");
  const titulo = vista.querySelector("#titulo");
  const top = vista.querySelector("#top");
  const tbClientes = vista.querySelector("#tbClientes");
  let charts = [];
  let ventasPeriodo = [];
  let etiquetaActual = "";

  window.__unsubVista?.();
  window.__unsubVista = () => charts.forEach((c) => c.destroy());

  vista.querySelectorAll("button[data-r]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.r === "periodo") { perZona.hidden = false; return; }
    perZona.hidden = true;
    const r = rangoRapido(b.dataset.r);
    generar(r.desde, r.hasta, r.etiqueta);
  }));
  vista.querySelector("#verPer").addEventListener("click", () => {
    const r = rangoPeriodo(tipo.value, fecha.value);
    generar(r.desde, r.hasta, r.etiqueta);
  });
  vista.querySelector("#tabVentas").addEventListener("click", () => mostrar("ventas"));
  vista.querySelector("#tabClientes").addEventListener("click", () => mostrar("clientes"));

  function mostrar(cual) {
    vista.querySelector("#vistaVentas").hidden = cual !== "ventas";
    vista.querySelector("#vistaClientes").hidden = cual !== "clientes";
    vista.querySelector("#tabVentas").className = cual === "ventas" ? "btn" : "btn sec";
    vista.querySelector("#tabClientes").className = cual === "clientes" ? "btn" : "btn sec";
  }

  async function generar(desde, hasta, etiqueta) {
    etiquetaActual = etiqueta;
    titulo.textContent = `Resumen de ventas · ${etiqueta} (${desde} a ${hasta})`;
    const snap = await getDocs(query(collection(db, "ventas"), where("dia", ">=", desde), where("dia", "<=", hasta)));
    ventasPeriodo = snap.docs.map((d) => d.data()).filter((v) => !v.devuelta);
    pintar();
  }

  function pintar() {
    const ventas = ventasPeriodo;
    const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
    const ganancia = ventas.reduce((s, v) => s + (v.ganancia || 0), 0);
    const ticket = ventas.length ? total / ventas.length : 0;
    resumen.innerHTML = `
      <div class="card metrica"><div>Ventas</div><div class="valor">${formatoCOP(total)}</div></div>
      <div class="card metrica"><div>Ganancia</div><div class="valor">${formatoCOP(ganancia)}</div>
        <div style="color:var(--suave)">${total ? ((ganancia / total) * 100).toFixed(1) : "0.0"}% margen</div></div>
      <div class="card metrica"><div>Facturas</div><div class="valor">${ventas.length}</div></div>
      <div class="card metrica"><div>Ticket promedio</div><div class="valor">${formatoCOP(ticket)}</div></div>`;

    const porDia = {};
    ventas.forEach((v) => (porDia[v.dia] = (porDia[v.dia] || 0) + (v.total || 0)));
    const dias = Object.keys(porDia).sort();

    const porMetodo = {};
    ventas.forEach((v) => porcionesPago(v).forEach((p) => {
      const k = etiquetaPago(p);
      porMetodo[k] = (porMetodo[k] || 0) + p.monto;
    }));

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

    const clientes = {};
    ventas.forEach((v) => {
      const k = v.clienteNombre || "Público en general";
      const c = (clientes[k] = clientes[k] || { n: 0, t: 0 });
      c.n++;
      c.t += v.total || 0;
    });
    tbClientes.innerHTML = Object.entries(clientes).sort((a, b) => b[1].t - a[1].t).map(([k, c]) =>
      `<tr><td>${esc(k)}</td><td class="num">${c.n}</td><td class="num">${formatoCOP(c.t)}</td></tr>`).join("")
      || `<tr><td colspan="3">Sin ventas en el período</td></tr>`;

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

  const r = rangoRapido("semana");
  generar(r.desde, r.hasta, r.etiqueta);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
