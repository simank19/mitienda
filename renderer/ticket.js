import { formatoCOP, porcionesPago, etiquetaPago } from "./util.js";

// HTML del ticket según la configuración de la tienda (logo, encabezado, ancho, pie).
export function htmlTicket(v, cfg = {}) {
  const ancho = cfg.ticketAncho === "58" ? 220 : 300;
  const logo = cfg.logo
    ? `<img src="${cfg.logo}" style="max-width:120px;max-height:80px;display:block;margin:0 auto 4px" />`
    : "";
  const impuesto = Number(v.impuesto) || 0;
  return `<html><head><meta charset="utf-8"><title>Ticket</title>
    <style>body{font-family:monospace;width:${ancho}px;font-size:12px;margin:6px}
    table{width:100%;border-collapse:collapse} td{padding:2px 0;vertical-align:top}
    .c{text-align:center} .r{text-align:right}</style></head><body>
    ${logo}
    <div class="c"><strong>${esc(cfg.nombre || "mitienda")}</strong><br>
      ${cfg.mostrarNit && cfg.nit ? `NIT ${esc(cfg.nit)}<br>` : ""}
      ${cfg.direccion ? esc(cfg.direccion) + "<br>" : ""}
      ${cfg.telefono ? "Tel " + esc(cfg.telefono) + "<br>" : ""}
      ${cfg.ticketEncabezado ? esc(cfg.ticketEncabezado) : ""}</div>
    <p>${esc(v.fechaTexto || "")}<br>${v.ticket ? `Ticket #${esc(String(v.ticket))}` : `Factura #${esc(String(v.id || "").slice(0, 6))}`}
      ${v.cajero ? "<br>Cajero: " + esc(v.cajero) : ""}</p>
    <table>${(v.items || []).map((i) => `<tr><td>${esc(i.descripcion)} x${i.cantidad}</td>
      <td class="r">${formatoCOP(i.importe)}</td></tr>`).join("")}</table>
    <hr>
    ${impuesto > 0 ? `<p class="r">${esc(cfg.impuestoNombre || "Impuesto")} incluido ${formatoCOP(impuesto)}</p>` : ""}
    <p><strong>TOTAL ${formatoCOP(v.total)}</strong><br>
      ${porcionesPago(v).map((p) => `${esc(etiquetaPago(p))}: ${formatoCOP(p.monto)}`).join("<br>")}
      ${v.cambio ? `<br>Cambio ${formatoCOP(v.cambio)}` : ""}</p>
    <p class="c">${esc(cfg.pie || "Gracias por su compra")}</p>
    </body></html>`;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
