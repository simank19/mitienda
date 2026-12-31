import { collection, onSnapshot, query, where, getDocs, doc, updateDoc, serverTimestamp, increment } from "../firestore.js";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto, pintarFilas, mismoCodigo } from "../util.js";
import { gananciaUnitaria, margenPorcentaje } from "../costos.js";
import { abrirAgregar, abrirAjuste, registrarMovimiento } from "./movimientos.js";
import { ORDENES, ordenar } from "../ordenProductos.js";
import { exportarInventario } from "./excel.js";

const SUBTABS = [
  { id: "agregar", texto: "Agregar" },
  { id: "ajustes", texto: "Ajustes" },
  { id: "bajos", texto: "Productos bajos en inventario" },
  { id: "reporte", texto: "Reporte de inventario" },
  { id: "movs", texto: "Reporte de movimientos" },
  { id: "kardex", texto: "Kárdex de inventario" },
];

export function renderInventario(vista) {
  vista.innerHTML = `
    <h2>Inventario</h2>
    <div class="card escaner-inv">
      <label>🔍 Escanea o escribe el código de barras
        <input id="escInv" placeholder="Código de barras" autocomplete="off" />
      </label>
      <div id="escInfo"></div>
    </div>
    <div class="subtabs" id="subtabs"></div>
    <div id="panel"></div>`;
  const subtabs = vista.querySelector("#subtabs");
  const panel = vista.querySelector("#panel");
  const escInv = vista.querySelector("#escInv");
  const escInfo = vista.querySelector("#escInfo");

  // Escáner: al leer un código (Enter) abre la ficha del producto dentro del inventario.
  escInv.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const codigo = escInv.value.trim();
    escInv.value = "";
    // En el Kárdex, escanear muestra los movimientos de ese producto (no pide cantidad)
    if (escanearKardex) { escanearKardex(codigo); return; }
    mostrarEscaneado(codigo);
  });
  // Suma unidades sin abrir «Agregar» (escáner y lista rápida)
  async function agregarRapido(p, cant) {
    const ant = p.existencia || 0;
    await updateDoc(doc(db, "productos", p.id), { existencia: increment(cant), modificado: serverTimestamp() });
    await registrarMovimiento(p.id, {
      tipo: "entrada", cantidad: cant, sentido: "+", existenciaAnterior: ant, existenciaResultante: ant + cant,
      costoUnitario: p.costo || 0, costoPromedio: p.costo || 0, precioVenta: p.precio || 0, motivo: "Agregar inventario (rápido)",
    });
  }
  function mostrarEscaneado(codigo) {
    const p = productos.find((x) => x.activo !== false && mismoCodigo(x.codigo, codigo));
    if (!codigo) return;
    ultimoEscaneado = p?.id || "";
    if (!p) {
      escInfo.innerHTML = `<p class="alerta">No existe un producto con código ${esc(codigo)}.</p>`;
      return;
    }
    escInfo.innerHTML = `<div class="escaner-ficha">
      <strong>${esc(p.descripcion)}</strong>
      <span>Existencia ${p.existencia ?? 0} · Mínimo ${p.minimo ?? 3} · Precio ${formatoCOP(p.precio)} · Precio de compra ${formatoCOP(p.costo ?? 0)}</span>
      <label style="display:inline-flex;gap:6px;align-items:center">Cantidad + Enter
        <input id="escCant" type="number" min="1" step="1" placeholder="0" style="width:90px" autocomplete="off" /></label>
      <button class="btn sec" id="escAgregar">Agregar</button>
      <button class="btn sec" id="escAjustar">Ajustar</button>
      <span id="escOk"></span>
    </div>`;
    escInfo.querySelector("#escAgregar").addEventListener("click", () => abrirAgregar(p));
    escInfo.querySelector("#escAjustar").addEventListener("click", () => abrirAjuste(p));
    // Tras escanear, el cursor queda en la cantidad: escribe 10 y Enter, se suman solas.
    const escCant = escInfo.querySelector("#escCant");
    escCant.addEventListener("keydown", async (e) => {
      if (e.key === "Escape") { e.preventDefault(); escCant.value = ""; escInv.focus(); return; }
      if (e.key !== "Enter") return;
      e.preventDefault(); e.stopPropagation();
      const v = escCant.value.trim();
      escCant.value = "";
      if (!v) { escInv.focus(); return; }
      // Si llega un código largo es que escanearon otro producto: se busca ese
      if (v.length >= 7) { mostrarEscaneado(v); return; }
      const cant = Math.round(Number(v) || 0);
      if (cant <= 0) return;
      const ok = escInfo.querySelector("#escOk");
      escInv.focus();
      await agregarRapido(p, cant);
      if (ok) ok.innerHTML = `<b style="color:#2e7d32">+${cant} ✓ · Existencia ${(p.existencia || 0) + cant}</b>`;
    });
    escCant.focus();
  }

  // Mantiene el foco en la casilla de escaneo cuando no se está escribiendo en otro campo.
  // Solo después de un clic (no al moverse con el teclado), así ↑ ↓ y Tab ya no regresan al código de barras.
  let porMouse = false;
  const marcarMouse = () => { porMouse = true; setTimeout(() => (porMouse = false), 400); };
  vista.addEventListener("pointerdown", marcarMouse, true);
  const volverAlEscaner = () => setTimeout(() => {
    const el = document.activeElement;
    if (!vista.contains(escInv) || document.querySelector("dialog[open]")) return;
    if (!porMouse && el && el !== document.body) return;
    if (el && el !== document.body && !vista.contains(el)) return;
    if (el && ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(el.tagName) && el !== escInv) return;
    escInv.focus();
  }, 0);
  vista.addEventListener("focusout", volverAlEscaner);
  // Lector de códigos: si se escanea con el foco en un botón, las teclas van a la casilla de escaneo.
  const alEscanear = (e) => {
    const act = document.activeElement;
    if (!vista.contains(escInv) || e.key.length !== 1 || !/[0-9]/.test(e.key) || e.ctrlKey || e.altKey) return;
    if (document.querySelector("dialog[open]") || (act && act.matches("input, select, textarea"))) return;
    escInv.focus();
  };
  document.addEventListener("keydown", alEscanear);

  let productos = [];
  let refrescar = () => {};
  let unsubMovs = null;
  let escanearKardex = null; // solo mientras está abierta la pestaña Kárdex
  let ultimoEscaneado = "";

  subtabs.innerHTML = SUBTABS.map((s) => `<button class="btn sec" data-s="${s.id}">${s.texto}</button>`).join("");
  subtabs.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-s]");
    if (b) activar(b.dataset.s);
  });

  // Productos en tiempo real; cada panel se vuelve a pintar cuando cambian.
  const unsubProd = onSnapshot(collection(db, "productos"), (snap) => {
    productos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    refrescar();
  });
  window.__unsubVista?.();
  window.__unsubVista = () => { unsubProd(); unsubMovs?.(); vista.removeEventListener("focusout", volverAlEscaner); vista.removeEventListener("pointerdown", marcarMouse, true); document.removeEventListener("keydown", alEscanear); };

  function activar(id) {
    [...subtabs.children].forEach((b) => b.classList.toggle("activo", b.dataset.s === id));
    unsubMovs?.();
    unsubMovs = null;
    refrescar = () => {};
    escanearKardex = null;
    panel.innerHTML = "";
    const paneles = {
      agregar: () => panelLista("Agregar inventario", "Agregar", abrirAgregar),
      ajustes: () => panelLista("Ajustes de inventario", "Ajustar", abrirAjuste),
      bajos: panelBajos,
      reporte: panelReporte,
      movs: panelMovimientos,
      kardex: panelKardex,
    };
    paneles[id]();
  }

  // ---- Agregar / Ajustes: lista con búsqueda y botón por producto ----
  function panelLista(titulo, boton, accion) {
    // En «Agregar inventario»: escribe la cantidad en la fila y Enter, sin abrir la ventana.
    const rapido = boton === "Agregar";
    panel.innerHTML = `
      <div class="card">
        <h3 style="margin-top:0">${titulo}</h3>
        <div class="fila" style="gap:8px">
          <input id="q" placeholder="Buscar por código o descripción" style="flex:1" />
          <select id="orden">${ORDENES.map((o) => `<option value="${o.id}">${o.texto}</option>`).join("")}</select>
        </div>
        <div style="overflow:auto;margin-top:10px"><table>
          <thead><tr><th>Código</th><th>Descripción</th><th class="num">Existencia</th><th class="num">Precio</th><th class="num">Precio de compra</th>${rapido ? `<th>Cantidad + Enter</th>` : ""}<th></th><th></th></tr></thead>
          <tbody id="tb"></tbody>
        </table></div>
      </div>`;
    const q = panel.querySelector("#q");
    const tb = panel.querySelector("#tb");
    const pintar = () => {
      const t = q.value.trim().toLowerCase();
      const lista = productos.filter((p) => p.activo !== false &&
        (!t || (p.codigo || "").toLowerCase().includes(t) || (p.descripcion || "").toLowerCase().includes(t)));
      pintarFilas(tb, ordenar(lista, panel.querySelector("#orden").value), (p) => `<tr class="${(p.usaInventario !== false && (p.existencia ?? 0) <= 0) ? "sin-stock" : (p.existencia ?? 0) <= (p.minimo ?? 3) ? "stock-bajo" : ""}">
        <td>${esc(p.codigo || "")}</td><td>${esc(p.descripcion)}</td>
        <td class="num existencia">${p.existencia ?? 0}</td><td class="num">${formatoCOP(p.precio)}</td>
        <td class="num">${formatoCOP(p.costo)}</td>
        ${rapido ? `<td><input type="number" min="1" step="1" data-cant="${p.id}" placeholder="0" style="width:90px" /></td>` : ""}
        <td><button class="btn sec" data-id="${p.id}">${boton}</button></td>
        <td><button class="btn peligro" data-borrar="${p.id}">Eliminar</button></td></tr>`, "Sin productos", rapido ? 8 : 7);
    };
    tb.addEventListener("repintar", () => pintar());
    tb.addEventListener("keydown", async (e) => {
      const inp = e.target.closest("input[data-cant]");
      if (!inp || e.key !== "Enter") return;
      e.preventDefault();
      const cant = Math.round(Number(inp.value) || 0);
      const p = productos.find((x) => x.id === inp.dataset.cant);
      if (!p || cant <= 0) return;
      inp.value = "";
      inp.placeholder = `+${cant} ✓`;
      await agregarRapido(p, cant);
    });
    q.addEventListener("input", () => { tb.dataset.limite = ""; pintar(); });
    panel.querySelector("#orden").addEventListener("change", pintar);
    tb.addEventListener("click", async (e) => {
      const borrar = e.target.closest("button[data-borrar]");
      if (borrar) {
        // Dos clics dentro de la app (confirm no se muestra en Electron): el primero pide confirmación.
        if (borrar.dataset.confirmar !== "1") {
          borrar.dataset.confirmar = "1";
          borrar.textContent = "¿Confirmar?";
          return;
        }
        const id = borrar.dataset.borrar;
        await updateDoc(doc(db, "productos", id), { activo: false, eliminadoTexto: fechaHoraTexto(), modificado: serverTimestamp() });
        await registrarMovimiento(id, { tipo: "eliminado", cantidad: 0, motivo: "Movido a papelera" });
        return;
      }
      const b = e.target.closest("button[data-id]");
      if (b) accion(productos.find((x) => x.id === b.dataset.id));
    });
    refrescar = pintar;
    pintar();
  }

  // ---- Productos bajos: existencia menor o igual al mínimo ----
  function panelBajos() {
    panel.innerHTML = `<div class="card"><h3 style="margin-top:0">Productos bajos en inventario</h3>
      <div style="overflow:auto"><table>
        <thead><tr><th>Código</th><th>Descripción</th><th class="num">Existencia</th><th class="num">Mínimo</th><th class="num">Faltan</th></tr></thead>
        <tbody id="tb"></tbody></table></div></div>`;
    const tb = panel.querySelector("#tb");
    refrescar = () => {
      const bajos = productos.filter((p) => p.activo !== false && (p.existencia || 0) <= (p.minimo ?? 3));
      pintarFilas(tb, bajos, (p) => {
        const minimo = p.minimo ?? 3;
        return `<tr><td>${esc(p.codigo || "")}</td><td>${esc(p.descripcion)}</td>
          <td class="num">${p.existencia ?? 0}</td><td class="num">${minimo}</td>
          <td class="num alerta">${Math.max(0, minimo - (p.existencia || 0))}</td></tr>`;
      }, "Ningún producto está bajo el mínimo.", 5);
    };
    tb.addEventListener("repintar", () => refrescar());
    refrescar();
  }

  // ---- Reporte de inventario: totales de costo, venta y ganancia ----
  function panelReporte() {
    panel.innerHTML = `
      <div class="resumen" id="resumen"></div>
      <div class="card" style="display:flex;justify-content:flex-end">
        <button class="btn sec" id="btnExp">Exportar Excel</button>
      </div>
      <div class="card" style="overflow:auto"><table>
        <thead><tr><th>Código</th><th>Descripción</th><th class="num">Costo</th><th class="num">Precio</th>
          <th class="num">Existencia</th><th class="num">Valor costo</th><th class="num">Valor venta</th><th class="num">Ganancia</th></tr></thead>
        <tbody id="tb"></tbody></table></div>`;
    panel.querySelector("#btnExp").addEventListener("click", () => exportarInventario(productos));
    refrescar = () => {
      const activos = productos.filter((p) => p.activo !== false);
      const valorCosto = activos.reduce((s, p) => s + (p.costo || 0) * (p.existencia || 0), 0);
      const valorVenta = activos.reduce((s, p) => s + (p.precio || 0) * (p.existencia || 0), 0);
      const ganancia = valorVenta - valorCosto;
      const margen = valorVenta > 0 ? (ganancia / valorVenta) * 100 : 0;
      panel.querySelector("#resumen").innerHTML = `
        <div class="card metrica"><div>Costo del inventario</div><div class="valor">${formatoCOP(valorCosto)}</div></div>
        <div class="card metrica"><div>Valor a precio de venta</div><div class="valor">${formatoCOP(valorVenta)}</div></div>
        <div class="card metrica"><div>Ganancia potencial</div><div class="valor">${formatoCOP(ganancia)}</div><div>Margen ${margen.toFixed(1)}%</div></div>
        <div class="card metrica"><div>Productos</div><div class="valor">${activos.length}</div></div>`;
      pintarFilas(panel.querySelector("#tb"), activos, (p) => {
        const vc = (p.costo || 0) * (p.existencia || 0);
        const vv = (p.precio || 0) * (p.existencia || 0);
        return `<tr><td>${esc(p.codigo || "")}</td><td>${esc(p.descripcion)}</td>
          <td class="num">${formatoCOP(p.costo)}</td><td class="num">${formatoCOP(p.precio)}</td>
          <td class="num">${p.existencia ?? 0}</td><td class="num">${formatoCOP(vc)}</td>
          <td class="num">${formatoCOP(vv)}</td><td class="num">${formatoCOP(vv - vc)} (${margenPorcentaje(p.precio, p.costo).toFixed(1)}%)</td></tr>`;
      }, "", 8);
    };
    panel.querySelector("#tb").addEventListener("repintar", () => refrescar());
    refrescar();
  }

  // ---- Reporte de movimientos por día y tipo ----
  function panelMovimientos() {
    panel.innerHTML = `
      <div class="card" style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
        <label>Día<input type="date" id="dia" value="${hoyISO()}" /></label>
        <label>Movimiento
          <select id="tipo">
            <option value="">Todos</option><option value="entrada">Entradas</option><option value="salida">Salidas</option>
            <option value="venta">Ventas</option><option value="ajuste">Ajustes</option><option value="eliminado">Eliminados</option>
          </select>
        </label>
      </div>
      <div class="card" style="overflow:auto"><table>
        <thead><tr><th>Fecha y hora</th><th>Producto</th><th>Tipo</th><th class="num">Cant.</th><th class="num">Antes</th><th class="num">Después</th><th>Motivo</th></tr></thead>
        <tbody id="tb"></tbody></table></div>`;
    const dia = panel.querySelector("#dia");
    const tipo = panel.querySelector("#tipo");
    const tb = panel.querySelector("#tb");
    let movs = [];
    const nombres = () => new Map(productos.map((p) => [p.id, p.descripcion]));

    const pintar = () => {
      const nm = nombres();
      const lista = movs.filter((m) => !tipo.value || m.tipo === tipo.value);
      tb.innerHTML = lista.map((m) => `<tr>
        <td>${esc(m.fechaTexto || "")}</td><td>${esc(nm.get(m.productoId) || m.productoId)}</td>
        <td>${m.tipo}</td><td class="num">${m.sentido || ""}${m.cantidad ?? ""}</td>
        <td class="num">${m.existenciaAnterior ?? ""}</td><td class="num">${m.existenciaResultante ?? ""}</td>
        <td>${esc(m.motivo || m.nota || "")}</td></tr>`).join("")
        || `<tr><td colspan="7">Sin movimientos para este día</td></tr>`;
    };
    const suscribir = () => {
      unsubMovs?.();
      unsubMovs = onSnapshot(query(collection(db, "movimientos"), where("dia", "==", dia.value)), (snap) => {
        movs = snap.docs.map((d) => d.data())
          .sort((a, b) => (b.fecha?.toMillis?.() ?? Date.now()) - (a.fecha?.toMillis?.() ?? Date.now()));
        pintar();
      });
    };
    dia.addEventListener("change", suscribir);
    tipo.addEventListener("change", pintar);
    refrescar = pintar;
    suscribir();
  }

  // ---- Kárdex de inventario: historial de un producto ----
  function panelKardex() {
    panel.innerHTML = `
      <div class="card">
        <label>Producto
          <select id="prod"><option value="">Selecciona un producto…</option>
            ${productos.filter((p) => p.activo !== false).map((p) => `<option value="${p.id}">${esc(p.descripcion)}</option>`).join("")}
          </select>
        </label>
      </div>
      <div class="card" id="kx" style="overflow:auto"></div>`;
    const sel = panel.querySelector("#prod");
    const kx = panel.querySelector("#kx");
    let pedido = 0;
    const ver = async (id) => {
      const n = ++pedido;
      if (!id) { kx.innerHTML = ""; return; }
      const p = productos.find((x) => x.id === id);
      const titulo = `<h3 style="margin-top:0">${esc(p?.descripcion || "")}</h3>
        <p>Código ${esc(p?.codigo || "—")} · Existencia actual <strong>${p?.existencia ?? 0}</strong>${p?.activo === false ? " · <span class=\"alerta\">En la papelera</span>" : ""}</p>`;
      kx.innerHTML = `${titulo}Cargando…`;
      let snap;
      try { snap = await getDocs(query(collection(db, "movimientos"), where("productoId", "==", id))); }
      catch { if (n === pedido) kx.innerHTML = `${titulo}<p class="alerta">No se pudieron leer los movimientos. Escanéalo otra vez.</p>`; return; }
      if (n !== pedido) return; // ya escanearon otro
      const movs = snap.docs.map((d) => d.data())
        .sort((a, b) => (b.fecha?.toMillis?.() ?? 0) - (a.fecha?.toMillis?.() ?? 0));
      kx.innerHTML = `${titulo}<table><thead><tr><th>Fecha y hora</th><th>Tipo</th><th class="num">Cant.</th>
        <th class="num">Antes</th><th class="num">Después</th><th class="num">Costo prom.</th><th class="num">Precio</th><th class="num">Ganancia/u</th><th>Motivo</th></tr></thead>
        <tbody>${movs.map((m) => `<tr>
          <td>${esc(m.fechaTexto || "")}</td><td>${m.tipo}</td><td class="num">${m.sentido || ""}${m.cantidad ?? ""}</td>
          <td class="num">${m.existenciaAnterior ?? ""}</td><td class="num">${m.existenciaResultante ?? ""}</td>
          <td class="num">${m.costoPromedio != null ? formatoCOP(m.costoPromedio) : ""}</td>
          <td class="num">${m.precioVenta != null ? formatoCOP(m.precioVenta) : ""}</td>
          <td class="num">${m.precioVenta != null && m.costoPromedio != null ? formatoCOP(gananciaUnitaria(m.precioVenta, m.costoPromedio)) : ""}</td>
          <td>${esc(m.motivo || m.nota || "")}</td></tr>`).join("") || `<tr><td colspan="9">Sin movimientos</td></tr>`}</tbody></table>`;
    };
    sel.addEventListener("change", () => ver(sel.value));
    const elegir = (p) => { sel.value = p.activo !== false ? p.id : ""; ver(p.id); };
    escanearKardex = (codigo) => {
      if (!codigo) return;
      const iguales = productos.filter((x) => mismoCodigo(x.codigo, codigo));
      const p = iguales.find((x) => x.activo !== false) || iguales[0];
      escInv.focus();
      if (p) { ultimoEscaneado = p.id; elegir(p); return; }
      pedido++; sel.value = "";
      kx.innerHTML = `<p class="alerta">No existe un producto con código ${esc(codigo)}.</p>`;
    };
    // Al abrir la pestaña: si acababas de escanear un producto, sale de una vez; el cursor queda listo para escanear
    escInfo.innerHTML = "";
    const previo = productos.find((x) => x.id === ultimoEscaneado);
    if (previo) elegir(previo);
    escInv.focus();
  }

  activar("agregar");
  escInv.focus();
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
