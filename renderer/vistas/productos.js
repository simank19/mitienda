import {
  collection, addDoc, doc, getDoc, getDocs, updateDoc, onSnapshot, query, orderBy, where,
  serverTimestamp, runTransaction,
} from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto, sumarDias } from "../util.js";
import { costoPromedio, gananciaUnitaria, margenPorcentaje, redondear2 } from "../costos.js";
import { exportarInventario, importarInventarioDesdeArchivo } from "./excel.js";

export function renderProductos(vista) {
  vista.innerHTML = `
    <h2>Productos</h2>
    <div class="card">
      <form id="form" class="grid-form">
        <label>Código de barras<input name="codigo" autofocus /></label>
        <label>Descripción<input name="descripcion" required /></label>
        <label>Departamento<input name="departamento" placeholder="Ej. Aseo" /></label>
        <label>Costo de compra (COP)<input name="costo" type="number" min="0" step="0.01" value="0" /></label>
        <label>Precio venta (COP)<input name="precio" type="number" min="0" step="1" required /></label>
        <label>Precio mayoreo (COP)<input name="mayoreo" type="number" min="0" step="1" value="0" /></label>
        <label>Existencia inicial<input name="existencia" type="number" min="0" step="1" value="0" /></label>
        <label>Perecedero
          <select name="perecedero"><option value="no">No</option><option value="si">Sí</option></select>
        </label>
        <label>Fecha de vencimiento<input name="vencimiento" type="date" /></label>
        <div style="display:flex;align-items:end"><button class="btn" type="submit">Agregar producto</button></div>
      </form>
      <p id="msg" class="alerta"></p>
      <p id="previa" style="color:var(--suave);margin-bottom:0"></p>
    </div>
    <div class="card" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <input id="buscar" placeholder="Buscar por código o descripción (F10)" style="flex:1;min-width:220px" />
      <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="verPapelera" /> Ver papelera</label>
      <button class="btn sec" id="btnImportar">Importar Excel</button>
      <button class="btn sec" id="btnExportar">Exportar Excel</button>
      <input type="file" id="archivo" accept=".xlsx,.xls,.csv" hidden />
    </div>
    <div class="card" style="overflow:auto">
      <table>
        <thead><tr>
          <th>Código</th><th>Descripción</th><th>Depto.</th>
          <th class="num">Costo prom.</th><th class="num">Precio</th><th class="num">Mayoreo</th>
          <th class="num">Ganancia/u</th><th class="num">Margen</th>
          <th class="num">Existencia</th><th>Vence</th><th>Ingreso</th><th>Acciones</th>
        </tr></thead>
        <tbody id="tbody"></tbody>
      </table>
    </div>
    <dialog id="dlg"></dialog>
    <div class="card" id="panelKardex" hidden></div>`;

  const form = vista.querySelector("#form");
  const msg = vista.querySelector("#msg");
  const previa = vista.querySelector("#previa");
  const tbody = vista.querySelector("#tbody");
  const buscar = vista.querySelector("#buscar");
  const verPapelera = vista.querySelector("#verPapelera");
  const panelKardex = vista.querySelector("#panelKardex");
  const dlg = vista.querySelector("#dlg");
  let productos = [];

  const unsub = onSnapshot(query(collection(db, "productos"), orderBy("descripcion")), (snap) => {
    productos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    pintar();
  });
  window.__unsubVista?.();
  window.__unsubVista = unsub;

  buscar.addEventListener("input", pintar);
  verPapelera.addEventListener("change", pintar);

  // Vista previa de ganancia mientras se escribe el alta.
  form.addEventListener("input", () => {
    const f = new FormData(form);
    const costo = Number(f.get("costo")) || 0;
    const precio = Number(f.get("precio")) || 0;
    previa.textContent = precio
      ? `Ganancia por unidad: ${formatoCOP(gananciaUnitaria(precio, costo))} · margen ${margenPorcentaje(precio, costo).toFixed(1)}%`
      : "";
  });

  function pintar() {
    const t = buscar.value.trim().toLowerCase();
    const hoy = hoyISO();
    const mostrarPapelera = verPapelera.checked;
    const lista = productos.filter((p) => {
      if ((p.activo === false) !== mostrarPapelera) return false;
      return !t || (p.codigo || "").toLowerCase().includes(t) || (p.descripcion || "").toLowerCase().includes(t);
    });
    tbody.innerHTML = lista.map((p) => {
      let badge = "";
      if (p.perecedero && p.vencimiento) {
        if (p.vencimiento < hoy && p.existencia > 0) badge = `<span class="badge vencido">VENCIDO</span>`;
        else if (p.vencimiento <= sumarDias(hoy, 7)) badge = `<span class="badge pronto">pronto</span>`;
      }
      const acciones = p.activo === false
        ? `<button class="btn sec" data-restaurar="${p.id}">Restaurar</button>`
        : `<button class="btn sec" data-agregar="${p.id}">Agregar</button>
           <button class="btn sec" data-ajuste="${p.id}">Ajuste</button>
           <button class="btn sec" data-kardex="${p.id}">Kárdex</button>
           <button class="btn peligro" data-eliminar="${p.id}">Eliminar</button>`;
      return `<tr>
        <td>${esc(p.codigo || "")}</td>
        <td>${esc(p.descripcion)}</td>
        <td>${esc(p.departamento || "")}</td>
        <td class="num">${formatoCOP(p.costo)}</td>
        <td class="num">${formatoCOP(p.precio)}</td>
        <td class="num">${formatoCOP(p.mayoreo)}</td>
        <td class="num">${formatoCOP(gananciaUnitaria(p.precio, p.costo))}</td>
        <td class="num">${margenPorcentaje(p.precio, p.costo).toFixed(1)}%</td>
        <td class="num">${p.existencia ?? 0}</td>
        <td>${p.perecedero ? (p.vencimiento || "—") + " " + badge : "—"}</td>
        <td>${esc(p.ingresoTexto || p.fechaIngreso || "")}</td>
        <td class="fila-acciones">${acciones}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="12">Sin productos</td></tr>`;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    const f = new FormData(form);
    const perecedero = f.get("perecedero") === "si";
    const vencimiento = perecedero ? f.get("vencimiento") : "";
    if (perecedero && !vencimiento) {
      msg.textContent = "Un producto perecedero necesita fecha de vencimiento.";
      return;
    }
    const existencia = Number(f.get("existencia")) || 0;
    const costo = redondear2(f.get("costo"));
    const ref = await addDoc(collection(db, "productos"), {
      codigo: String(f.get("codigo") || "").trim(),
      descripcion: String(f.get("descripcion")).trim(),
      departamento: String(f.get("departamento") || "").trim(),
      costo,
      precio: redondear2(f.get("precio")),
      mayoreo: redondear2(f.get("mayoreo")),
      existencia,
      perecedero,
      vencimiento,
      activo: true,
      fechaIngreso: hoyISO(),
      ingresoTexto: fechaHoraTexto(),
      creado: serverTimestamp(),
    });
    if (existencia > 0) {
      await registrarMovimiento(ref.id, {
        tipo: "entrada", cantidad: existencia, existenciaAnterior: 0, existenciaResultante: existencia,
        costoUnitario: costo, costoPromedio: costo, motivo: "Existencia inicial",
      });
    }
    form.reset();
    previa.textContent = "";
    form.querySelector("[name=codigo]").focus();
  });

  tbody.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    try {
      if (b.dataset.agregar) abrirAgregar(b.dataset.agregar);
      else if (b.dataset.ajuste) abrirAjuste(b.dataset.ajuste);
      else if (b.dataset.kardex) mostrarKardex(b.dataset.kardex);
      else if (b.dataset.eliminar) {
        if (!confirm("¿Mover este producto a la papelera? Podrás restaurarlo después.")) return;
        await updateDoc(doc(db, "productos", b.dataset.eliminar), { activo: false, eliminadoTexto: fechaHoraTexto() });
        await registrarMovimiento(b.dataset.eliminar, { tipo: "eliminado", cantidad: 0, motivo: "Movido a papelera" });
      } else if (b.dataset.restaurar) {
        await updateDoc(doc(db, "productos", b.dataset.restaurar), { activo: true });
        await registrarMovimiento(b.dataset.restaurar, { tipo: "restaurado", cantidad: 0, motivo: "Restaurado desde papelera" });
      }
    } catch (err) {
      alert(err.message);
    }
  });

  // ---- Agregar inventario: entrada con costo de compra y costo promedio ----
  function abrirAgregar(id) {
    const p = productos.find((x) => x.id === id);
    if (!p) return;
    dlg.innerHTML = `
      <form method="dialog" class="card" id="fAgregar" style="min-width:420px">
        <h3 style="margin-top:0">Agregar inventario: ${esc(p.descripcion)}</h3>
        <p>Hay <strong>${p.existencia ?? 0}</strong> · Costo actual ${formatoCOP(p.costo)} · Precio ${formatoCOP(p.precio)}</p>
        <div class="grid-form">
          <label>Cantidad a agregar<input name="cantidad" type="number" min="1" step="1" value="1" required /></label>
          <label>Costo de compra (COP)<input name="costoCompra" type="number" min="0" step="0.01" value="${p.costo ?? 0}" required /></label>
          <label>Precio venta (COP)<input name="precio" type="number" min="0" step="1" value="${p.precio ?? 0}" required /></label>
          <label>Precio mayoreo (COP)<input name="mayoreo" type="number" min="0" step="1" value="${p.mayoreo ?? 0}" /></label>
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
      pv.innerHTML = `Se recibirán <strong>${cant}</strong> de inventario. El nuevo costo promedio será
        <strong>${formatoCOP(nuevoCosto)}</strong>, el precio de venta <strong>${formatoCOP(precio)}</strong>
        y la ganancia por unidad <strong>${formatoCOP(gananciaUnitaria(precio, nuevoCosto))}</strong>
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
      const mayoreo = redondear2(d.get("mayoreo"));
      await runTransaction(db, async (tx) => {
        const ref = doc(db, "productos", id);
        tx.update(ref, { existencia: existAnt + cant, costo: nuevoCosto, precio, mayoreo });
      });
      await registrarMovimiento(id, {
        tipo: "entrada", cantidad: cant, existenciaAnterior: existAnt, existenciaResultante: existAnt + cant,
        costoUnitario: cc, costoPromedio: nuevoCosto, precioVenta: precio,
        motivo: "Compra / agregar inventario",
      });
      dlg.close();
    });
    dlg.showModal();
  }

  // ---- Ajuste: fijar la cantidad nueva con motivo (como "Ajustes" del punto de venta) ----
  function abrirAjuste(id) {
    const p = productos.find((x) => x.id === id);
    if (!p) return;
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
      const ref = doc(db, "productos", id);
      let existAnt = 0;
      let resultante = 0;
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        existAnt = snap.data().existencia || 0;
        resultante = nueva;
        tx.update(ref, { existencia: nueva, costo, precio });
      });
      const diff = resultante - existAnt;
      if (diff !== 0) {
        await registrarMovimiento(id, {
          tipo: "ajuste", cantidad: Math.abs(diff), sentido: diff > 0 ? "+" : "−",
          existenciaAnterior: existAnt, existenciaResultante: resultante,
          costoUnitario: costo, costoPromedio: costo, precioVenta: precio, motivo,
        });
      } else {
        await registrarMovimiento(id, {
          tipo: "ajuste", cantidad: 0, existenciaAnterior: existAnt, existenciaResultante: resultante,
          costoUnitario: costo, costoPromedio: costo, precioVenta: precio, motivo: motivo + " (solo precio/costo)",
        });
      }
      dlg.close();
    });
    dlg.showModal();
  }

  async function mostrarKardex(productoId) {
    const p = productos.find((x) => x.id === productoId);
    panelKardex.hidden = false;
    panelKardex.innerHTML = `<h3 style="margin-top:0">Kárdex: ${esc(p?.descripcion || "")}</h3><p>Cargando…</p>`;
    const snap = await getDocs(query(collection(db, "movimientos"), where("productoId", "==", productoId), orderBy("fecha", "desc")));
    const filas = snap.docs.map((d) => d.data()).map((m) => `<tr>
      <td>${esc(m.fechaTexto || "")}</td>
      <td>${m.tipo}</td>
      <td class="num">${m.sentido || ""}${m.cantidad ?? ""}</td>
      <td class="num">${m.existenciaAnterior ?? ""}</td>
      <td class="num">${m.existenciaResultante ?? ""}</td>
      <td class="num">${m.costoUnitario != null ? formatoCOP(m.costoUnitario) : ""}</td>
      <td class="num">${m.costoPromedio != null ? formatoCOP(m.costoPromedio) : ""}</td>
      <td class="num">${m.precioVenta != null ? formatoCOP(m.precioVenta) : ""}</td>
      <td class="num">${m.precioVenta != null && m.costoPromedio != null ? formatoCOP(gananciaUnitaria(m.precioVenta, m.costoPromedio)) : ""}</td>
      <td>${esc(m.motivo || m.nota || "")}</td>
    </tr>`).join("");
    panelKardex.innerHTML = `
      <h3 style="margin-top:0">Kárdex: ${esc(p?.descripcion || "")}</h3>
      <div style="overflow:auto"><table>
        <thead><tr><th>Fecha y hora</th><th>Tipo</th><th class="num">Cant.</th><th class="num">Antes</th><th class="num">Después</th>
          <th class="num">Costo compra</th><th class="num">Costo prom.</th><th class="num">Precio</th><th class="num">Ganancia/u</th><th>Motivo</th></tr></thead>
        <tbody>${filas || `<tr><td colspan="10">Sin movimientos</td></tr>`}</tbody>
      </table></div>`;
  }

  vista.querySelector("#btnExportar").addEventListener("click", () => exportarInventario(productos));
  vista.querySelector("#btnImportar").addEventListener("click", () => vista.querySelector("#archivo").click());
  vista.querySelector("#archivo").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const n = await importarInventarioDesdeArchivo(file, registrarAlta);
      alert(`Importados ${n} productos.`);
    } catch (err) {
      alert("Error al importar: " + err.message);
    } finally {
      e.target.value = "";
    }
  });
}

// Alta desde importación con existencia inicial.
async function registrarAlta(p) {
  const ref = await addDoc(collection(db, "productos"), {
    ...p,
    activo: true,
    fechaIngreso: hoyISO(),
    ingresoTexto: fechaHoraTexto(),
    creado: serverTimestamp(),
  });
  if (p.existencia > 0) {
    await registrarMovimiento(ref.id, {
      tipo: "entrada", cantidad: p.existencia, existenciaAnterior: 0, existenciaResultante: p.existencia,
      costoUnitario: p.costo, costoPromedio: p.costo, precioVenta: p.precio, motivo: "Importado desde Excel",
    });
  }
}

// Escribe un movimiento con fecha y hora. Cada tipo llena los campos que le correspondan.
export async function registrarMovimiento(productoId, datos) {
  await addDoc(collection(db, "movimientos"), {
    productoId,
    ...datos,
    fecha: serverTimestamp(),
    fechaTexto: fechaHoraTexto(),
  });
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
