import { collection, getDocs, query, where } from "firebase/firestore";
import Chart from "chart.js/auto";
import { db } from "../firebase.js";
import { porcionesPago, etiquetaPago, formatoCOP, hoyISO, rangoPeriodo } from "../util.js";
import { montarHistorialEleventa } from "./historialEleventa.js";

// Accesos rápidos: diario, semanal, quincenal, mensual, trimestral, semestral, anual; y periodo personalizado.
function rangoRapido(clave) {
  const hoy = hoyISO();
  if (clave === "dia") return rangoPeriodo("dia", hoy);
  if (clave === "semana") return rangoPeriodo("semana", hoy);
  if (clave === "mes") return rangoPeriodo("mes", hoy);
  if (clave === "trimestre") return rangoPeriodo("trimestre", hoy);
  if (clave === "semestre") return rangoPeriodo("semestre", hoy);
  if (clave === "anio") return rangoPeriodo("anio", hoy);
  if (clave === "quincena") {
    const h = new Date();
    const y = h.getFullYear();
    const m = h.getMonth();
    const primera = h.getDate() <= 15;
    const desde = new Date(y, m, primera ? 1 : 16);
    const hasta = new Date(y, m, primera ? 15 : new Date(y, m + 1, 0).getDate());
    const mes = h.toLocaleString("es-CO", { month: "long", year: "numeric" });
    return { desde: hoyISO(desde), hasta: hoyISO(hasta), etiqueta: `${primera ? "1.ª" : "2.ª"} quincena de ${mes}` };
  }
  if (clave === "mesAnt") {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    return rangoPeriodo("mes", hoyISO(d));
  }
  return null;
}

// Cómo agrupar las gráficas según la duración del periodo.
function granularidad(desde, hasta) {
  const dias = Math.round((new Date(hasta + "T00:00:00") - new Date(desde + "T00:00:00")) / 86400000) + 1;
  if (dias <= 1) return "hora";
  if (dias <= 31) return "dia";
  if (dias <= 120) return "semana";
  return "mes";
}

function lunesDe(iso) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return hoyISO(d);
}

// Clave de agrupación de una venta.
function clavePara(v, gran) {
  if (gran === "hora") return String(v.creado?.toDate?.().getHours() ?? 0).padStart(2, "0");
  if (gran === "dia") return v.dia;
  if (gran === "semana") return lunesDe(v.dia);
  return v.dia.slice(0, 7);
}

// Todas las agrupaciones del periodo (incluso las que no tuvieron ventas), para que la línea del tiempo no tenga saltos.
function ejes(desde, hasta, gran) {
  const claves = [];
  const etiquetas = {};
  if (gran === "hora") {
    for (let h = 0; h < 24; h++) {
      const k = String(h).padStart(2, "0");
      claves.push(k);
      etiquetas[k] = `${k}:00`;
    }
    return { claves, etiquetas };
  }
  const fin = new Date(hasta + "T00:00:00");
  if (gran === "mes") {
    let d = new Date(desde + "T00:00:00");
    d = new Date(d.getFullYear(), d.getMonth(), 1);
    while (d <= fin) {
      const k = hoyISO(d).slice(0, 7);
      claves.push(k);
      etiquetas[k] = d.toLocaleString("es-CO", { month: "short", year: "2-digit" });
      d = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    }
    return { claves, etiquetas };
  }
  const semana = gran === "semana";
  let d = new Date((semana ? lunesDe(desde) : desde) + "T00:00:00");
  while (d <= fin) {
    const k = hoyISO(d);
    claves.push(k);
    etiquetas[k] = semana ? `Sem ${d.getDate()}/${d.getMonth() + 1}` : `${d.getDate()}/${d.getMonth() + 1}`;
    d.setDate(d.getDate() + (semana ? 7 : 1));
  }
  return { claves, etiquetas };
}

const TITULO_GRAFICA = {
  hora: "Ventas y ganancia por hora",
  dia: "Ventas y ganancia por día",
  semana: "Ventas y ganancia por semana",
  mes: "Ventas y ganancia por mes",
};

export function renderReportes(vista) {
  vista.innerHTML = `
    <h2>Reportes</h2>
    <div class="card" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn sec" data-r="dia">Diario</button>
      <button class="btn sec" data-r="semana">Semanal</button>
      <button class="btn sec" data-r="quincena">Quincenal</button>
      <button class="btn sec" data-r="mes">Mensual</button>
      <button class="btn sec" data-r="mesAnt">Mes anterior</button>
      <button class="btn sec" data-r="trimestre">Trimestral</button>
      <button class="btn sec" data-r="semestre">Semestral</button>
      <button class="btn sec" data-r="anio">Anual</button>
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
      <button class="btn sec" id="tabEleventa">Historial Eleventa</button>
    </div>
    <div class="card"><h3 id="titulo" style="margin-top:0"></h3></div>
    <div class="resumen" id="resumen"></div>
    <div id="vistaVentas">
      <div class="card"><h3 id="tituloGrafica" style="margin-top:0">Ventas y ganancia</h3><canvas id="cTiempo" height="110"></canvas></div>
      <div class="ventas" style="grid-template-columns:1fr 1fr">
        <div class="card"><h3 style="margin-top:0">Forma de pago</h3><canvas id="cMetodos" height="200"></canvas></div>
        <div class="card"><h3 style="margin-top:0">Ventas por departamento</h3><canvas id="cDepto" height="200"></canvas></div>
      </div>
      <div class="card"><h3 style="margin-top:0">Productos más vendidos (top 10)</h3><canvas id="cTop" height="260"></canvas></div>
      <div class="card" style="overflow:auto"><h3 style="margin-top:0">Productos más vendidos</h3>
        <table><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Total</th><th class="num">Ganancia</th></tr></thead>
        <tbody id="top"></tbody></table></div>
    </div>
    <div class="card" id="vistaClientes" hidden style="overflow:auto"><h3 style="margin-top:0">Ventas por cliente</h3>
      <table><thead><tr><th>Cliente</th><th class="num">Compras</th><th class="num">Total</th></tr></thead><tbody id="tbClientes"></tbody></table>
    </div>
    <div id="vistaEleventa" hidden></div>`;

  const perZona = vista.querySelector("#perZona");
  const tipo = vista.querySelector("#tipo");
  const fecha = vista.querySelector("#fecha");
  const resumen = vista.querySelector("#resumen");
  const titulo = vista.querySelector("#titulo");
  const top = vista.querySelector("#top");
  const tbClientes = vista.querySelector("#tbClientes");
  const historial = montarHistorialEleventa(vista.querySelector("#vistaEleventa"));
  let charts = [];
  let ventasPeriodo = [];
  let rango = { desde: "", hasta: "", etiqueta: "" };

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
  vista.querySelector("#tabEleventa").addEventListener("click", () => mostrar("eleventa"));

  function mostrar(cual) {
    vista.querySelector("#vistaVentas").hidden = cual !== "ventas";
    vista.querySelector("#vistaClientes").hidden = cual !== "clientes";
    vista.querySelector("#vistaEleventa").hidden = cual !== "eleventa";
    vista.querySelector("#tabVentas").className = cual === "ventas" ? "btn" : "btn sec";
    vista.querySelector("#tabClientes").className = cual === "clientes" ? "btn" : "btn sec";
    vista.querySelector("#tabEleventa").className = cual === "eleventa" ? "btn" : "btn sec";
    if (cual === "eleventa") historial.mostrar();
  }

  async function generar(desde, hasta, etiqueta) {
    rango = { desde, hasta, etiqueta };
    historial.actualizar(desde, hasta);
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

    // Línea del tiempo: ventas (barras) y ganancia (línea) agrupadas según la duración del periodo.
    const gran = granularidad(rango.desde, rango.hasta);
    const ej = ejes(rango.desde, rango.hasta, gran);
    const tiempo = Object.fromEntries(ej.claves.map((k) => [k, { v: 0, g: 0 }]));
    ventas.forEach((v) => {
      const k = clavePara(v, gran);
      if (!tiempo[k]) tiempo[k] = { v: 0, g: 0 };
      tiempo[k].v += v.total || 0;
      tiempo[k].g += v.ganancia || 0;
    });
    const claves = Object.keys(tiempo).sort();
    vista.querySelector("#tituloGrafica").textContent = TITULO_GRAFICA[gran];

    const porMetodo = {};
    ventas.forEach((v) => porcionesPago(v).forEach((p) => {
      const k = etiquetaPago(p);
      porMetodo[k] = (porMetodo[k] || 0) + p.monto;
    }));

    const porDepto = {};
    const prod = {};
    ventas.forEach((v) => (v.items || []).forEach((i) => {
      const dep = i.departamento || "Sin departamento";
      porDepto[dep] = (porDepto[dep] || 0) + (i.importe || 0);
      const p = (prod[i.descripcion] = prod[i.descripcion] || { c: 0, t: 0, g: 0 });
      p.c += i.cantidad || 0;
      p.t += i.importe || 0;
      p.g += ((i.precio || 0) - (i.costo || 0)) * (i.cantidad || 0);
    }));
    const topProd = Object.entries(prod).sort((a, b) => b[1].t - a[1].t);
    top.innerHTML = topProd.slice(0, 15).map(([n, p]) =>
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

    const top10 = topProd.slice(0, 10);
    const sinDatos = { plugins: { legend: { display: false } } };
    charts.forEach((c) => c.destroy());
    charts = [
      new Chart(vista.querySelector("#cTiempo"), {
        type: "bar",
        data: {
          labels: claves.map((k) => ej.etiquetas[k] || k),
          datasets: [
            { label: "Ventas (COP)", data: claves.map((k) => tiempo[k].v), backgroundColor: "#3b82f6", order: 2 },
            { label: "Ganancia (COP)", type: "line", data: claves.map((k) => tiempo[k].g), borderColor: "#22c55e", backgroundColor: "#22c55e", tension: 0.3, order: 1 },
          ],
        },
      }),
      new Chart(vista.querySelector("#cMetodos"), {
        type: "doughnut",
        data: { labels: Object.keys(porMetodo), datasets: [{ data: Object.values(porMetodo) }] },
      }),
      new Chart(vista.querySelector("#cDepto"), {
        type: "doughnut",
        data: { labels: Object.keys(porDepto), datasets: [{ data: Object.values(porDepto) }] },
      }),
      new Chart(vista.querySelector("#cTop"), {
        type: "bar",
        data: {
          labels: top10.map(([n]) => n),
          datasets: [{ label: "Ventas (COP)", data: top10.map(([, p]) => p.t), backgroundColor: "#8b5cf6" }],
        },
        options: { indexAxis: "y", ...sinDatos },
      }),
    ];
  }

  const r = rangoRapido("semana");
  generar(r.desde, r.hasta, r.etiqueta);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
