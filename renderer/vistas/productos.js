import {
  collection, addDoc, doc, updateDoc, getDocs, onSnapshot, query, orderBy, where, serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto, sumarDias } from "../util.js";
import { costoPromedio, gananciaUnitaria, margenPorcentaje, redondear2 } from "../costos.js";
import { exportarInventario, importarInventarioDesdeArchivo } from "./excel.js";
import { registrarMovimiento, abrirAgregar, abrirAjuste } from "./movimientos.js";

export function renderProductos(vista) {
  vista.innerHTML = `
    <h2>Productos</h2>
    <div class="card">
      <form id="form" class="grid-form">
        <label>Código de barras<input name="codigo" autofocus /></label>
        <label>Descripción<input name="descripcion" required /></label>
        <label>Departamento<input name="departamento" placeholder="Ej. Aseo" /></label>
        <label>Unidad<select name="unidad">${(window.__config?.unidades || ["Pieza", "Kg", "Litro", "Caja", "Paquete"]).map((u) => `<option>${u}</option>`).join("")}</select></label>
        <label>Costo de compra (COP)<input name="costo" type="number" min="0" step="0.01" value="0" /></label>
        <label>Precio venta (COP)<input name="precio" type="number" min="0" step="1" required /></label>
        <label>Inventario mínimo<input name="minimo" type="number" min="0" step="1" value="3" /></label>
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
          <th class="num">Costo</th><th class="num">Precio</th>
          <th class="num">Ganancia/u</th><th class="num">Margen</th>
          <th class="num">Existencia</th><th class="num">Mín.</th>
          <th>Vence</th><th>Ingreso</th><th>Acciones</th>
        </tr></thead>
        <tbody id="tbody"></tbody>
      </table>
    </div>
    <div class="card" id="panelKardex" hidden></div>`;

  const form = vista.querySelector("#form");
  const msg = vista.querySelector("#msg");
  const previa = vista.querySelector("#previa");
  const tbody = vista.querySelector("#tbody");
  const buscar = vista.querySelector("#buscar");
  const verPapelera = vista.querySelector("#verPapelera");
  const panelKardex = vista.querySelector("#panelKardex");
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
        <td class="num">${formatoCOP(gananciaUnitaria(p.precio, p.costo))}</td>
        <td class="num">${margenPorcentaje(p.precio, p.costo).toFixed(1)}%</td>
        <td class="num">${p.existencia ?? 0}</td>
        <td class="num">${p.minimo ?? 3}</td>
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
    const precio = redondear2(f.get("precio"));
    const ref = await addDoc(collection(db, "productos"), {
      codigo: String(f.get("codigo") || "").trim(),
      descripcion: String(f.get("descripcion")).trim(),
      departamento: String(f.get("departamento") || "").trim(),
      unidad: String(f.get("unidad") || "Pieza"),
      costo,
      precio,
      minimo: Number(f.get("minimo")) || 0,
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
        tipo: "entrada", cantidad: existencia, sentido: "+", existenciaAnterior: 0, existenciaResultante: existencia,
        costoUnitario: costo, costoPromedio: costo, precioVenta: precio, motivo: "Existencia inicial",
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
      if (b.dataset.agregar) abrirAgregar(productos.find((x) => x.id === b.dataset.agregar));
      else if (b.dataset.ajuste) abrirAjuste(productos.find((x) => x.id === b.dataset.ajuste));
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

  async function mostrarKardex(productoId) {
    const p = productos.find((x) => x.id === productoId);
    panelKardex.hidden = false;
    panelKardex.innerHTML = `<h3 style="margin-top:0">Kárdex: ${esc(p?.descripcion || "")}</h3><p>Cargando…</p>`;
    // Se ordena en la app para no requerir índices compuestos en Firestore.
    const snap = await getDocs(query(collection(db, "movimientos"), where("productoId", "==", productoId)));
    const movs = snap.docs.map((d) => d.data()).sort((a, b) => (b.fecha?.toMillis?.() ?? 0) - (a.fecha?.toMillis?.() ?? 0));
    const filas = movs.map((m) => `<tr>
      <td>${esc(m.fechaTexto || "")}</td>
      <td>${m.tipo}</td>
      <td class="num">${m.sentido || ""}${m.cantidad ?? ""}</td>
      <td class="num">${m.existenciaAnterior ?? ""}</td>
      <td class="num">${m.existenciaResultante ?? ""}</td>
      <td class="num">${m.costoUnitario != null ? formatoCOP(m.costoUnitario) : ""}</td>
      <td class="num">${m.costoPromedio != null ? formatoCOP(m.costoPromedio) : ""}</td>
      <td class="num">${m.precioVenta != null ? formatoCOP(m.precioVenta) : ""}</td>
      <td>${esc(m.motivo || m.nota || "")}</td>
    </tr>`).join("");
    panelKardex.innerHTML = `
      <h3 style="margin-top:0">Kárdex: ${esc(p?.descripcion || "")}</h3>
      <div style="overflow:auto"><table>
        <thead><tr><th>Fecha y hora</th><th>Tipo</th><th class="num">Cant.</th><th class="num">Antes</th><th class="num">Después</th>
          <th class="num">Costo compra</th><th class="num">Costo prom.</th><th class="num">Precio</th><th>Motivo</th></tr></thead>
        <tbody>${filas || `<tr><td colspan="9">Sin movimientos</td></tr>`}</tbody>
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
      tipo: "entrada", cantidad: p.existencia, sentido: "+", existenciaAnterior: 0, existenciaResultante: p.existencia,
      costoUnitario: p.costo, costoPromedio: p.costo, precioVenta: p.precio, motivo: "Importado desde Excel",
    });
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
