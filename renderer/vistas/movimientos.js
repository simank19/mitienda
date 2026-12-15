import { transaccion } from "../tx.js";
import { collection, addDoc, doc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto } from "../util.js";
import { costoPromedio, gananciaUnitaria, margenPorcentaje, redondear2 } from "../costos.js";

// Escribe un movimiento (kárdex) con fecha, hora y día.
export async function registrarMovimiento(productoId, datos) {
  await addDoc(collection(db, "movimientos"), {
    productoId,
    ...datos,
    dia: hoyISO(),
    fecha: serverTimestamp(),
    fechaTexto: fechaHoraTexto(),
  });
}

// Diálogo compartido para agregar y ajustar.
function dialogo() {
  let d = document.getElementById("dlgAcc");
  if (!d) {
    d = document.createElement("dialog");
    d.id = "dlgAcc";
    document.body.appendChild(d);
  }
  return d;
}

// Agregar inventario: entrada con costo de compra y costo promedio ponderado.
export function abrirAgregar(p) {
  const dlg = dialogo();
  dlg.innerHTML = `
    <form method="dialog" class="card" id="fAgregar" style="min-width:420px">
      <h3 style="margin-top:0">Agregar inventario: ${esc(p.descripcion)}</h3>
      <p>Hay <strong>${p.existencia ?? 0}</strong> · Costo actual ${formatoCOP(p.costo)} · Precio ${formatoCOP(p.precio)}</p>
      <div class="grid-form">
        <label>Cantidad a agregar<input name="cantidad" type="number" min="1" step="1" value="1" required /></label>
        <label>Costo de compra (COP)<input name="costoCompra" type="number" min="0" step="0.01" value="${p.costo ?? 0}" required /></label>
        <label>Precio venta (COP)<input name="precio" type="number" min="0" step="1" value="${p.precio ?? 0}" required /></label>
      </div>
      <p id="previaAgregar" class="card" style="margin:12px 0"></p>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn sec" value="cancel">Cancelar</button>
        <button class="btn" id="confirmarAgregar" type="button">Agregar a inventario</button>
      </div>
    </form>`;
  const f = dlg.querySelector("#fAgregar");
  const pv = dlg.querySelector("#previaAgregar");
  const recalc = () => {
    const d = new FormData(f);
    const cant = Number(d.get("cantidad")) || 0;
    const cc = Number(d.get("costoCompra")) || 0;
    const precio = Number(d.get("precio")) || 0;
    const nuevoCosto = redondear2(costoPromedio(p.existencia || 0, p.costo || 0, cant, cc));
    pv.innerHTML = `Se recibirán <strong>${cant}</strong>. El nuevo costo promedio será <strong>${formatoCOP(nuevoCosto)}</strong>,
      el precio de venta <strong>${formatoCOP(precio)}</strong> y la ganancia por unidad <strong>${formatoCOP(gananciaUnitaria(precio, nuevoCosto))}</strong>
      (margen ${margenPorcentaje(precio, nuevoCosto).toFixed(1)}%).`;
  };
  f.addEventListener("input", recalc);
  recalc();
  f.querySelector("#confirmarAgregar").addEventListener("click", async () => {
    const d = new FormData(f);
    const cant = Number(d.get("cantidad"));
    const cc = redondear2(d.get("costoCompra"));
    if (!(cant > 0)) return alert("La cantidad debe ser mayor a cero.");
    const existAnt = p.existencia || 0;
    const nuevoCosto = redondear2(costoPromedio(existAnt, p.costo || 0, cant, cc));
    const precio = redondear2(d.get("precio"));
    await transaccion(async (tx) => {
      tx.update(doc(db, "productos", p.id), { existencia: existAnt + cant, costo: nuevoCosto, precio, modificado: serverTimestamp() });
    });
    await registrarMovimiento(p.id, {
      tipo: "entrada", cantidad: cant, sentido: "+", existenciaAnterior: existAnt, existenciaResultante: existAnt + cant,
      costoUnitario: cc, costoPromedio: nuevoCosto, precioVenta: precio, motivo: "Compra / agregar inventario",
    });
    dlg.close();
  });
  dlg.showModal();
}

// Ajuste: fijar la cantidad nueva con motivo obligatorio.
export function abrirAjuste(p) {
  const dlg = dialogo();
  dlg.innerHTML = `
    <form method="dialog" class="card" id="fAjuste" style="min-width:420px">
      <h3 style="margin-top:0">Ajustar inventario: ${esc(p.descripcion)}</h3>
      <p>Cantidad actual: <strong>${p.existencia ?? 0}</strong></p>
      <div class="grid-form">
        <label>Nueva cantidad<input name="nueva" type="number" min="0" step="1" value="${p.existencia ?? 0}" required /></label>
        <label>Costo (COP)<input name="costo" type="number" min="0" step="0.01" value="${p.costo ?? 0}" /></label>
        <label>Precio venta (COP)<input name="precio" type="number" min="0" step="1" value="${p.precio ?? 0}" /></label>
        <label>Motivo del ajuste<input name="motivo" required placeholder="Ej. Conteo físico, merma, daño" /></label>
      </div>
      <p id="previaAjuste" class="card" style="margin:12px 0"></p>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn sec" value="cancel">Cancelar</button>
        <button class="btn" id="confirmarAjuste" type="button">Realizar ajuste</button>
      </div>
    </form>`;
  const f = dlg.querySelector("#fAjuste");
  const pv = dlg.querySelector("#previaAjuste");
  const recalc = () => {
    const d = new FormData(f);
    const diff = (Number(d.get("nueva")) || 0) - (p.existencia || 0);
    const precio = Number(d.get("precio")) || 0;
    const costo = Number(d.get("costo")) || 0;
    const accion = diff > 0 ? `una entrada de ${diff}` : diff < 0 ? `una salida de ${-diff}` : "ningún cambio en cantidad";
    pv.innerHTML = `Se realizará ${accion}. Ganancia por unidad: <strong>${formatoCOP(gananciaUnitaria(precio, costo))}</strong>
      (margen ${margenPorcentaje(precio, costo).toFixed(1)}%).`;
  };
  f.addEventListener("input", recalc);
  recalc();
  f.querySelector("#confirmarAjuste").addEventListener("click", async () => {
    const d = new FormData(f);
    const motivo = String(d.get("motivo") || "").trim();
    if (!motivo) return alert("El ajuste necesita un motivo.");
    const nueva = Number(d.get("nueva"));
    const costo = redondear2(d.get("costo"));
    const precio = redondear2(d.get("precio"));
    const ref = doc(db, "productos", p.id);
    let existAnt = 0;
    await transaccion(async (tx) => {
      const snap = await tx.get(ref);
      existAnt = snap.data().existencia || 0;
      tx.update(ref, { existencia: nueva, costo, precio, modificado: serverTimestamp() });
    });
    const diff = nueva - existAnt;
    await registrarMovimiento(p.id, {
      tipo: "ajuste",
      cantidad: Math.abs(diff),
      sentido: diff > 0 ? "+" : diff < 0 ? "−" : "",
      existenciaAnterior: existAnt,
      existenciaResultante: nueva,
      costoUnitario: costo,
      costoPromedio: costo,
      precioVenta: precio,
      motivo: diff === 0 ? `${motivo} (solo precio o costo)` : motivo,
    });
    dlg.close();
  });
  dlg.showModal();
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
