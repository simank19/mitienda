import {
  collection, addDoc, doc, updateDoc, deleteDoc, getDocs, onSnapshot, query, orderBy, where, serverTimestamp,
} from "../firestore.js";
import { db } from "../firebase.js";
import { TIPOS_PROMO, promoVigente, reglaPromo } from "../promos.js";
import { formatoCOP, hoyISO, fechaHoraTexto, sumarDias, pintarFilas, mismoCodigo, limpiarCodigo } from "../util.js";
import { costoPromedio, gananciaUnitaria, margenPorcentaje, redondear2 } from "../costos.js";
import { exportarInventario, importarInventarioDesdeArchivo } from "./excel.js";
import { registrarMovimiento, abrirAgregar, abrirAjuste } from "./movimientos.js";

export function renderProductos(vista) {
  vista.innerHTML = `
    <h2>Productos</h2>
    <div class="card">
      <form id="form" class="grid-form" novalidate>
        <label>Código de barras<input name="codigo" autofocus /></label>
        <label>Descripción<input name="descripcion" required /></label>
        <label>Se vende
          <select name="tipoVenta"><option value="unidad">Por Unidad/Pza</option><option value="granel">A Granel (usa decimales)</option><option value="paquete">Como paquete (kit)</option></select>
        </label>
        <label>Precio costo (COP)<input name="costo" type="number" min="0" step="any" value="0" /></label>
        <label>Ganancia (%)<input name="ganancia" type="number" min="0" step="any" value="20" /></label>
        <label>Precio venta (COP)<input name="precio" type="number" min="0" step="any" required /></label>
        <label>Precio mayoreo (COP)<input name="precioMayoreo" type="number" min="0" step="any" value="0" /></label>
        <label>Departamento<select name="departamento">${(window.__config?.departamentos || ["Sin Departamento"]).map((d) => `<option>${esc(d)}</option>`).join("")}</select></label>
        <label>Unidad<select name="unidad">${(window.__config?.unidades || ["Pieza", "Kg", "Litro", "Caja", "Paquete"]).map((u) => `<option>${u}</option>`).join("")}</select></label>
        <label class="fila-ancha"><span><input type="checkbox" name="usaInventario" checked /> Este producto SÍ utiliza inventario.</span></label>
        <label>Hay (existencia)<input name="existencia" type="number" min="0" step="1" value="0" /></label>
        <label>Mínimo<input name="minimo" type="number" min="0" step="1" value="0" /></label>
        <label>Máximo<input name="maximo" type="number" min="0" step="1" value="0" /></label>
        <label>Perecedero
          <select name="perecedero"><option value="no">No</option><option value="si">Sí</option></select>
        </label>
        <label>Fecha de vencimiento<input name="vencimiento" type="date" /></label>
        <div style="display:flex;align-items:end;gap:8px">
          <button class="btn" type="submit" id="btnGuardarProd">Guardar producto</button>
          <button class="btn sec" type="button" id="cancelarEdicion" hidden>Cancelar edición</button>
        </div>
      </form>
      <p id="msg" class="alerta"></p>
      <p id="previa" style="color:var(--suave);margin-bottom:0"></p>
    </div>
    <div class="card" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <input id="buscar" placeholder="Buscar por código o descripción (F10)" style="flex:1;min-width:220px" />
      <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="verPapelera" /> Ver papelera</label>
      <button class="btn sec" id="btnCatalogo">Catálogo</button>
      <button class="btn sec" id="btnPeriodo">Ventas por periodo</button>
      <button class="btn sec" id="btnPromo">Promociones</button>
      <button class="btn sec" id="btnDeptos">Departamentos</button>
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
    <div class="card" id="panelKardex" hidden></div>
    <div class="card" id="panelExtra" hidden></div>`;

  const form = vista.querySelector("#form");
  const msg = vista.querySelector("#msg");
  const previa = vista.querySelector("#previa");
  const tbody = vista.querySelector("#tbody");
  const buscar = vista.querySelector("#buscar");
  const verPapelera = vista.querySelector("#verPapelera");
  const panelKardex = vista.querySelector("#panelKardex");
  let productos = [];
  let editandoId = null;

  // Misma consulta que la escucha general (sin orderBy) para no volver a leer todos los productos; se ordena aquí.
  const unsub = onSnapshot(collection(db, "productos"), (snap) => {
    productos = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.descripcion || "").localeCompare(String(b.descripcion || ""), "es"));
    pintar();
  });
  window.__unsubVista?.();
  window.__unsubVista = unsub;

  buscar.addEventListener("input", () => { tbody.dataset.limite = ""; pintar(); });
  verPapelera.addEventListener("change", () => { tbody.dataset.limite = ""; pintar(); });
  tbody.addEventListener("repintar", () => pintar());

  // Vista previa de ganancia mientras se escribe el alta.
  // Ganancia % y costo calculan el precio de venta; el precio también puede escribirse a mano.
  form.addEventListener("input", (e) => {
    const f = new FormData(form);
    const costo = Number(f.get("costo")) || 0;
    if (e.target.name === "costo" || e.target.name === "ganancia") {
      const g = Number(f.get("ganancia")) || 0;
      // Precio en pesos enteros (antes quedaba con decimales, p. ej. 7844,4, y el formulario no se guardaba)
      form.querySelector("[name=precio]").value = Math.round(costo * (1 + g / 100));
    }
    const precio = Number(form.querySelector("[name=precio]").value) || 0;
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
      const tc = limpiarCodigo(t);
      return !t || (tc && limpiarCodigo(p.codigo).includes(tc)) || (p.codigo || "").toLowerCase().includes(t) || (p.descripcion || "").toLowerCase().includes(t);
    });
    pintarFilas(tbody, lista, (p) => {
      let badge = "";
      if (p.perecedero && p.vencimiento) {
        if (p.vencimiento < hoy && p.existencia > 0) badge = `<span class="badge vencido">VENCIDO</span>`;
        else if (p.vencimiento <= sumarDias(hoy, 7)) badge = `<span class="badge pronto">pronto</span>`;
      }
      const acciones = p.activo === false
        ? `<button class="btn sec" data-restaurar="${p.id}">Restaurar</button>`
        : `<button class="btn sec" data-modificar="${p.id}">Modificar</button>
           <button class="btn sec" data-agregar="${p.id}">Agregar</button>
           <button class="btn sec" data-ajuste="${p.id}">Ajuste</button>
           <button class="btn sec" data-kardex="${p.id}">Kárdex</button>
           <button class="btn peligro" data-eliminar="${p.id}">Eliminar</button>`;
      return `<tr class="${(p.usaInventario !== false && (p.existencia ?? 0) <= 0) ? "sin-stock" : (p.existencia ?? 0) <= (p.minimo ?? 3) ? "stock-bajo" : ""}">
        <td>${esc(p.codigo || "")}</td>
        <td>${esc(p.descripcion)}</td>
        <td>${esc(p.departamento || "")}</td>
        <td class="num">${formatoCOP(p.costo)}</td>
        <td class="num">${formatoCOP(p.precio)}</td>
        <td class="num">${formatoCOP(gananciaUnitaria(p.precio, p.costo))}</td>
        <td class="num">${margenPorcentaje(p.precio, p.costo).toFixed(1)}%</td>
        <td class="num existencia">${p.existencia ?? 0}</td>
        <td class="num">${p.minimo ?? 3}</td>
        <td>${p.perecedero ? (p.vencimiento || "—") + " " + badge : "—"}</td>
        <td>${esc(p.ingresoTexto || p.fechaIngreso || "")}</td>
        <td class="fila-acciones">${acciones}</td>
      </tr>`;
    }, "Sin productos", 12);
  }

  // ---- Catálogo imprimible, ventas por periodo, y atajos a promociones y departamentos ----
  const panelExtra = vista.querySelector("#panelExtra");
  const mostrarExtra = (html) => { panelExtra.hidden = false; panelExtra.innerHTML = html; panelExtra.scrollIntoView({ behavior: "smooth" }); };
  vista.querySelector("#btnCatalogo").addEventListener("click", () => {
    const filas = productos.filter((p) => p.activo !== false).map((p) => `<tr><td>${esc(p.codigo || "")}</td><td>${esc(p.descripcion)}</td>
      <td>${esc(p.departamento || "")}</td><td class="num">${formatoCOP(p.precio)}</td>${p.precioMayoreo ? `<td class="num">${formatoCOP(p.precioMayoreo)}</td>` : `<td></td>`}</tr>`).join("");
    mostrarExtra(`<div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">Catálogo de productos</h3>
      <button class="btn sec" id="imprimirCat">Imprimir</button></div>
      <table><thead><tr><th>Código</th><th>Descripción</th><th>Departamento</th><th class="num">Precio</th><th class="num">Mayoreo</th></tr></thead><tbody>${filas}</tbody></table>`);
    panelExtra.querySelector("#imprimirCat").addEventListener("click", () => window.print());
  });
  vista.querySelector("#btnPeriodo").addEventListener("click", () => {
    const d = new Date();
    const primero = hoyISO(new Date(d.getFullYear(), d.getMonth(), 1));
    mostrarExtra(`<h3 style="margin-top:0">Ventas por periodo</h3>
      <div style="display:flex;gap:8px;align-items:end;flex-wrap:wrap">
        <label>Desde<input type="date" id="pDesde" value="${primero}" /></label>
        <label>Hasta<input type="date" id="pHasta" value="${hoyISO()}" /></label>
        <button class="btn" id="pVer">Ver</button>
      </div>
      <div style="overflow:auto;margin-top:10px"><table><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Importe</th><th class="num">Ganancia</th></tr></thead><tbody id="pTb"></tbody></table></div>`);
    const ver = async () => {
      const desde = panelExtra.querySelector("#pDesde").value;
      const hasta = panelExtra.querySelector("#pHasta").value;
      const snap = await getDocs(query(collection(db, "ventas"), where("dia", ">=", desde), where("dia", "<=", hasta)));
      const acum = {};
      snap.docs.map((x) => x.data()).filter((v) => !v.devuelta).forEach((v) => (v.items || []).forEach((i) => {
        const a = (acum[i.descripcion] = acum[i.descripcion] || { c: 0, t: 0, g: 0 });
        a.c += i.cantidad || 0; a.t += i.importe || 0; a.g += ((i.precio || 0) - (i.costo || 0)) * (i.cantidad || 0);
      }));
      panelExtra.querySelector("#pTb").innerHTML = Object.entries(acum).sort((a, b) => b[1].t - a[1].t).map(([n, a]) =>
        `<tr><td>${esc(n)}</td><td class="num">${a.c}</td><td class="num">${formatoCOP(a.t)}</td><td class="num">${formatoCOP(a.g)}</td></tr>`).join("")
        || `<tr><td colspan="4">Sin ventas en el período</td></tr>`;
    };
    panelExtra.querySelector("#pVer").addEventListener("click", ver);
    ver();
  });
  // ---- Promociones: 2x1 (lleva N paga M), N unidades por precio especial, o descuento %. Cualquier producto del inventario. ----
  vista.querySelector("#btnPromo").addEventListener("click", () => abrirPromociones());

  function abrirPromociones() {
    const opciones = productos.filter((p) => p.activo !== false)
      .sort((a, b) => (a.descripcion || "").localeCompare(b.descripcion || ""))
      .map((p) => `<option value="${p.id}">${esc(p.codigo || "")} · ${esc(p.descripcion)}</option>`).join("");
    mostrarExtra(`
      <h3 style="margin-top:0">Promociones</h3>
      <p style="color:var(--suave);margin-top:0">Se aplican solas en Ventas de la PC y en la caja del celular, en el producto que elijas.</p>
      <form id="fPromo" style="display:grid;grid-template-columns:2fr 2fr 1.4fr 1fr 1fr 1.2fr 1.2fr auto;gap:8px;align-items:end">
        <label>Nombre<input name="nombre" required placeholder="Ej. 2x1 en gaseosa" /></label>
        <label>Producto<select name="productoId" required><option value="">Elige un producto</option>${opciones}</select></label>
        <label>Tipo<select name="tipo">${TIPOS_PROMO.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>
        <label><span id="lblN">Lleva</span><input name="n" type="number" min="2" step="1" value="2" /></label>
        <label><span id="lblV">Paga</span><input name="valor" type="number" min="0" step="1" value="1" required /></label>
        <label>Desde<input name="fechaInicio" type="date" /></label>
        <label>Hasta<input name="fechaFin" type="date" /></label>
        <button class="btn" type="submit">Guardar</button>
      </form>
      <p id="msgPromo" class="alerta"></p>
      <div style="overflow:auto;margin-top:10px"><table><thead><tr><th>Promoción</th><th>Producto</th><th>Regla</th><th>Vigencia</th><th>Estado</th><th></th></tr></thead><tbody id="tbPromo"></tbody></table></div>`);

    const f = panelExtra.querySelector("#fPromo");
    const msgP = panelExtra.querySelector("#msgPromo");
    const ajustarCampos = () => {
      const t = f.elements.tipo.value;
      panelExtra.querySelector("#lblN").textContent = t === "nxm" ? "Lleva" : "Unidades";
      panelExtra.querySelector("#lblV").textContent = t === "nxm" ? "Paga" : t === "cantidad" ? "Precio del paquete" : "Descuento %";
      f.elements.n.disabled = t === "porcentaje";
      f.elements.n.parentElement.style.visibility = t === "porcentaje" ? "hidden" : "visible";
      f.elements.valor.min = t === "porcentaje" ? "1" : "0";
      f.elements.valor.max = t === "porcentaje" ? "100" : "";
    };
    f.elements.tipo.addEventListener("change", ajustarCampos);
    ajustarCampos();

    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      msgP.textContent = "";
      const tipo = f.elements.tipo.value;
      const prod = productos.find((p) => p.id === f.elements.productoId.value);
      const n = tipo === "porcentaje" ? 0 : Math.floor(Number(f.elements.n.value) || 0);
      const valor = Math.round(Number(f.elements.valor.value) || 0);
      const fechaInicio = f.elements.fechaInicio.value;
      const fechaFin = f.elements.fechaFin.value;
      if (!prod) return (msgP.textContent = "Elige el producto de la promoción.");
      if (tipo !== "porcentaje" && n < 2) return (msgP.textContent = "Las unidades de la promoción deben ser 2 o más.");
      if (tipo === "nxm" && valor >= n) return (msgP.textContent = "En 2x1 lleva 2 y paga 1: lo que paga debe ser menor a lo que lleva.");
      if (tipo === "cantidad" && valor <= 0) return (msgP.textContent = "Pon el precio especial del paquete.");
      if (tipo === "porcentaje" && (valor <= 0 || valor > 100)) return (msgP.textContent = "El descuento debe estar entre 1 y 100.");
      if (fechaInicio && fechaFin && fechaFin < fechaInicio) return (msgP.textContent = "La fecha final es anterior a la inicial.");
      await addDoc(collection(db, "promociones"), {
        nombre: f.elements.nombre.value.trim(), productoId: prod.id, codigo: prod.codigo || "", descripcion: prod.descripcion,
        tipo, n, valor, fechaInicio, fechaFin, activa: true, creada: serverTimestamp(),
      });
      f.reset();
      ajustarCampos();
      msgP.textContent = "Promoción guardada.";
      cargarPromociones();
    });

    const tb = panelExtra.querySelector("#tbPromo");
    tb.addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-id]");
      if (!b) return;
      const ref = doc(db, "promociones", b.dataset.id);
      if (b.dataset.a === "borrar") {
        if (!confirm("¿Eliminar esta promoción?")) return;
        await deleteDoc(ref);
      } else {
        await updateDoc(ref, { activa: b.dataset.a === "desactivar" ? false : true });
      }
      cargarPromociones();
    });

    async function cargarPromociones() {
      const snap = await getDocs(collection(db, "promociones"));
      const hoy = hoyISO();
      const lista = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.nombre || "").localeCompare(b.nombre || ""));
      tb.innerHTML = lista.map((p) => {
        const vigente = promoVigente([p], p.productoId, hoy);
        const estado = p.activa === false ? "Inactiva" : vigente ? "Vigente" : "Fuera de fecha";
        const accion = p.activa === false
          ? `<button class="btn sec" data-id="${p.id}" data-a="activar">Activar</button>`
          : `<button class="btn sec" data-id="${p.id}" data-a="desactivar">Desactivar</button>`;
        return `<tr>
          <td>${esc(p.nombre || "")}</td>
          <td>${esc(p.descripcion || "")}</td>
          <td>${esc(reglaPromo(p, formatoCOP))}</td>
          <td>${esc(p.fechaInicio || "siempre")} a ${esc(p.fechaFin || "sin fin")}</td>
          <td>${estado}</td>
          <td class="fila-acciones">${accion} <button class="btn peligro" data-id="${p.id}" data-a="borrar">Eliminar</button></td>
        </tr>`;
      }).join("") || `<tr><td colspan="6">No hay promociones creadas.</td></tr>`;
    }
    cargarPromociones();
  }
  vista.querySelector("#btnDeptos").addEventListener("click", () => {
    mostrarExtra(`<h3 style="margin-top:0">Departamentos</h3><p style="color:var(--suave)">La lista de departamentos se edita en Configuración, en la sección Catálogos. Los productos la usan al crear o modificar.</p>`);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    // Validación propia con aviso visible (la del navegador bloqueaba sin que se notara)
    const desc = form.querySelector("[name=descripcion]"), pr = form.querySelector("[name=precio]");
    if (!desc.value.trim()) { msg.textContent = "Escribe la descripción del producto."; desc.focus(); return; }
    if (!(Number(pr.value) > 0)) { msg.textContent = "Escribe el precio de venta."; pr.focus(); return; }
    pr.value = Math.round(Number(pr.value));
    if (yaExiste(form.querySelector("[name=codigo]").value)) return;
    const f = new FormData(form);
    const perecedero = f.get("perecedero") === "si";
    const vencimiento = perecedero ? f.get("vencimiento") : "";
    if (perecedero && !vencimiento) {
      msg.textContent = "Un producto perecedero necesita fecha de vencimiento.";
      return;
    }
    const existencia = f.get("usaInventario") === "on" ? (Number(f.get("existencia")) || 0) : 0;
    const costo = redondear2(f.get("costo"));
    const precio = redondear2(f.get("precio"));
    const datos = {
      codigo: String(f.get("codigo") || "").trim().replace(/^[^0-9a-z]+|[^0-9a-z]+$/gi, ""),
      descripcion: String(f.get("descripcion")).trim(),
      departamento: String(f.get("departamento") || "Sin Departamento"),
      unidad: String(f.get("unidad") || "Pieza"),
      tipoVenta: String(f.get("tipoVenta") || "unidad"),
      precioMayoreo: redondear2(f.get("precioMayoreo")),
      maximo: Number(f.get("maximo")) || 0,
      usaInventario: f.get("usaInventario") === "on",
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
    };
    if (editandoId) {
      // Al modificar no se cambia la existencia: eso se hace con Ajustes para que quede en el kárdex.
      const { existencia: _e, creado: _c, fechaIngreso: _f, ingresoTexto: _i, ...cambios } = datos;
      await updateDoc(doc(db, "productos", editandoId), { ...cambios, modificadoTexto: fechaHoraTexto(), modificado: serverTimestamp() });
      salirEdicion();
      return;
    }
    const ref = await addDoc(collection(db, "productos"), datos);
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

  // Modificar: carga el producto en el formulario; la existencia se bloquea (se cambia con Ajustes).
  // Si el código ya existe, no se crea un duplicado: se abre ese producto para modificarlo
  // (y si estaba en la papelera, se recupera).
  function yaExiste(codigo) {
    const c = limpiarCodigo(codigo);
    if (!c || editandoId) return false;
    // Solo productos activos: si el viejo está en la papelera, se puede crear el nuevo con ese código
    const p = productos.find((x) => x.activo !== false && mismoCodigo(x.codigo, c));
    if (!p) return false;
    cargarEdicion(p);
    msg.textContent = `Ese código ya es de «${p.descripcion}» (precio ${formatoCOP(p.precio || 0)}, existencia ${p.existencia ?? 0}). Lo abrí para modificarlo; para sumar unidades usa Agregar inventario (F4).`;
    return true;
  }
  form.querySelector("[name=codigo]").addEventListener("change", (e) => yaExiste(e.target.value));

  // Enter pasa a la siguiente casilla (como Tab). En la última, o en el botón, guarda el producto.
  form.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t.tagName === "BUTTON" || t.tagName === "TEXTAREA") return;
    e.preventDefault();
    if (t.name === "codigo" && yaExiste(t.value)) return;
    const campos = [...form.querySelectorAll("input, select")]
      .filter((el) => !el.disabled && el.type !== "hidden" && el.offsetParent !== null);
    const i = campos.indexOf(t);
    const sig = campos[i + 1];
    if (sig) { sig.focus(); if (sig.select && sig.type !== "checkbox") try { sig.select(); } catch {} }
    else form.requestSubmit();
  });

  function cargarEdicion(p) {
    const set = (n, v) => { form.querySelector(`[name=${n}]`).value = v; };
    set("codigo", p.codigo || "");
    set("descripcion", p.descripcion || "");
    set("tipoVenta", p.tipoVenta || "unidad");
    set("costo", p.costo ?? 0);
    set("ganancia", p.costo > 0 ? Math.round(((p.precio / p.costo) - 1) * 10000) / 100 : 0);
    set("precio", p.precio ?? 0);
    set("precioMayoreo", p.precioMayoreo ?? 0);
    const dep = form.querySelector("[name=departamento]");
    if (![...dep.options].some((o) => o.value === (p.departamento || "Sin Departamento"))) dep.add(new Option(p.departamento || "Sin Departamento"));
    set("departamento", p.departamento || "Sin Departamento");
    set("unidad", p.unidad || "Pieza");
    form.querySelector("[name=usaInventario]").checked = p.usaInventario !== false;
    set("minimo", p.minimo ?? 0);
    set("maximo", p.maximo ?? 0);
    set("perecedero", p.perecedero ? "si" : "no");
    set("vencimiento", p.vencimiento || "");
    const ex = form.querySelector("[name=existencia]");
    ex.value = p.existencia ?? 0;
    ex.disabled = true;
    editandoId = p.id;
    form.querySelector("#btnGuardarProd").textContent = "Guardar cambios";
    form.querySelector("#cancelarEdicion").hidden = false;
    form.scrollIntoView({ behavior: "smooth" });
    form.querySelector("[name=descripcion]").focus({ preventScroll: true }); // con teclado: listo para escribir
    previa.textContent = `Modificando ${p.descripcion}. La existencia se cambia desde Ajustes.`;
  }

  function salirEdicion() {
    editandoId = null;
    form.reset();
    form.querySelector("[name=existencia]").disabled = false;
    form.querySelector("#btnGuardarProd").textContent = "Guardar producto";
    form.querySelector("#cancelarEdicion").hidden = true;
    previa.textContent = "";
    form.querySelector("[name=codigo]").focus();
  }
  form.querySelector("#cancelarEdicion").addEventListener("click", salirEdicion);

  tbody.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    try {
      if (b.dataset.modificar) cargarEdicion(productos.find((x) => x.id === b.dataset.modificar));
      else if (b.dataset.agregar) abrirAgregar(productos.find((x) => x.id === b.dataset.agregar));
      else if (b.dataset.ajuste) abrirAjuste(productos.find((x) => x.id === b.dataset.ajuste));
      else if (b.dataset.kardex) mostrarKardex(b.dataset.kardex);
      else if (b.dataset.eliminar) {
        // Dos clics (el confirm de Windows a veces no aparecía y el producto no se borraba)
        if (b.dataset.confirmar !== "1") {
          b.dataset.confirmar = "1"; b.textContent = "¿Seguro? Clic otra vez";
          setTimeout(() => { if (b.isConnected) { delete b.dataset.confirmar; b.textContent = "Eliminar"; } }, 4000);
          return;
        }
        await updateDoc(doc(db, "productos", b.dataset.eliminar), { activo: false, eliminadoTexto: fechaHoraTexto(), modificado: serverTimestamp() });
        await registrarMovimiento(b.dataset.eliminar, { tipo: "eliminado", cantidad: 0, motivo: "Movido a papelera" });
      } else if (b.dataset.restaurar) {
        await updateDoc(doc(db, "productos", b.dataset.restaurar), { activo: true, modificado: serverTimestamp() });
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
