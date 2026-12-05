import {
  collection, doc, onSnapshot, runTransaction, serverTimestamp, addDoc,
} from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto } from "../util.js";

const METODOS_ABONO = ["efectivo", "transferencia", "tarjeta"];

export function renderCreditos(vista) {
  vista.innerHTML = `
    <h2>Créditos (fiados)</h2>
    <div class="resumen" id="resumen"></div>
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

  function pintar() {
    const deudores = clientes.filter((c) => (c.saldo || 0) > 0)
      .sort((a, b) => (b.saldo || 0) - (a.saldo || 0));
    const cartera = deudores.reduce((s, c) => s + (c.saldo || 0), 0);
    resumen.innerHTML = `
      <div class="card metrica"><div>Cartera pendiente</div><div class="valor">${formatoCOP(cartera)}</div></div>
      <div class="card metrica"><div>Clientes con saldo</div><div class="valor">${deudores.length}</div></div>`;
    tb.innerHTML = deudores.map((c) => `<tr>
      <td>${esc(c.nombre)}</td><td>${esc(c.telefono || "")}</td>
      <td class="num">${formatoCOP(c.saldo)}</td>
      <td><button class="btn" data-abonar="${c.id}">Registrar abono</button></td></tr>`).join("")
      || `<tr><td colspan="4">No hay saldos pendientes.</td></tr>`;
  }

  tb.addEventListener("click", (e) => {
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
      await runTransaction(db, async (tx) => {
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

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
