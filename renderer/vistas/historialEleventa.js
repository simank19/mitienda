import Chart from "chart.js/auto";
import { writeBatch, doc, serverTimestamp, Timestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO } from "../util.js";

// Historial de solo lectura: muestra el respaldo de Eleventa o el último respaldo que hizo la app.
// La única escritura es la importación de inventario de Eleventa, que se hace una vez.
let datos = null; // { ventas, cortes, productos, origen, etiqueta }
let productosActual = []; // inventario activo del respaldo cargado
let ruta = ""; // ruta del archivo cargado (la usa la importación para retomar)
let cargando = null;

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Unifica los dos formatos: el de Eleventa (claves "ventas.json") y el de la app (claves "ventas").
function normalizar(d, ruta) {
  const nombre = ruta.split(/[\\/]/).pop();
  if (Array.isArray(d.ventas)) {
    return {
      ventas: d.ventas,
      cortes: d.cortes || [],
      productos: d.productos || [],
      origen: "app",
      etiqueta: `Respaldo de la app: ${nombre}${d.creado ? ` · creado ${String(d.creado).slice(0, 10)}` : ""}`,
    };
  }
  return {
    ventas: d["ventas.json"] || [],
    cortes: d["cortes.json"] || [],
    productos: d["productos.json"] || [],
    clientes: d["clientes.json"] || [],
    movimientos: d["movimientos_caja.json"] || [],
    origen: "eleventa",
    etiqueta: `Respaldo de Eleventa: ${nombre} · exportado ${String(d.exportado || "").slice(0, 10)}`,
  };
}

export function montarHistorialEleventa(contenedor) {
  contenedor.innerHTML = `
    <div class="card" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn" id="elUltimo">Cargar último respaldo de la app</button>
      <button class="btn sec" id="elCargar">Cargar respaldo de Eleventa</button>
      <button class="btn sec" id="elCambiar">Elegir otro archivo de Eleventa</button>
      <button class="btn" id="elImportar" hidden>Importar inventario a mitienda</button>
      <span id="elRuta" style="color:var(--suave)">Ningún respaldo cargado</span>
    </div>
    <div id="elCuerpo" hidden>
      <div class="resumen" id="elResumen"></div>
      <div class="card"><h3 id="elTituloGrafica" style="margin-top:0">Ventas por día</h3><canvas id="elGrafica" height="110"></canvas></div>
      <div class="card" id="elRevisar" hidden style="border-left:4px solid #f59e0b"></div>
      <div class="card" id="elInvWrap" hidden>
        <h3 style="margin-top:0">Inventario</h3>
        <div class="resumen" id="elInvResumen"></div>
        <input id="elInvBuscar" placeholder="Buscar producto o código…" style="width:100%;margin:8px 0" />
        <div style="max-height:420px;overflow:auto"><table><thead><tr><th>Código</th><th>Producto</th><th>Depto.</th><th class="num">Existencia</th><th class="num">Mínimo</th><th class="num">Costo</th><th class="num">Precio</th></tr></thead>
          <tbody id="elInv"></tbody></table></div>
      </div>
      <div class="ventas" style="grid-template-columns:1fr 1fr">
        <div class="card" style="overflow:auto"><h3 style="margin-top:0">Productos más vendidos (top 15)</h3>
          <table><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Total</th><th class="num">Ganancia</th></tr></thead>
          <tbody id="elTop"></tbody></table></div>
        <div class="card" style="overflow:auto"><h3 style="margin-top:0">Cortes de caja</h3>
          <table><thead><tr><th>Día</th><th>Cajero</th><th class="num">Ventas</th><th class="num">Efectivo</th><th class="num">Tarjeta</th></tr></thead>
          <tbody id="elCortes"></tbody></table></div>
      </div>
    </div>`;

  const $ = (s) => contenedor.querySelector(s);
  let rango = { desde: "", hasta: "" };
  let grafica = null;

  // Lee un respaldo con la función dada (la del último respaldo de la app o la de Eleventa).
  async function cargar(leer) {
    if (cargando) return cargando;
    cargando = (async () => {
      $("#elRuta").textContent = "Leyendo respaldo…";
      try {
        const r = await leer();
        if (r) {
          datos = normalizar(r.datos, r.ruta);
          ruta = r.ruta;
        }
        else if (!datos) $("#elRuta").textContent = "No se encontró respaldo";
      } catch (e) {
        $("#elRuta").textContent = "No se pudo leer el respaldo: " + e.message;
        return;
      } finally {
        cargando = null;
      }
      if (datos) $("#elRuta").textContent = datos.etiqueta;
      pintar();
    })();
    return cargando;
  }

  function pintar() {
    if (!datos) { $("#elCuerpo").hidden = true; return; }
    $("#elCuerpo").hidden = false;
    $("#elImportar").hidden = datos.origen !== "eleventa";
    const { desde, hasta } = rango;
    const dentro = (dia) => dia >= desde && dia <= hasta;
    const ventas = datos.ventas.filter((v) => dentro(v.dia) && !v.devuelta);

    const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
    const ganancia = ventas.reduce((s, v) => s + (v.ganancia || 0), 0);
    const ticket = ventas.length ? total / ventas.length : 0;
    $("#elResumen").innerHTML = `
      <div class="card metrica"><div>Ventas</div><div class="valor">${formatoCOP(total)}</div></div>
      <div class="card metrica"><div>Ganancia</div><div class="valor">${formatoCOP(ganancia)}</div>
        <div style="color:var(--suave)">${total ? ((ganancia / total) * 100).toFixed(1) : "0.0"}% margen</div></div>
      <div class="card metrica"><div>Facturas</div><div class="valor">${ventas.length}</div></div>
      <div class="card metrica"><div>Ticket promedio</div><div class="valor">${formatoCOP(ticket)}</div></div>`;

    // Gráfica: por día; si el periodo pasa de 120 días, por mes para que se lea bien.
    const meses = (new Date(hasta) - new Date(desde)) / 86400000 > 120;
    const agg = {};
    ventas.forEach((v) => {
      const k = meses ? v.dia.slice(0, 7) : v.dia;
      agg[k] ??= { t: 0, g: 0 };
      agg[k].t += v.total || 0;
      agg[k].g += v.ganancia || 0;
    });
    const claves = Object.keys(agg).sort();
    $("#elTituloGrafica").textContent = `Ventas y ganancia por ${meses ? "mes" : "día"}`;
    grafica?.destroy();
    grafica = new Chart($("#elGrafica"), {
      type: "bar",
      data: {
        labels: claves,
        datasets: [
          { label: "Ventas", data: claves.map((k) => agg[k].t) },
          { type: "line", label: "Ganancia", data: claves.map((k) => agg[k].g), borderColor: "#22c55e", tension: 0.3 },
        ],
      },
      options: { responsive: true, plugins: { legend: { position: "bottom" } } },
    });

    // Productos más vendidos. Si una línea no trae importe, se calcula con cantidad × precio.
    const prod = {};
    ventas.forEach((v) => (v.items || []).forEach((i) => {
      const cant = i.cantidad || 0;
      const importe = i.importe ?? (i.precio || 0) * cant;
      const k = i.productoId || i.codigo || i.descripcion;
      const p = (prod[k] ??= { nombre: i.descripcion, cant: 0, total: 0, ganancia: 0 });
      p.cant += cant;
      p.total += importe;
      p.ganancia += importe - (i.costo || 0) * cant;
    }));
    const top = Object.values(prod).sort((a, b) => b.total - a.total).slice(0, 15);
    $("#elTop").innerHTML = top.length
      ? top.map((p) => `<tr><td>${esc(p.nombre)}</td><td class="num">${p.cant.toLocaleString("es-CO")}</td><td class="num">${formatoCOP(p.total)}</td><td class="num">${formatoCOP(p.ganancia)}</td></tr>`).join("")
      : `<tr><td colspan="4">Sin ventas en el periodo</td></tr>`;

    const cortes = datos.cortes.filter((c) => dentro(c.dia));
    $("#elCortes").innerHTML = cortes.length
      ? cortes.map((c) => `<tr><td>${esc(c.dia)}</td><td>${esc(c.cajero)}</td><td class="num">${formatoCOP(c.totalVentas)}</td><td class="num">${formatoCOP(c.efectivo)}</td><td class="num">${formatoCOP(c.tarjeta)}</td></tr>`).join("")
      : `<tr><td colspan="5">Sin cortes en el periodo</td></tr>`;

    // Inventario: no depende del periodo; viene del respaldo tal como está.
    productosActual = (datos.productos || []).filter((p) => p.activo !== false);
    $("#elInvWrap").hidden = !productosActual.length;
    if (productosActual.length) {
      const bajos = productosActual.filter((p) => (p.minimo || 0) > 0 && (p.existencia || 0) <= p.minimo);
      const valor = productosActual.reduce((s, p) => s + (p.existencia || 0) * (p.costo || 0), 0);
      $("#elInvResumen").innerHTML = `
        <div class="card metrica"><div>Productos</div><div class="valor">${productosActual.length}</div></div>
        <div class="card metrica"><div>Bajo mínimo</div><div class="valor">${bajos.length}</div></div>
        <div class="card metrica"><div>Valor a costo</div><div class="valor">${formatoCOP(valor)}</div></div>`;
      pintarInventario();
    }

    // Tickets que el conversor de Eleventa no pudo validar del todo.
    const revisar = datos.ventas.filter((v) => v.revisar && dentro(v.dia));
    $("#elRevisar").hidden = !revisar.length;
    $("#elRevisar").innerHTML = revisar.length
      ? `<strong>Tickets para revisar en Eleventa:</strong> ${revisar.map((v) => `folio ${esc(v.folio)} (${esc(v.dia)})`).join(", ")}. Su total se calculó solo con las líneas válidas.`
      : "";
  }

  function pintarInventario() {
    const q = $("#elInvBuscar").value.trim().toLowerCase();
    const lista = productosActual
      .filter((p) => !q || `${p.codigo ?? ""} ${p.descripcion ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => String(a.descripcion ?? "").localeCompare(String(b.descripcion ?? "")))
      .slice(0, 300);
    $("#elInv").innerHTML = lista.length
      ? lista.map((p) => {
          const bajo = (p.minimo || 0) > 0 && (p.existencia || 0) <= p.minimo;
          return `<tr${bajo ? ' style="color:#f59e0b"' : ""}><td>${esc(p.codigo)}</td><td>${esc(p.descripcion)}</td><td>${esc(p.departamento)}</td><td class="num">${(p.existencia || 0).toLocaleString("es-CO")}</td><td class="num">${(p.minimo || 0).toLocaleString("es-CO")}</td><td class="num">${formatoCOP(p.costo || 0)}</td><td class="num">${formatoCOP(p.precio || 0)}</td></tr>`;
        }).join("")
      : `<tr><td colspan="7">Sin productos</td></tr>`;
  }

  // Sube a Firestore solo el inventario y los clientes de Eleventa. El historial de ventas,
  // cortes y movimientos se queda en el archivo y se consulta desde Historial Eleventa.
  // Cada doc tiene id fijo, así que repetir la carga solo sobrescribe lo mismo. Se detiene al
  // llegar al límite diario gratuito y retoma donde quedó al día siguiente.
  const LIMITE_DIARIO = 18000; // margen bajo las 20.000 escrituras diarias del plan gratuito
  const VENTAS_DESDE = "2026-12-01"; // tickets que se suben a la nube (diciembre de 2026)
  const CORTES_DESDE = "2025-04-01"; // cortes que se suben a la nube (desde abril de 2025)
  const CLAVE_PROGRESO = "importEleventa.v1";

  function progresoGuardado() {
    try { return JSON.parse(localStorage.getItem(CLAVE_PROGRESO)) || {}; } catch { return {}; }
  }

  function guardarProgreso(p) {
    localStorage.setItem(CLAVE_PROGRESO, JSON.stringify(p));
  }

  function planImportacion() {
    const sinId = ({ id, ...r }) => r;
    const ms = (iso) => Timestamp.fromDate(new Date(iso));
    return [
      { col: "productos", items: datos.productos.filter((p) => p.activo !== false),
        mapear: (p) => [p.id, { ...sinId(p), creado: serverTimestamp() }] },
      { col: "clientes", items: datos.clientes || [],
        mapear: (c) => [c.id, sinId(c)] },
      // Solo los tickets del mes actual y los cortes desde abril de 2025; el resto queda en la PC.
      { col: "ventas", items: (datos.ventas || []).filter((v) => String(v.dia) >= VENTAS_DESDE),
        mapear: (v) => [v.id, { ...sinId(v), creado: ms(v.creadoISO) }] },
      { col: "cortes", items: (datos.cortes || []).filter((c) => String(c.dia) >= CORTES_DESDE),
        mapear: (c) => [c.id, { ...sinId(c), creado: ms(c.creadoISO) }] },
    ];
  }

  async function importarTodo() {
    if (!datos || datos.origen !== "eleventa") return;
    const boton = $("#elImportar");
    let prog = progresoGuardado();
    if (prog.ruta !== ruta) prog = { ruta, fase: 0, pos: 0, hoy: { fecha: "", n: 0 } };
    const fecha = new Date().toDateString();
    if (prog.hoy?.fecha !== fecha) prog.hoy = { fecha, n: 0 };

    const fases = planImportacion();
    const total = fases.reduce((s, f) => s + f.items.length, 0);
    const hechos = fases.slice(0, prog.fase).reduce((s, f) => s + f.items.length, 0) + prog.pos;
    if (hechos >= total) {
      $("#elRuta").textContent = "La importación ya está completa.";
      return;
    }
    // Confirmación dentro de la app (window.confirm no se muestra de forma fiable en Electron):
    // el primer clic prepara y el segundo escribe.
    if (!boton.dataset.confirmar) {
      boton.dataset.confirmar = "1";
      boton.textContent = `Pulsa otra vez para escribir ${total - hechos} documentos`;
      $("#elRuta").textContent = `Se escribirán ${total - hechos} documentos (${hechos} ya cargados). El plan gratuito permite unos ${LIMITE_DIARIO} por día. Pulsa el botón otra vez para empezar.`;
      return;
    }
    delete boton.dataset.confirmar;
    boton.textContent = "Importando…";
    boton.disabled = true;
    try {
      while (prog.fase < fases.length) {
        const f = fases[prog.fase];
        if (prog.pos >= f.items.length) { prog.fase++; prog.pos = 0; guardarProgreso(prog); continue; }
        if (prog.hoy.n >= LIMITE_DIARIO) {
          const cargadosAhora = fases.slice(0, prog.fase).reduce((s, x) => s + x.items.length, 0) + prog.pos;
          $("#elRuta").textContent = `Límite diario alcanzado. Cargados ${cargadosAhora} de ${total}. Pulsa de nuevo mañana para continuar.`;
          return;
        }
        const lote = writeBatch(db);
        const tanda = f.items.slice(prog.pos, prog.pos + 450);
        tanda.forEach((it, k) => {
          const [id, data] = f.mapear(it, prog.pos + k);
          lote.set(doc(db, f.col, id), data, { merge: true });
        });
        await lote.commit();
        prog.pos += tanda.length;
        prog.hoy.n += tanda.length;
        guardarProgreso(prog);
        const hechosAhora = fases.slice(0, prog.fase).reduce((s, x) => s + x.items.length, 0) + prog.pos;
        $("#elRuta").textContent = `Importando ${f.col}… ${hechosAhora} de ${total}`;
      }
      guardarProgreso({ ruta, fase: fases.length, pos: 0, hoy: prog.hoy, completo: true });
      $("#elRuta").textContent = `Importación completa: ${total} documentos.`;
    } catch (e) {
      $("#elRuta").textContent = "Error al importar: " + e.message + ". Pulsa de nuevo para continuar.";
    } finally {
      boton.disabled = false;
      boton.textContent = "Importar inventario a mitienda";
    }
  }

  $("#elImportar").addEventListener("click", () => importarTodo());
  $("#elInvBuscar").addEventListener("input", () => pintarInventario());
  $("#elUltimo").addEventListener("click", () => cargar(() => window.mitienda?.ultimoRespaldo?.()));
  $("#elCargar").addEventListener("click", () => cargar(() => window.mitienda?.eleventa?.cargar(false)));
  $("#elCambiar").addEventListener("click", () => cargar(() => window.mitienda?.eleventa?.cargar(true)));

  return {
    // Se llama desde Reportes cuando cambia el periodo.
    actualizar(desde, hasta) {
      rango = { desde, hasta };
      if (datos) pintar();
    },
    // Al abrir la pestaña: si ya hay un respaldo cargado, lo muestra para el periodo actual.
    mostrar() {
      if (!rango.desde) {
        const h = hoyISO();
        rango = { desde: h.slice(0, 8) + "01", hasta: h };
      }
      if (datos) pintar();
    },
  };
}
