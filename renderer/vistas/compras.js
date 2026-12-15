import { transaccion } from "../tx.js";
import {
  collection, doc, onSnapshot, query, where, serverTimestamp, addDoc,
} from "../firestore.js";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto } from "../util.js";
import { costoPromedio, redondear2 } from "../costos.js";
import { registrarMovimiento } from "./movimientos.js";
import { montarPagosProveedores } from "./caja.js";

export function renderCompras(vista) {
  vista.innerHTML = `
    <h2>Compras y pagos a proveedores</h2>
    <div class="card">
      <form id="form" class="grid-form">
        <label>Proveedor<input name="proveedor" list="listaProveedores" placeholder="Nombre del proveedor" />
          <datalist id="listaProveedores">${(window.__config?.proveedores || []).map((p) => `<option value="${esc(p)}"></option>`).join("")}</datalist></label>
        <label>Producto
          <select name="producto" required><option value="">Selecciona…</option></select>
        </label>
        <label>Cantidad<input name="cantidad" type="number" min="1" step="1" value="1" required /></label>
        <label>Costo unitario (COP)<input name="costo" type="number" min="0" step="0.01" required /></label>
        <label>Factura o remisión<input name="referencia" /></label>
        <div style="display:flex;align-items:end"><button class="btn" type="submit">Registrar compra</button></div>
      </form>
      <p id="msg" class="alerta"></p>
    </div>
    <div class="card" id="pagosProv"></div>
    <div class="card" style="overflow:auto"><h3 style="margin-top:0">Compras de hoy</h3><table>
      <thead><tr><th>Fecha y hora</th><th>Proveedor</th><th>Producto</th><th class="num">Cant.</th><th class="num">Costo</th><th class="num">Total</th></tr></thead>
      <tbody id="tb"></tbody>
    </table></div>`;

  const form = vista.querySelector("#form");
  const msg = vista.querySelector("#msg");
  const selProd = form.querySelector("[name=producto]");
  const tb = vista.querySelector("#tb");
  let productos = [];
  let compras = [];

  const unsubs = [
    onSnapshot(collection(db, "productos"), (snap) => {
      productos = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.activo !== false);
      selProd.innerHTML = `<option value="">Selecciona…</option>` +
        productos.map((p) => `<option value="${p.id}">${esc(p.descripcion)}</option>`).join("");
    }),
    onSnapshot(query(collection(db, "compras"), where("dia", "==", hoyISO())), (snap) => {
      compras = snap.docs.map((d) => d.data());
      tb.innerHTML = compras.map((c) => `<tr>
        <td>${esc(c.fechaTexto || "")}</td><td>${esc(c.proveedor || "")}</td><td>${esc(c.productoNombre || "")}</td>
        <td class="num">${c.cantidad}</td><td class="num">${formatoCOP(c.costoUnitario)}</td><td class="num">${formatoCOP(c.total)}</td></tr>`).join("")
        || `<tr><td colspan="6">Sin compras hoy</td></tr>`;
    }),
  ];
  unsubs.push(montarPagosProveedores(vista.querySelector("#pagosProv")));
  window.__unsubVista?.();
  window.__unsubVista = () => unsubs.forEach((u) => u());

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    const d = new FormData(form);
    const id = d.get("producto");
    const cantidad = Number(d.get("cantidad"));
    const costoUnitario = redondear2(d.get("costo"));
    if (!id || !(cantidad > 0)) {
      msg.textContent = "Selecciona el producto y una cantidad mayor a cero.";
      return;
    }
    const ref = doc(db, "productos", id);
    let existAnt = 0;
    let nuevoCosto = 0;
    let existRes = 0;
    let nombre = "";
    await transaccion(async (tx) => {
      const snap = await tx.get(ref);
      const p = snap.data();
      existAnt = p.existencia || 0;
      nombre = p.descripcion;
      nuevoCosto = redondear2(costoPromedio(existAnt, p.costo || 0, cantidad, costoUnitario));
      existRes = existAnt + cantidad;
      tx.update(ref, { existencia: existRes, costo: nuevoCosto });
    });
    await addDoc(collection(db, "compras"), {
      proveedor: String(d.get("proveedor") || "").trim(),
      referencia: String(d.get("referencia") || "").trim(),
      productoId: id, productoNombre: nombre,
      cantidad, costoUnitario, total: redondear2(cantidad * costoUnitario),
      dia: hoyISO(), fechaTexto: fechaHoraTexto(), creado: serverTimestamp(),
    });
    await registrarMovimiento(id, {
      tipo: "entrada", cantidad, sentido: "+", existenciaAnterior: existAnt, existenciaResultante: existRes,
      costoUnitario, costoPromedio: nuevoCosto, motivo: `Compra a ${String(d.get("proveedor") || "proveedor").trim()}`,
    });
    form.reset();
  });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
