import { formatoCOP, porcionesPago, etiquetaPago } from "./util.js";

// HTML del ticket, con el formato que usaba Eleventa en la tienda (Autoservicio Oikos): letra sin serifa,
// negra y gruesa (en impresora térmica la letra delgada sale gris), tamaño grande, para papel de 80 mm.
// Los datos salen de Configuración > Tienda; si están vacíos se usan los de la tienda.
const OIKOS = { nombre: "AUTOSERVICIO OIKOS", direccion: "CALLE 38 SUR # 72N - 50", nit: "1097970016-1", ticketEncabezado: "RFC0031282AB1" };

function fechaTicket(v) {
  const t = v.creado?.toMillis?.() || v.creadoMs || v.creadoCelular || 0;
  const d = t ? new Date(t) : new Date();
  const dd = String(d.getDate()).padStart(2, "0"), mm = String(d.getMonth() + 1).padStart(2, "0");
  let h = d.getHours(); const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12;
  return `${dd}/${mm}/${d.getFullYear()} ${h}:${String(d.getMinutes()).padStart(2, "0")} ${ap}`;
}

export function htmlTicket(v, cfg = {}) {
  const angosto = cfg.ticketAncho === "58" || cfg.ticketAncho === 58;
  const anchoMM = angosto ? 48 : 72; // área imprimible del rollo de 58 / 80 mm
  const generico = !cfg.nombre || /^mitienda$/i.test(String(cfg.nombre).trim());
  const igual = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  const nombre = generico ? OIKOS.nombre : cfg.nombre;
  const direccion = cfg.direccion || OIKOS.direccion;
  const nit = cfg.nit || OIKOS.nit;
  // El encabezado viejo decía «Autoservicio Oikos» (el nombre): no se repite, va la línea de la tienda
  const encabezado = !cfg.ticketEncabezado || igual(cfg.ticketEncabezado, nombre) ? OIKOS.ticketEncabezado : cfg.ticketEncabezado;
  const logo = cfg.logo ? `<img src="${cfg.logo}" style="max-width:40mm;max-height:22mm;display:block;margin:0 auto 2mm" />` : "";
  const items = v.items || [];
  const articulos = items.reduce((s, i) => s + (Number(i.cantidad) || 0), 0);
  const impuesto = Number(v.impuesto) || 0;
  const pagos = porcionesPago(v);
  const efectivo = !pagos.length || pagos.every((p) => (p.metodo || "efectivo") === "efectivo");
  const pagoCon = v.recibido || v.total || 0;
  const M = (n) => formatoCOP(n).replace(/\s/g, "");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Ticket</title>
    <style>
      @page { size: ${angosto ? 58 : 80}mm auto; margin: 0; }
      * { color: #000 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { width: ${anchoMM}mm; margin: 2mm auto 6mm; font-family: Tahoma, Verdana, "Segoe UI", Arial, sans-serif;
        font-weight: 700; font-size: ${angosto ? 11 : 13}px; line-height: 1.25; text-transform: uppercase; }
      .c { text-align: center } .r { text-align: right }
      .tienda { font-size: ${angosto ? 17 : 21}px; font-weight: 900; letter-spacing: .3px; margin-bottom: 1mm }
      .datos { display: grid; grid-template-columns: auto 1fr; column-gap: 4mm; margin-top: 1mm }
      .datos span:nth-child(even) { text-align: center }
      table { width: 100%; border-collapse: collapse; margin-top: 3mm }
      th { font-weight: 900; text-align: left; padding: 0 0 1mm; font-size: ${angosto ? 10 : 12}px }
      td { padding: 1mm 0 0; vertical-align: top; font-weight: 700; font-size: ${angosto ? 10 : 12}px }
      .raya td { border-top: 3px double #000; padding: 0; height: 1mm }
      .num { text-align: right; white-space: nowrap; padding-left: 1.5mm }
      .cant { width: 7mm }
      .totales { margin-top: 3mm; text-align: right; font-weight: 900; font-size: ${angosto ? 16 : 20}px; line-height: 1.35 }
      .pie { margin-top: 4mm; text-align: center }
    </style></head><body>
    ${logo}
    <div class="c">
      <div class="tienda">${esc(nombre)}</div>
      ${direccion ? `<div>${esc(direccion)}</div>` : ""}
      ${nit && cfg.mostrarNit !== false ? `<div>NIT. ${esc(nit)}</div>` : ""}
      ${cfg.telefono ? `<div>TEL. ${esc(cfg.telefono)}</div>` : ""}
      ${encabezado ? `<div>${esc(encabezado)}</div>` : ""}
      <div style="margin-top:3mm">${esc(fechaTicket(v))}</div>
    </div>
    <div class="datos">
      <span>CAJERO:</span><span>${esc(v.cajero || "")}</span>
      <span>FOLIO:</span><span>${esc(String(v.ticket || String(v.id || "").slice(0, 6)))}</span>
      ${v.clienteNombre ? `<span>CLIENTE:</span><span>${esc(v.clienteNombre)}</span>` : ""}
    </div>
    <table>
      <tr><th class="cant">CANT.</th><th>DESCRIPCION</th><th class="num">PRECIO</th><th class="num">IMPORTE</th></tr>
      <tr class="raya"><td colspan="4"></td></tr>
      ${items.map((i) => `<tr><td class="cant">${esc(String(i.cantidad))}</td><td>${esc(i.descripcion)}</td>
        <td class="num">${M(i.precio || 0)}</td><td class="num">${M(i.importe ?? (i.precio || 0) * (i.cantidad || 0))}</td></tr>`).join("")}
    </table>
    <div style="margin-top:3mm;padding-left:8mm">NO. DE ARTICULOS: ${articulos}</div>
    ${impuesto > 0 ? `<div class="r">${esc(cfg.impuestoNombre || "IVA")} INCLUIDO ${M(impuesto)}</div>` : ""}
    <div class="totales">
      <div>TOTAL: ${M(v.total || 0)}</div>
      ${efectivo
        ? `<div>PAGO CON: ${M(pagoCon)}</div><div>SU CAMBIO: ${M(v.cambio || 0)}</div>`
        : pagos.map((p) => `<div style="font-size:.8em">${esc(etiquetaPago(p))}: ${M(p.monto)}</div>`).join("") + (v.cambio ? `<div>SU CAMBIO: ${M(v.cambio)}</div>` : "")}
    </div>
    <div class="pie">${esc(cfg.pie || "GRACIAS POR SU COMPRA")}</div>
    </body></html>`;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
