import * as XLSX from "xlsx";
import { addDoc, collection, doc, getDocs, query, where, runTransaction, serverTimestamp, writeBatch } from "firebase/firestore";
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
        <label>Monto (COP)<input name="monto" type="number" min="1" step="1" required /></label>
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
      .sort((a, b) => (b.creado?.toMillis?.() ?? 0) - (a.creado?.toMillis?.() ?? 0));
    const cajeros = [...new Set(ventas.map((v) => v.cajero).filter(Boolean))];
    cajero.innerHTML = `<option value="">Todos</option>${cajeros.map((c) => `<option>${esc(c)}</option>`).join("")}`;
    pintar();
  }

  function pintar() {
    const t = q.value.trim().toLowerCase();
    const lista = ventas.filter((v) => {
      if (cajero.value && v.cajero !== cajero.value) return false;
      if (soloCred.checked && !porcionesPago(v).some((p) => p.metodo === "credito")) return false;
      if (!t) return true;
      return v.id.toLowerCase().includes(t) || v.id.slice(0, 6).toLowerCase() === t.replace("#", "") || (v.clienteNombre || "").toLowerCase().includes(t);
    });
    tb.innerHTML = lista.map((v) => `<tr>
      <td>#${v.id.slice(0, 6)}</td><td>${esc(v.fechaTexto || "")}</td><td>${esc(v.clienteNombre || "Público en general")}</td>
      <td>${esc(v.cajero || "—")}</td>
      <td>${porcionesPago(v).map((p) => esc(etiquetaPago(p))).join(" + ")}</td>
      <td class="num">${formatoCOP(v.total)}</td>
      <td class="fila-acciones"><button class="btn sec" data-p="${v.id}">Reimprimir</button>
        ${v.devuelta ? `<span class="badge vencido">DEVUELTA</span>` : `<button class="btn peligro" data-d="${v.id}">Devolver</button>`}
        ${esAdmin() && v.origen !== "eleventa" ? `<button class="btn sec" data-b="${v.id}" title="Borra el ticket sin tocar el inventario">Borrar</button>` : ""}</td></tr>`).join("")
      || `<tr><td colspan="7">Sin ventas con estos filtros</td></tr>`;
    dlg.querySelector("#resumen").textContent = `${lista.length} venta(s) · ${formatoCOP(lista.reduce((s, v) => s + (v.total || 0), 0))}`;
    const bp = dlg.querySelector("#borrarPrueba");
    if (bp) {
      const prueba = ventas.filter((v) => v.origen !== "eleventa");
      const hayEleventa = ventas.some((v) => v.origen === "eleventa");
      bp.hidden = !(prueba.length && hayEleventa);
      if (!bp.dataset.confirmar) bp.textContent = `Borrar las ${prueba.length} ventas de prueba de este día (${formatoCOP(prueba.reduce((s, v) => s + (v.total || 0), 0))})`;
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

