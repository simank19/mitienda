import Chart from "chart.js/auto";
import { writeBatch, doc, serverTimestamp, Timestamp, collection, getDocs, getDocsFromCache, query, where } from "firebase/firestore";
import { modoLocal } from "../nube.js";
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
    etiqueta: `Respaldo de Eleventa: ${nombre} · exportado ${String(d.exportado || "").slice(0, 16).replace("T", " ")} · último ticket ${String((d["ventas.json"] || []).at(-1)?.creadoISO || "").slice(0, 16).replace("T", " ")}`,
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

  // Primero la copia de la PC (no gasta lecturas); a la nube solo si la copia está vacía.
  async function leer(q) {
    try { const c = await getDocsFromCache(q); if (!c.empty) return c.docs; } catch {}
    if (!modoLocal() && navigator.onLine) { try { return (await getDocs(q)).docs; } catch {} }
    return [];
  }

  // Solo lo nuevo o lo que cambió: así un respaldo nuevo de Eleventa gasta pocas escrituras.
  async function planImportacion(avisar) {
    const sinId = ({ id, ...r }) => r;
    const ms = (iso) => Timestamp.fromDate(new Date(iso));
    const CAMPOS = ["codigo", "descripcion", "costo", "precio", "precioMayoreo", "existencia", "minimo", "maximo", "usaInventario"];
    avisar("Comparando con lo que ya está en mitienda…");
    const actuales = new Map((await leer(collection(db, "productos"))).map((d) => [d.id, d.data()]));
    const productos = [];
    for (const p of datos.productos.filter((x) => x.activo !== false)) {
      const a = actuales.get(p.id);
      if (!a) { productos.push([p.id, { ...sinId(p), creado: serverTimestamp() }]); continue; }
      const cambio = {};
      for (const k of CAMPOS) if (p[k] !== undefined && a[k] !== p[k]) cambio[k] = p[k];
      // El departamento que asignaste en mitienda se respeta; solo se llena si no tiene.
      if ((!a.departamento || /sin departamento/i.test(a.departamento)) && p.departamento && !/sin departamento/i.test(p.departamento) && a.departamento !== p.departamento) cambio.departamento = p.departamento;
      if (Object.keys(cambio).length) productos.push([p.id, cambio]);
    }
    const clientesHay = new Set((await leer(collection(db, "clientes"))).map((d) => d.id));
    const clientes = (datos.clientes || []).filter((c) => !clientesHay.has(c.id)).map((c) => [c.id, sinId(c)]);
    const ventasHay = new Set((await leer(query(collection(db, "ventas"), where("dia", ">=", VENTAS_DESDE)))).map((d) => d.id));
    const ventas = (datos.ventas || []).filter((v) => String(v.dia) >= VENTAS_DESDE && !ventasHay.has(v.id))
      .map((v) => [v.id, { ...sinId(v), creado: ms(v.creadoISO) }]);
    // Cortes: los generados por día no se repiten si ese día ya tiene uno (aunque tenga otro código).
    const cortesHay = (await leer(query(collection(db, "cortes"), where("dia", ">=", CORTES_DESDE)))).map((d) => ({ id: d.id, ...d.data() }));
    const diasGen = new Set(cortesHay.filter((c) => c.generado).map((c) => c.dia));
    const turnosHay = new Set(cortesHay.filter((c) => !c.generado).map((c) => `${c.dia}|${c.cajero}|${c.totalVentas}`));
    const ids = new Set(cortesHay.map((c) => c.id));
    const cortes = (datos.cortes || []).filter((c) => String(c.dia) >= CORTES_DESDE && !ids.has(c.id)
      && (c.generado ? !diasGen.has(c.dia) : !turnosHay.has(`${c.dia}|${c.cajero}|${c.totalVentas}`)))
      .map((c) => [c.id, { ...sinId(c), creado: ms(c.creadoISO) }]);
    return [
      { col: "productos", items: productos },
      { col: "clientes", items: clientes },
      { col: "ventas", items: ventas },
      { col: "cortes", items: cortes },
    ];
  }

  let plan = null;
  async function importarTodo() {
    if (!datos || datos.origen !== "eleventa") return;
    const boton = $("#elImportar");
    const avisar = (t) => ($("#elRuta").textContent = t);
    const hoy = new Date().toDateString();
    let cuenta = {};
    try { cuenta = JSON.parse(localStorage.getItem(CLAVE_PROGRESO + ".hoy")) || {}; } catch {}
    if (cuenta.fecha !== hoy) cuenta = { fecha: hoy, n: 0 };
    // Primer clic: compara y muestra cuánto se va a escribir. Segundo clic: escribe.
    if (!boton.dataset.confirmar) {
      boton.disabled = true;
      try { plan = await planImportacion(avisar); } catch (e) { avisar("No se pudo comparar: " + e.message); boton.disabled = false; return; }
      boton.disabled = false;
      const n = plan.reduce((s, f) => s + f.items.length, 0);
      if (!n) { avisar("Todo está al día: no hay cambios para subir."); return; }
      const det = plan.filter((f) => f.items.length).map((f) => `${f.items.length} ${f.col}`).join(", ");
      boton.dataset.confirmar = "1";
      boton.textContent = `Pulsa otra vez para guardar ${n} cambios`;
      avisar(`Cambios encontrados: ${det}.${modoLocal() ? " Quedan en la PC y se suben en la subida de la noche." : ""}`);
      return;
    }
    delete boton.dataset.confirmar;
    boton.textContent = "Importando…";
    boton.disabled = true;
    const total = plan.reduce((s, f) => s + f.items.length, 0);
    let hechos = 0;
    try {
      for (const f of plan) {
        for (let i = 0; i < f.items.length; i += 450) {
          if (cuenta.n >= LIMITE_DIARIO) { avisar(`Límite diario alcanzado (${hechos} de ${total}). Pulsa de nuevo mañana: solo se sube lo que falte.`); return; }
          const lote = writeBatch(db);
          const tanda = f.items.slice(i, i + 450);
          tanda.forEach(([id, data]) => lote.set(doc(db, f.col, id), data, { merge: true }));
          // Sin conexión (o en modo local) el lote queda en la cola de la PC y se sube después.
          if (modoLocal() || !navigator.onLine) lote.commit().catch(() => {}); else await lote.commit();
          hechos += tanda.length; cuenta.n += tanda.length;
          localStorage.setItem(CLAVE_PROGRESO + ".hoy", JSON.stringify(cuenta));
          avisar(`Importando ${f.col}… ${hechos} de ${total}`);
        }
      }
      plan = null;
      avisar(`Listo: ${total} cambios guardados${modoLocal() ? " en la PC; se suben en la subida de la noche" : ""}.`);
    } catch (e) {
      avisar("Error al importar: " + e.message + ". Pulsa de nuevo: solo se sube lo que falte.");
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
