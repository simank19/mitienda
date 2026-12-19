import * as XLSX from "xlsx";
import { addDoc, collection, doc, getDocs, onSnapshot, query, where, runTransaction, serverTimestamp, writeBatch } from "../firestore.js";
import { modoLocal } from "../nube.js";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto, porcionesPago, etiquetaPago } from "../util.js";


const esAdmin = () => !window.__cajero || window.__cajero.rol === "admin";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// F7 Entradas y F8 Salidas de efectivo: quedan en la colección caja_movimientos y entran al corte.
export function abrirMovimientoCaja(tipo) {
  const titulo = tipo === "entrada" ? "Entrada de efectivo" : "Salida de efectivo";
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `
    <form method="dialog" class="card" style="min-width:360px">
      <h3 style="margin-top:0">${titulo}</h3>
      <div class="grid-form">
        <label>Monto (COP)<input name="monto" type="number" min="1" step="any" required /></label>
        <label>Concepto<input name="concepto" required placeholder="${tipo === "entrada" ? "Ej. Cambio de billetes" : "Ej. Pago de domicilio"}" /></label>
      </div>
      <p class="alerta" id="err"></p>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
        <button class="btn sec" value="cancel">Cancelar</button>
        <button class="btn" id="ok" type="button">Registrar</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.querySelector("#ok").addEventListener("click", async () => {
    const monto = Math.round(Number(dlg.querySelector("[name=monto]").value) || 0);
    const concepto = dlg.querySelector("[name=concepto]").value.trim();
    if (monto <= 0 || !concepto) { dlg.querySelector("#err").textContent = "Escribe el monto y el concepto."; return; }
    // Sin await: funciona sin internet (queda en cola y se sube al volver la conexión).
    addDoc(collection(db, "caja_movimientos"), {
      tipo, monto, concepto, cajero: window.__cajero?.nombre || "", dia: hoyISO(), fechaTexto: fechaHoraTexto(), creado: serverTimestamp(),
    }).catch(() => {});
    dlg.close();
  });
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}


// La devolución vive en ../devolucion.js para usarla también en el celular.
import { devolverVenta } from "../devolucion.js";
export { devolverVenta };

// Ventas del día y devoluciones: busca por folio o cliente y filtra por día, cajero y crédito.
// Momento de la venta en milisegundos: sirve aunque la venta aún no haya subido (sin hora del servidor)
// y para las de Eleventa (creadoISO) o del celular (creadoCelular). Último recurso: el texto «19/12/26, 8:53:58 a. m.».
export function momentoVenta(v) {
  const t = v.creado?.toMillis?.() || (typeof v.creado === "number" ? v.creado : 0) || v.creadoMs || v.creadoCelular;
  if (t) return t;
  if (v.creadoISO) { const x = Date.parse(v.creadoISO); if (x) return x; }
  const m = String(v.fechaTexto || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])?/i);
  if (m) {
    let h = +m[4] % 12; if (m[7] && m[7].toLowerCase() === "p") h += 12; else if (!m[7]) h = +m[4];
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    return new Date(y, +m[2] - 1, +m[1], h, +m[5], +(m[6] || 0)).getTime();
  }
  return 0;
}
const horaTexto = (ms) => ms ? new Date(ms).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit", second: "2-digit" }) : "";

export function abrirHistorial(imprimir) {
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `
    <div class="card" style="min-width:820px;max-width:95vw">
      <h3 style="margin-top:0">Historial de ventas</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
        <input id="q" placeholder="Folio o nombre del cliente" style="flex:1;min-width:200px" />
        <label>Día<input type="date" id="dia" value="${hoyISO()}" /></label>
        <label>Cajero<select id="cajero"><option value="">Todos</option></select></label>
        <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="soloCred" /> Solo ventas a crédito</label>
      </div>
      <div style="max-height:380px;overflow:auto;margin-top:10px"><table>
        <thead><tr><th>Folio</th><th>Fecha</th><th>Cliente</th><th>Cajero</th><th>Forma</th><th class="num">Total</th><th></th></tr></thead>
        <tbody id="tb"></tbody>
      </table></div>
      <p id="resumen" style="color:var(--suave)"></p>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px">
        ${esAdmin() ? `<button class="btn peligro" id="borrarPrueba" type="button" style="margin-right:auto" hidden></button>` : ""}
        <button class="btn sec" id="cerrar" type="button">Cerrar ventana</button>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  let ventas = [];
  const tb = dlg.querySelector("#tb");
  const q = dlg.querySelector("#q");
  const dia = dlg.querySelector("#dia");
  const cajero = dlg.querySelector("#cajero");
  const soloCred = dlg.querySelector("#soloCred");

  async function cargar() {
    const snap = await getDocs(query(collection(db, "ventas"), where("dia", "==", dia.value)));
    ventas = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .map((v) => ({ ...v, _ms: momentoVenta(v) }))
      .sort((a, b) => b._ms - a._ms); // la más reciente arriba, todas por hora (también las de Eleventa)
    const cajeros = [...new Set(ventas.map((v) => v.cajero).filter(Boolean))];
    cajero.innerHTML = `<option value="">Todos</option>${cajeros.map((c) => `<option>${esc(c)}</option>`).join("")}`;
    pintar();
  }

  // Productos del ticket, debajo de su fila
  const abiertas = new Set();
  function detalle(v) {
    const items = v.items || [];
    const filas = items.map((i) => `<tr><td class="num" style="width:70px">${Number(i.cantidad || 0).toLocaleString("es-CO")}</td><td>${esc(i.descripcion || i.nombre || "")}</td>
      <td class="num">${formatoCOP(i.precio || 0)}</td><td class="num">${formatoCOP(i.importe ?? (i.precio || 0) * (i.cantidad || 0))}</td></tr>`).join("")
      || `<tr><td colspan="4">Este ticket no tiene productos guardados</td></tr>`;
    return `<tr class="detalle-venta"><td colspan="7" style="background:var(--bg-secundario, rgba(0,0,0,.04));padding:6px 12px">
      <table style="width:100%;font-size:14px"><thead><tr><th class="num">Cant.</th><th>Producto</th><th class="num">Precio</th><th class="num">Importe</th></tr></thead><tbody>${filas}</tbody></table>
      ${v.cambio ? `<div style="color:var(--suave);font-size:13px">Pagó con ${formatoCOP(v.recibido || 0)} · cambio ${formatoCOP(v.cambio)}</div>` : ""}</td></tr>`;
  }
  function alternar(id) {
    if (abiertas.has(id)) abiertas.delete(id); else abiertas.add(id);
    pintar();
    tb.querySelector(`tr[data-v="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }
  tb.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    const f = e.target.closest("tr[data-v]");
    if (f) alternar(f.dataset.v);
  });
  tb.addEventListener("keydown", (e) => {
    const f = e.target.closest?.("tr[data-v]");
    if (!f || e.target !== f || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault(); e.stopPropagation();
    alternar(f.dataset.v);
  });

  function pintar() {
    const t = q.value.trim().toLowerCase();
    const lista = ventas.filter((v) => {
      if (cajero.value && v.cajero !== cajero.value) return false;
      if (soloCred.checked && !porcionesPago(v).some((p) => p.metodo === "credito")) return false;
      if (!t) return true;
      return v.id.toLowerCase().includes(t) || v.id.slice(0, 6).toLowerCase() === t.replace("#", "") || (v.clienteNombre || "").toLowerCase().includes(t);
    });
    tb.innerHTML = lista.map((v) => `<tr class="fila-venta" data-v="${v.id}" tabindex="0" style="cursor:pointer" title="Clic o Enter: ver los productos">
      <td>${abiertas.has(v.id) ? "▾" : "▸"} ${v.ticket ? "Ticket " + v.ticket : "#" + v.id.slice(0, 6)}</td><td>${esc(horaTexto(v._ms) || v.fechaTexto || "")}</td><td>${esc(v.clienteNombre || "Público en general")}</td>
      <td>${esc(v.cajero || "—")}</td>
      <td>${porcionesPago(v).map((p) => esc(etiquetaPago(p))).join(" + ")}</td>
      <td class="num">${formatoCOP(v.total)}</td>
      <td class="fila-acciones"><button class="btn sec" data-p="${v.id}">Reimprimir</button>
        ${v.devuelta ? `<span class="badge vencido">DEVUELTA</span>` : `<button class="btn peligro" data-d="${v.id}">Devolver</button>`}
        ${esAdmin() && v.origen !== "eleventa" ? `<button class="btn sec" data-b="${v.id}" title="Borra el ticket sin tocar el inventario">Borrar</button>` : ""}</td></tr>`
      + (abiertas.has(v.id) ? detalle(v) : "")).join("")
      || `<tr><td colspan="7">Sin ventas con estos filtros</td></tr>`;
    dlg.querySelector("#resumen").textContent = `${lista.length} venta(s) · ${formatoCOP(lista.reduce((s, v) => s + (v.total || 0), 0))}`;
    const bp = dlg.querySelector("#borrarPrueba");
    if (bp) {
      const prueba = ventas.filter((v) => v.origen !== "eleventa");
      const hayEleventa = ventas.some((v) => v.origen === "eleventa");
      bp.hidden = !(prueba.length && hayEleventa);
      if (!bp.dataset.confirmar) bp.textContent = `Borrar las ${prueba.length} ventas hechas en mitienda este día (${formatoCOP(prueba.reduce((s, v) => s + (v.total || 0), 0))})`;
    }
  }

  // Borra tickets (las ventas de prueba hechas en mitienda). No toca el inventario: las existencias
  // ya vienen corregidas del respaldo de Eleventa. Dos clics: confirm() no se muestra bien en la app.
  async function borrarVentas(ids, boton, texto) {
    if (boton.dataset.confirmar !== "1") {
      boton.dataset.confirmar = "1";
      boton.textContent = texto;
      setTimeout(() => { if (boton.isConnected) { delete boton.dataset.confirmar; pintar(); } }, 5000);
      return;
    }
    delete boton.dataset.confirmar;
    for (let i = 0; i < ids.length; i += 400) {
      const b = writeBatch(db);
      ids.slice(i, i + 400).forEach((id) => b.delete(doc(db, "ventas", id)));
      if (modoLocal() || !navigator.onLine) b.commit().catch(() => {}); else await b.commit();
    }
    ventas = ventas.filter((v) => !ids.includes(v.id));
    pintar();
  }
  dlg.querySelector("#borrarPrueba")?.addEventListener("click", (e) => {
    const ids = ventas.filter((v) => v.origen !== "eleventa").map((v) => v.id);
    borrarVentas(ids, e.currentTarget, `¿Seguro? Pulsa otra vez para borrar ${ids.length} tickets`);
  });
  tb.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-b]");
    if (b) borrarVentas([b.dataset.b], b, "¿Borrar?");
  });

  q.addEventListener("input", pintar);
  cajero.addEventListener("change", pintar);
  soloCred.addEventListener("change", pintar);
  dia.addEventListener("change", cargar);
  tb.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-p]");
    if (!b) return;
    const v = ventas.find((x) => x.id === b.dataset.p);
    if (v && imprimir) imprimir(v);
  });
  tb.addEventListener("click", async (e) => {
    const d = e.target.closest("button[data-d]");
    if (!d) return;
    try {
      await devolverVenta(ventas.find((x) => x.id === d.dataset.d));
      await cargar();
    } catch (err) {
      alert(err.message);
    }
  });
  dlg.querySelector("#cerrar").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
  cargar();
}

// Exporta ventas (facturas) a Excel: una hoja de encabezados y otra con el detalle de artículos.
export function exportarVentasExcel(ventas, nombre = "facturas") {
  const libro = XLSX.utils.book_new();
  const cab = ventas.map((v) => ({
    Folio: v.id.slice(0, 6), Fecha: v.fechaTexto || "", Día: v.dia || "", Cliente: v.clienteNombre || "Público en general",
    Cajero: v.cajero || "", Forma: porcionesPago(v).map(etiquetaPago).join(" + "), Subtotal: (v.total || 0) - (v.impuesto || 0),
    Impuesto: v.impuesto || 0, Total: v.total || 0, Cambio: v.cambio || 0, Ganancia: v.ganancia || 0,
  }));
  const det = ventas.flatMap((v) => (v.items || []).map((i) => ({
    Folio: v.id.slice(0, 6), Código: i.codigo || "", Descripción: i.descripcion, Departamento: i.departamento || "",
    Cantidad: i.cantidad, "Precio": i.precio, Importe: i.importe,
  })));
  XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(cab), "Facturas");
  XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(det), "Detalle");
  XLSX.writeFile(libro, `${nombre}-${hoyISO()}.xlsx`);
}


// F9 · Pago a proveedor: lo que se toma de la caja menor entra al efectivo y lo que se le paga al proveedor sale.
// Queda en caja_movimientos (para el corte) y en pagos_proveedores (para el reporte por día, mes o año).
export function abrirPagoProveedor() {
  if (document.querySelector("dialog[open]")) return;
  const proveedores = [...new Set([...(window.__config?.proveedores || []), ...JSON.parse(localStorage.getItem("mitienda.proveedores") || "[]")])];
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `
    <form method="dialog" class="card" style="min-width:440px">
      <h3 style="margin-top:0">Pago a proveedor (F9)</h3>
      <div class="grid-form">
        <label style="grid-column:1/-1">Proveedor<input name="proveedor" list="provPago" required placeholder="Nombre del proveedor" />
          <datalist id="provPago">${proveedores.map((p) => `<option value="${esc(p)}"></option>`).join("")}</datalist></label>
        <label style="grid-column:1/-1">¿De dónde sale la plata?<select name="origen">
          <option value="caja">De la caja (el efectivo de la venta del día)</option>
          <option value="menor">De caja menor</option></select></label>
        <label id="lblTomado">Tomé de caja menor (COP)<input name="tomado" type="number" min="0" step="1" placeholder="0" /></label>
        <label>Le pagué (COP)<input name="pagado" type="number" min="1" step="1" required /></label>
        <label style="grid-column:1/-1">Concepto (opcional)<input name="concepto" placeholder="Ej. Gaseosas factura 1234" /></label>
      </div>
      <div class="card" id="resPago" style="margin:12px 0 0;display:grid;gap:4px;font-size:14px"></div>
      <p class="alerta" id="err"></p>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
        <button class="btn sec" value="cancel">Cancelar</button>
        <button class="btn" id="ok" type="button">Guardar (Enter)</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const v = (n) => dlg.querySelector(`[name=${n}]`);
  const num = (n) => Math.round(Number(v(n).value) || 0);
  const res = dlg.querySelector("#resPago");
  const resumen = () => {
    const menor = v("origen").value === "menor";
    dlg.querySelector("#lblTomado").hidden = !menor;
    const t = menor ? num("tomado") : 0, p = num("pagado"), q = t - p;
    res.innerHTML = !menor ? `
      <div style="display:flex;justify-content:space-between"><span>Sale de la caja al proveedor</span><b style="color:var(--alerta)">− ${formatoCOP(p)}</b></div>
      <div style="color:var(--suave)">Se resta del efectivo de la caja (aparece en el corte como salida).</div>` : `
      <div style="display:flex;justify-content:space-between"><span>Entra a la caja</span><b style="color:var(--ok)">+ ${formatoCOP(t)}</b></div>
      <div style="display:flex;justify-content:space-between"><span>Sale al proveedor</span><b style="color:var(--alerta)">− ${formatoCOP(p)}</b></div>
      <div style="display:flex;justify-content:space-between;border-top:1px solid var(--borde);padding-top:4px"><span>Queda en la caja</span><b>${q >= 0 ? "+ " : "− "}${formatoCOP(Math.abs(q))}</b></div>`;
  };
  dlg.addEventListener("input", resumen);
  dlg.addEventListener("change", resumen);
  resumen();
  dlg.querySelector("#ok").addEventListener("click", () => {
    const proveedor = v("proveedor").value.trim();
    const menor = v("origen").value === "menor";
    const tomado = menor ? num("tomado") : 0, pagado = num("pagado");
    const concepto = v("concepto").value.trim();
    if (!proveedor || pagado <= 0) { dlg.querySelector("#err").textContent = "Escribe el proveedor y cuánto le pagaste."; return; }
    const base = { cajero: window.__cajero?.nombre || "", dia: hoyISO(), fechaTexto: fechaHoraTexto(), creado: serverTimestamp() };
    // Sin await: funciona en modo local o sin internet (se sube en la noche)
    if (tomado > 0) addDoc(collection(db, "caja_movimientos"), { ...base, tipo: "entrada", monto: tomado, concepto: `De caja menor para pagar a ${proveedor}`, cajaMenor: true }).catch(() => {});
    addDoc(collection(db, "caja_movimientos"), { ...base, tipo: "salida", monto: pagado, concepto: `Pago a proveedor ${proveedor}${concepto ? ` · ${concepto}` : ""}${menor ? " (caja menor)" : " (de la caja)"}`, pagoProveedor: true }).catch(() => {});
    addDoc(collection(db, "pagos_proveedores"), { ...base, proveedor, origen: menor ? "caja menor" : "caja", tomado, pagado, concepto, mes: hoyISO().slice(0, 7), anio: hoyISO().slice(0, 4) }).catch(() => {});
    try { localStorage.setItem("mitienda.proveedores", JSON.stringify([...new Set([proveedor, ...proveedores])].slice(0, 200))); } catch {}
    dlg.close();
  });
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

// Reporte de pagos a proveedores por día, mes o año.
export function montarPagosProveedores(cont) {
  cont.innerHTML = `
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <h3 style="margin:0;flex:1">Pagos a proveedores</h3>
      <button class="btn sec" data-per="dia">Día</button><button class="btn sec" data-per="mes">Mes</button><button class="btn sec" data-per="anio">Año</button>
      <input type="date" id="ppFecha" value="${hoyISO()}" />
      <button class="btn" id="ppNuevo" type="button"><kbd>F9</kbd> Nuevo pago</button>
    </div>
    <div style="overflow:auto;margin-top:10px"><table>
      <thead><tr><th>Fecha y hora</th><th>Proveedor</th><th>Concepto</th><th>Cajero</th><th class="num">De caja menor</th><th class="num">Pagado</th></tr></thead>
      <tbody id="ppTb"></tbody>
    </table></div>
    <p id="ppTot" style="font-weight:700;margin:8px 0 0"></p>
    <div id="ppProv" style="color:var(--suave);font-size:14px"></div>`;
  let per = "dia";
  let des = null;
  const fecha = cont.querySelector("#ppFecha");
  const cargar = () => {
    des?.();
    const f = fecha.value || hoyISO();
    const [campo, valor] = per === "dia" ? ["dia", f] : per === "mes" ? ["mes", f.slice(0, 7)] : ["anio", f.slice(0, 4)];
    cont.querySelectorAll("[data-per]").forEach((b) => b.classList.toggle("activo", b.dataset.per === per));
    des = onSnapshot(query(collection(db, "pagos_proveedores"), where(campo, "==", valor)), (s) => {
      const l = s.docs.map((d) => d.data()).sort((a, b) => (b.creado?.toMillis?.() ?? Infinity) - (a.creado?.toMillis?.() ?? Infinity));
      cont.querySelector("#ppTb").innerHTML = l.map((p) => `<tr><td>${esc(p.fechaTexto || p.dia)}</td><td>${esc(p.proveedor)}</td><td>${esc(p.concepto || "")}</td><td>${esc(p.cajero || "")}</td>
        <td class="num">${p.tomado ? formatoCOP(p.tomado) : "—"}</td><td class="num">${formatoCOP(p.pagado)}</td></tr>`).join("")
        || `<tr><td colspan="6">Sin pagos a proveedores en este periodo.</td></tr>`;
      const total = l.reduce((x, p) => x + (p.pagado || 0), 0);
      const nombre = per === "dia" ? "del día" : per === "mes" ? "del mes" : "del año";
      cont.querySelector("#ppTot").textContent = `Total pagado ${nombre}: ${formatoCOP(total)} · ${l.length} pago(s)`;
      const porProv = {};
      for (const p of l) porProv[p.proveedor] = (porProv[p.proveedor] || 0) + (p.pagado || 0);
      cont.querySelector("#ppProv").textContent = Object.entries(porProv).sort((a, b) => b[1] - a[1]).map(([k, x]) => `${k}: ${formatoCOP(x)}`).join(" · ");
    }, () => {});
  };
  cont.querySelectorAll("[data-per]").forEach((b) => b.addEventListener("click", () => { per = b.dataset.per; cargar(); }));
  fecha.addEventListener("change", cargar);
  cont.querySelector("#ppNuevo").addEventListener("click", abrirPagoProveedor);
  cargar();
  return () => des?.();
}
