import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO } from "../util.js";

export function renderFacturas(vista) {
  vista.innerHTML = `
    <h2>Facturas (ventas)</h2>
    <div class="card" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
      <label>Día<input type="date" id="dia" value="${hoyISO()}" /></label>
      <span id="resumen" style="color:var(--suave)"></span>
    </div>
    <div class="card" style="overflow:auto"><table>
      <thead><tr><th>Factura</th><th>Fecha y hora</th><th>Cliente</th><th>Forma</th><th class="num">Total</th><th></th></tr></thead>
      <tbody id="tb"></tbody>
    </table></div>
    <div class="card" id="detalle" hidden></div>`;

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
      <td>${v.metodo}${v.medio ? " · " + esc(v.medio) : ""}</td>
      <td class="num">${formatoCOP(v.total)}</td>
      <td class="fila-acciones"><button class="btn sec" data-v="${v.id}">Ver</button>
        <button class="btn sec" data-p="${v.id}">Imprimir</button></td></tr>`).join("")
      || `<tr><td colspan="6">Sin ventas en este día</td></tr>`;
  }

  dia.addEventListener("change", suscribir);
  tb.addEventListener("click", (e) => {
    const ver = e.target.closest("button[data-v]");
    const imp = e.target.closest("button[data-p]");
    if (ver) {
      const v = ventas.find((x) => x.id === ver.dataset.v);
      detalle.hidden = false;
      detalle.innerHTML = detalleHTML(v);
    }
    if (imp) imprimirTicket(ventas.find((x) => x.id === imp.dataset.p));
  });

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
    ${v.metodo === "efectivo" ? " · cambio " + formatoCOP(v.cambio) : ""}</p>`;
}

// Ticket sencillo para impresora térmica o impresora normal.
function imprimirTicket(v) {
  if (!v) return;
  const w = window.open("", "_blank", "width=380,height=600");
  if (!w) return alert("No se pudo abrir la ventana de impresión.");
  w.document.write(`<html><head><title>Ticket</title>
    <style>body{font-family:monospace;width:280px;font-size:12px} td{padding:2px 0}</style></head>
    <body><h3 style="text-align:center">mitienda</h3>
    <p>${esc(v.fechaTexto || "")}<br>Factura #${v.id.slice(0, 6)}</p>
    <table width="100%">${v.items.map((i) => `<tr><td>${esc(i.descripcion)} x${i.cantidad}</td><td align="right">${formatoCOP(i.importe)}</td></tr>`).join("")}</table>
    <hr><p><strong>TOTAL ${formatoCOP(v.total)}</strong><br>${v.metodo}${v.medio ? " " + esc(v.medio) : ""}</p>
    <p style="text-align:center">Gracias por su compra</p></body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
