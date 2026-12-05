import { collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, porcionesPago, etiquetaPago } from "../util.js";
import { htmlTicket } from "../ticket.js";
import { exportarVentasExcel } from "./caja.js";
import { emitirFactura, construirDocumento, problemasDocumento } from "../facturacion/index.js";

export function renderFacturas(vista) {
  vista.innerHTML = `
    <h2>Facturación</h2>
    <div class="card" style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn" data-tab="ventas">Facturas por ventas</button>
      <button class="btn sec" data-tab="globales">Facturas globales</button>
      <button class="btn sec" data-tab="clientes">Clientes de facturación</button>
    </div>
    <div id="tabGlobales" hidden class="card"></div>
    <div id="tabClientes" hidden class="card" style="overflow:auto"></div>
    <div id="tabVentas">
    <div class="card" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
      <label>Día<input type="date" id="dia" value="${hoyISO()}" /></label>
      <span id="resumen" style="color:var(--suave)"></span>
      <span style="flex:1"></span>
      <button class="btn sec" id="exportar">Exportar a Excel</button>
    </div>
    <div class="card" style="overflow:auto"><table>
      <thead><tr><th>Factura</th><th>Fecha y hora</th><th>Cliente</th><th>Cajero</th><th>Forma</th><th class="num">Total</th><th></th></tr></thead>
      <tbody id="tb"></tbody>
    </table></div>
    <div class="card" id="detalle" hidden></div>
    </div>`;

  const dia = vista.querySelector("#dia");
  const tb = vista.querySelector("#tb");
  const resumen = vista.querySelector("#resumen");
  const detalle = vista.querySelector("#detalle");
  let ventas = [];
  let unsub = null;

  const suscribir = () => {
    unsub?.();
    unsub = onSnapshot(query(collection(db, "ventas"), where("dia", "==", dia.value)), (snap) => {
      ventas = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.creado?.toMillis?.() ?? Date.now()) - (a.creado?.toMillis?.() ?? Date.now()));
      pintar();
    });
  };

  function pintar() {
    const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
    resumen.textContent = `${ventas.length} factura(s) · ${formatoCOP(total)}`;
    tb.innerHTML = ventas.map((v) => `<tr>
      <td>#${v.id.slice(0, 6)}</td><td>${esc(v.fechaTexto || "")}</td><td>${esc(v.clienteNombre || "—")}</td>
      <td>${esc(v.cajero || "—")}</td>
      <td>${v.metodo}${v.medio ? " · " + esc(v.medio) : ""}</td>
      <td class="num">${formatoCOP(v.total)}</td>
      <td class="fila-acciones"><button class="btn sec" data-v="${v.id}">Ver</button>
        <button class="btn sec" data-p="${v.id}">Imprimir</button></td></tr>`).join("")
      || `<tr><td colspan="7">Sin ventas en este día</td></tr>`;
  }

  dia.addEventListener("change", suscribir);
  vista.querySelector("#exportar").addEventListener("click", () => exportarVentasExcel(ventas, "facturas"));
  tb.addEventListener("click", (e) => {
    const ver = e.target.closest("button[data-v]");
    const imp = e.target.closest("button[data-p]");
    if (ver) {
      const v = ventas.find((x) => x.id === ver.dataset.v);
      detalle.hidden = false;
      detalle.innerHTML = detalleHTML(v);
      estadoFE(v);
    }
    if (imp) imprimirTicket(ventas.find((x) => x.id === imp.dataset.p));
  });

  detalle.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-fe]");
    if (b) emitirFE(ventas.find((x) => x.id === b.dataset.fe));
  });

  // Muestra si la venta ya tiene factura electrónica emitida o el botón para emitirla.
  async function estadoFE(v) {
    const el = detalle.querySelector("#estadoFE");
    if (!el || !v) return;
    let emitida = null;
    try {
      const snap = await getDoc(doc(db, "facturasElectronicas", v.id));
      emitida = snap.exists() ? snap.data() : null;
    } catch (_) { /* sin datos en caché: se muestra el botón */ }
    el.innerHTML = emitida
      ? `Factura electrónica emitida: <strong>${esc(emitida.numero || "")}</strong> · CUFE ${esc((emitida.cufe || "").slice(0, 12))}…`
      : `<button class="btn sec" data-fe="${v.id}">Emitir factura electrónica</button>`;
  }

  // Arma el documento, lo valida y lo envía al proveedor configurado (si hay uno).
  async function emitirFE(v) {
    if (!v) return;
    const cfg = window.__config || {};
    try {
      const cliente = v.clienteId ? (await getDoc(doc(db, "clientes", v.clienteId))).data() ?? null : null;
      const documento = construirDocumento(v, cfg, cliente, "");
      const problemas = problemasDocumento(documento);
      if (problemas.length) return alert(problemas.join("\n"));
      const res = await emitirFactura(documento, cfg);
      await setDoc(doc(db, "facturasElectronicas", v.id), {
        ventaId: v.id, numero: res.numero || "", cufe: res.cufe || "", urlPdf: res.urlPdf || "",
        total: documento.totales.total, emitida: serverTimestamp(),
      });
      alert(`Factura electrónica ${res.numero || ""} emitida.`);
      estadoFE(v);
    } catch (err) {
      alert(err.message);
    }
  }

  // Pestañas de Facturación.
  vista.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    vista.querySelectorAll("[data-tab]").forEach((x) => { x.className = x === b ? "btn" : "btn sec"; });
    vista.querySelector("#tabVentas").hidden = b.dataset.tab !== "ventas";
    vista.querySelector("#tabGlobales").hidden = b.dataset.tab !== "globales";
    vista.querySelector("#tabClientes").hidden = b.dataset.tab !== "clientes";
    if (b.dataset.tab === "globales") pintarGlobales();
    if (b.dataset.tab === "clientes") cargarClientesFact();
  }));

  // Facturas globales: las ventas del día sin cliente se agrupan en una sola factura global.
  function pintarGlobales() {
    const sinCliente = ventas.filter((v) => !v.clienteId && !v.devuelta);
    const total = sinCliente.reduce((s, v) => s + (v.total || 0), 0);
    const impuesto = sinCliente.reduce((s, v) => s + (v.impuesto || 0), 0);
    const formas = {};
    sinCliente.forEach((v) => porcionesPago(v).forEach((p) => { const k = etiquetaPago(p); formas[k] = (formas[k] || 0) + p.monto; }));
    vista.querySelector("#tabGlobales").innerHTML = `
      <h3 style="margin-top:0">Factura global · ${esc(dia.value)}</h3>
      <p style="color:var(--suave);font-size:13px">Agrupa las ventas del día sin cliente identificado (${sinCliente.length} ventas). La factura electrónica ante la DIAN requiere un proveedor tecnológico; esta pantalla es el resumen interno.</p>
      <table><thead><tr><th>Forma de pago</th><th class="num">Total</th></tr></thead><tbody>
        ${Object.entries(formas).map(([k, t]) => `<tr><td>${esc(k)}</td><td class="num">${formatoCOP(t)}</td></tr>`).join("") || `<tr><td colspan="2">Sin ventas sin cliente</td></tr>`}
      </tbody></table>
      <p><strong>Total global: ${formatoCOP(total)}</strong> · impuesto incluido ${formatoCOP(impuesto)}</p>`;
  }

  // Clientes de facturación: datos que pide la factura (cédula o NIT, dirección, correo).
  async function cargarClientesFact() {
    const snap = await getDocs(collection(db, "clientes"));
    const lista = snap.docs.map((d) => d.data()).sort((a, b) => (a.nombre || "").localeCompare(b.nombre || ""));
    vista.querySelector("#tabClientes").innerHTML = `
      <h3 style="margin-top:0">Clientes de facturación</h3>
      <table><thead><tr><th>Nombre</th><th>Cédula / NIT</th><th>Dirección</th><th>Ciudad</th><th>Correo</th></tr></thead><tbody>
        ${lista.map((c) => `<tr><td>${esc(c.nombre)}</td><td>${esc(c.documento || "")}</td><td>${esc(c.domicilio1 || c.direccion || "")}</td><td>${esc(c.municipio || "")}</td><td>${esc(c.correo || "")}</td></tr>`).join("")
          || `<tr><td colspan="5">Aún no hay clientes</td></tr>`}
      </tbody></table>`;
  }

  window.__unsubVista?.();
  window.__unsubVista = () => unsub?.();
  suscribir();
}

function detalleHTML(v) {
  if (!v) return "";
  return `<h3 style="margin-top:0">Factura #${v.id.slice(0, 6)} · ${esc(v.fechaTexto || "")}</h3>
    <table><thead><tr><th>Código</th><th>Descripción</th><th class="num">Precio</th><th class="num">Cant.</th><th class="num">Importe</th></tr></thead><tbody>
    ${v.items.map((i) => `<tr><td>${esc(i.codigo)}</td><td>${esc(i.descripcion)}</td>
      <td class="num">${formatoCOP(i.precio)}</td><td class="num">${i.cantidad}</td><td class="num">${formatoCOP(i.importe)}</td></tr>`).join("")}
    </tbody></table>
    <p><strong>Total: ${formatoCOP(v.total)}</strong> · ${v.metodo}${v.medio ? " (" + esc(v.medio) + ")" : ""}${v.referencia ? " · ref. " + esc(v.referencia) : ""}
    ${v.metodo === "efectivo" ? " · cambio " + formatoCOP(v.cambio) : ""}${v.impuesto ? " · impuesto incluido " + formatoCOP(v.impuesto) : ""}</p>
    <p id="estadoFE" style="margin-bottom:0"></p>`;
}

// Usa la impresora configurada (sin ventana de diálogo) o, si no hay, el diálogo de impresión.
async function imprimirTicket(v) {
  if (!v) return;
  const cfg = window.__config || {};
  const html = htmlTicket(v, cfg);
  if (window.mitienda?.impresion) {
    try {
      await window.mitienda.impresion.imprimir(html, cfg.impresora || "", cfg.ticketAncho || "80");
    } catch (err) {
      alert("No se pudo imprimir: " + err.message);
    }
    return;
  }
  const w = window.open("", "_blank", "width=380,height=600");
  if (!w) return alert("No se pudo abrir la ventana de impresión.");
  w.document.write(html);
  w.document.close();
  w.focus();
  w.print();
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
