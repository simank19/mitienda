import { transaccion } from "../tx.js";
import {
  collection, doc, onSnapshot, serverTimestamp, addDoc, getDocs, query, where,
} from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto, porcionesPago } from "../util.js";

const METODOS_ABONO = ["efectivo", "transferencia", "tarjeta"];

export function renderCreditos(vista) {
  vista.innerHTML = `
    <h2>Créditos (fiados)</h2>
    <div class="resumen" id="resumen"></div>
    <div class="card"><input id="buscar" placeholder="Buscar cliente por nombre, teléfono o documento" style="width:100%" /></div>
    <div class="card" style="overflow:auto"><table>
      <thead><tr><th>Cliente</th><th>Teléfono</th><th class="num">Saldo pendiente</th><th>Acción</th></tr></thead>
      <tbody id="tb"></tbody>
    </table></div>`;

  const resumen = vista.querySelector("#resumen");
  const tb = vista.querySelector("#tb");
  let clientes = [];

  const unsub = onSnapshot(collection(db, "clientes"), (snap) => {
    clientes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    pintar();
  });
  window.__unsubVista?.();
  window.__unsubVista = unsub;
  vista.querySelector("#buscar").addEventListener("input", pintar);

  function pintar() {
    const t = (vista.querySelector("#buscar")?.value || "").trim().toLowerCase();
    const deudores = clientes.filter((c) => (c.saldo || 0) > 0)
      .filter((c) => !t || (c.nombre || "").toLowerCase().includes(t) || (c.telefono || "").includes(t) || (c.documento || "").includes(t))
      .sort((a, b) => (b.saldo || 0) - (a.saldo || 0));
    const cartera = deudores.reduce((s, c) => s + (c.saldo || 0), 0);
    resumen.innerHTML = `
      <div class="card metrica"><div>Cartera pendiente</div><div class="valor">${formatoCOP(cartera)}</div></div>
      <div class="card metrica"><div>Clientes con saldo</div><div class="valor">${deudores.length}</div></div>`;
    tb.innerHTML = deudores.map((c) => `<tr>
      <td>${esc(c.nombre)}</td><td>${esc(c.telefono || "")}</td>
      <td class="num">${formatoCOP(c.saldo)}</td>
      <td class="fila-acciones"><button class="btn sec" data-estado="${c.id}">Estado de cuenta</button>
        <button class="btn" data-abonar="${c.id}">Registrar abono</button></td></tr>`).join("")
      || `<tr><td colspan="4">No hay saldos pendientes.</td></tr>`;
  }

  tb.addEventListener("click", (e) => {
    const est = e.target.closest("button[data-estado]");
    if (est) return abrirEstadoCuenta(clientes.find((x) => x.id === est.dataset.estado));
    const b = e.target.closest("button[data-abonar]");
    if (!b) return;
    const c = clientes.find((x) => x.id === b.dataset.abonar);
    abrirAbono(c);
  });

  function abrirAbono(c) {
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <form method="dialog" class="card" style="min-width:360px" id="fAbono">
        <h3 style="margin-top:0">Abono de ${esc(c.nombre)}</h3>
        <p>Saldo actual: <strong>${formatoCOP(c.saldo)}</strong></p>
        <div class="grid-form">
          <label>Monto (COP)<input name="monto" type="number" min="1" step="1" max="${c.saldo}" value="${c.saldo}" required /></label>
          <label>Forma de pago
            <select name="metodo">${METODOS_ABONO.map((m) => `<option value="${m}">${m}</option>`).join("")}</select>
          </label>
        </div>
        <p class="alerta" id="err"></p>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button class="btn sec" value="cancel">Cancelar</button>
          <button class="btn" id="confirmar" type="button">Registrar abono</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const f = dlg.querySelector("#fAbono");
    f.querySelector("#confirmar").addEventListener("click", async () => {
      const d = new FormData(f);
      const monto = Number(d.get("monto"));
      if (!(monto > 0) || monto > c.saldo) {
        f.querySelector("#err").textContent = "El monto debe ser mayor a cero y no superar el saldo.";
        return;
      }
      await transaccion(async (tx) => {
        const ref = doc(db, "clientes", c.id);
        const snap = await tx.get(ref);
        tx.update(ref, { saldo: Math.max(0, (snap.data().saldo || 0) - monto) });
      });
      await addDoc(collection(db, "abonos"), {
        clienteId: c.id, clienteNombre: c.nombre, monto, metodo: d.get("metodo"),
        dia: hoyISO(), fechaTexto: fechaHoraTexto(), creado: serverTimestamp(),
      });
      dlg.close();
    });
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
  }
}

// Estado de cuenta: ventas a crédito (cargos) y abonos (pagos), con saldo corrido.
async function abrirEstadoCuenta(c) {
  if (!c) return;
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `
    <div class="card" style="min-width:640px;max-width:95vw">
      <h3 style="margin-top:0">Estado de cuenta · ${esc(c.nombre)}</h3>
      <div id="ec">Cargando…</div>
      <div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="btn sec" id="cerrar" type="button">Cerrar</button></div>
    </div>`;
  document.body.appendChild(dlg);
  dlg.querySelector("#cerrar").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();

  const [vs, ab] = await Promise.all([
    getDocs(query(collection(db, "ventas"), where("clienteId", "==", c.id))),
    getDocs(query(collection(db, "abonos"), where("clienteId", "==", c.id))),
  ]);
  const movs = [];
  vs.docs.forEach((d) => {
    const v = d.data();
    if (v.devuelta) return;
    const cargo = porcionesPago(v).filter((p) => p.metodo === "credito").reduce((s, p) => s + p.monto, 0);
    if (cargo > 0) movs.push({ f: v.creado?.toMillis?.() || 0, fecha: v.fechaTexto || v.dia || "", concepto: `Venta a crédito #${d.id.slice(0, 6)}`, cargo, abono: 0 });
  });
  ab.docs.forEach((d) => {
    const a = d.data();
    movs.push({ f: a.creado?.toMillis?.() || 0, fecha: a.fechaTexto || a.dia || "", concepto: `Abono (${a.metodo || "efectivo"})`, cargo: 0, abono: a.monto || 0 });
  });
  movs.sort((x, y) => x.f - y.f);
  let saldo = 0;
  const filas = movs.map((m) => {
    saldo += m.cargo - m.abono;
    return `<tr><td>${esc(m.fecha)}</td><td>${esc(m.concepto)}</td><td class="num">${m.cargo ? formatoCOP(m.cargo) : ""}</td>
      <td class="num">${m.abono ? formatoCOP(m.abono) : ""}</td><td class="num">${formatoCOP(saldo)}</td></tr>`;
  }).join("");
  dlg.querySelector("#ec").innerHTML = `
    <table><thead><tr><th>Fecha</th><th>Concepto</th><th class="num">Cargo</th><th class="num">Abono</th><th class="num">Saldo</th></tr></thead>
    <tbody>${filas || `<tr><td colspan="5">Sin movimientos</td></tr>`}</tbody></table>
    <p style="margin-top:10px">Saldo actual según el cliente: <strong>${formatoCOP(c.saldo || 0)}</strong></p>`;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
