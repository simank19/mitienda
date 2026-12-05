import { collection, addDoc, onSnapshot, query, where, getDocs, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, fechaHoraTexto } from "../util.js";

export function renderClientes(vista) {
  vista.innerHTML = `
    <h2>Clientes</h2>
    <div class="card">
      <form id="form" class="grid-form">
        <label>Nombre<input name="nombre" required /></label>
        <label>Documento<input name="documento" /></label>
        <label>Teléfono<input name="telefono" /></label>
        <label>Dirección<input name="direccion" /></label>
        <div style="display:flex;align-items:end"><button class="btn" type="submit">Agregar cliente</button></div>
      </form>
    </div>
    <div class="card"><input id="buscar" placeholder="Buscar cliente por nombre o documento" style="width:100%" /></div>
    <div class="card" style="overflow:auto"><table>
      <thead><tr><th>Nombre</th><th>Documento</th><th>Teléfono</th><th class="num">Saldo a crédito</th><th>Historial</th></tr></thead>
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
      <td><button class="btn sec" data-h="${c.id}">Ver compras</button></td></tr>`).join("")
      || `<tr><td colspan="5">Sin clientes</td></tr>`;
  }

  vista.querySelector("#form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await addDoc(collection(db, "clientes"), {
      nombre: String(f.get("nombre")).trim(),
      documento: String(f.get("documento") || "").trim(),
      telefono: String(f.get("telefono") || "").trim(),
      direccion: String(f.get("direccion") || "").trim(),
      saldo: 0,
      creado: serverTimestamp(),
    });
    e.target.reset();
  });

  tb.addEventListener("click", async (e) => {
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
