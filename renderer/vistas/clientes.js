import { collection, addDoc, deleteDoc, doc, onSnapshot, query, where, getDocs, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, fechaHoraTexto } from "../util.js";

export function renderClientes(vista) {
  vista.innerHTML = `
    <h2>Clientes</h2>
    <div class="card">
      <h3 style="margin-top:0">Nuevo cliente</h3>
      <form id="form" class="grid-form">
        <label>Nombres<input name="nombres" required /></label>
        <label>Apellidos<input name="apellidos" /></label>
        <label>Celular<input name="telefono" placeholder="Ej. 300 123 4567" /></label>
        <label>Correo electrónico<input name="correo" type="email" /></label>
        <label>Dirección<input name="domicilio1" /></label>
        <label>Complemento (apto, torre, interior)<input name="domicilio2" /></label>
        <label>Barrio<input name="colonia" /></label>
        <label>Ciudad<input name="municipio" placeholder="Ej. Bogotá" /></label>
        <label>Departamento<input name="estado" placeholder="Ej. Cundinamarca" /></label>
        <label>Código postal (opcional)<input name="cp" /></label>
        <label>Cédula / NIT<input name="documento" /></label>
        <label style="grid-column:1/-1">Notas / Comentarios<textarea name="notas" rows="2"></textarea></label>
        <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="creditoAutorizado" /> Tiene crédito autorizado</label>
        <div style="display:flex;align-items:end"><button class="btn" type="submit">Guardar cliente</button></div>
      </form>
    </div>
    <div class="card"><input id="buscar" placeholder="Buscar cliente por nombre o documento" style="width:100%" /></div>
    <div class="card" style="overflow:auto"><table>
      <thead><tr><th>Nombre</th><th>Documento</th><th>Teléfono</th><th class="num">Saldo a crédito</th><th>Acciones</th></tr></thead>
      <tbody id="tb"></tbody>
    </table></div>
    <div class="card" id="historial" hidden></div>`;

  const tb = vista.querySelector("#tb");
  const buscar = vista.querySelector("#buscar");
  const historial = vista.querySelector("#historial");
  let clientes = [];

  const unsub = onSnapshot(collection(db, "clientes"), (snap) => {
    clientes = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.nombre || "").localeCompare(b.nombre || ""));
    pintar();
  });
  window.__unsubVista?.();
  window.__unsubVista = unsub;

  buscar.addEventListener("input", pintar);

  function pintar() {
    const t = buscar.value.trim().toLowerCase();
    const lista = clientes.filter((c) => !t || (c.nombre || "").toLowerCase().includes(t) || (c.documento || "").includes(t));
    tb.innerHTML = lista.map((c) => `<tr>
      <td>${esc(c.nombre)}</td><td>${esc(c.documento || "")}</td><td>${esc(c.telefono || "")}</td>
      <td class="num">${formatoCOP(c.saldo || 0)}</td>
      <td class="fila-acciones"><button class="btn sec" data-h="${c.id}">Ver compras</button>
        <button class="btn peligro" data-e="${c.id}">Eliminar</button></td></tr>`).join("")
      || `<tr><td colspan="5">Sin clientes</td></tr>`;
  }

  vista.querySelector("#form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const txt = (k) => String(f.get(k) || "").trim();
    const nombres = txt("nombres");
    const apellidos = txt("apellidos");
    const domicilio = [txt("domicilio1"), txt("domicilio2"), txt("colonia"), txt("municipio"), txt("estado")].filter(Boolean).join(", ");
    await addDoc(collection(db, "clientes"), {
      nombre: [nombres, apellidos].filter(Boolean).join(" "),
      nombres, apellidos,
      documento: txt("documento"),
      telefono: txt("telefono"),
      correo: txt("correo"),
      domicilio1: txt("domicilio1"), domicilio2: txt("domicilio2"), colonia: txt("colonia"),
      municipio: txt("municipio"), estado: txt("estado"), cp: txt("cp"),
      direccion: domicilio,
      notas: txt("notas"),
      creditoAutorizado: f.get("creditoAutorizado") === "on",
      saldo: 0,
      creado: serverTimestamp(),
    });
    e.target.reset();
  });

  tb.addEventListener("click", async (e) => {
    const del = e.target.closest("button[data-e]");
    if (del) {
      const c = clientes.find((x) => x.id === del.dataset.e);
      if ((c?.saldo || 0) > 0) return alert("Este cliente tiene saldo pendiente. Cóbralo antes de eliminarlo.");
      if (!confirm(`¿Eliminar a ${c?.nombre || "este cliente"}? Sus ventas se conservan.`)) return;
      await deleteDoc(doc(db, "clientes", del.dataset.e));
      return;
    }
    const b = e.target.closest("button[data-h]");
    if (!b) return;
    const c = clientes.find((x) => x.id === b.dataset.h);
    historial.hidden = false;
    historial.innerHTML = `<h3 style="margin-top:0">Compras de ${esc(c?.nombre || "")}</h3>Cargando…`;
    const snap = await getDocs(query(collection(db, "ventas"), where("clienteId", "==", b.dataset.h)));
    const ventas = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((x, y) => (y.creado?.toMillis?.() ?? 0) - (x.creado?.toMillis?.() ?? 0));
    historial.innerHTML = `<h3 style="margin-top:0">Compras de ${esc(c?.nombre || "")}</h3>
      <table><thead><tr><th>Fecha</th><th>Forma</th><th class="num">Total</th></tr></thead><tbody>
      ${ventas.map((v) => `<tr><td>${esc(v.fechaTexto || "")}</td><td>${v.metodo}</td><td class="num">${formatoCOP(v.total)}</td></tr>`).join("")
        || `<tr><td colspan="3">Sin compras</td></tr>`}
      </tbody></table>`;
  });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export { fechaHoraTexto };
