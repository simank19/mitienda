import { collection, onSnapshot, query, where, addDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto } from "../util.js";

export function renderCorte(vista) {
  window.__corteListo = false;
  vista.innerHTML = `
    <h2>Corte de caja</h2>
    <div class="card" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
      <label>Día<input type="date" id="dia" value="${hoyISO()}" /></label>
      <button class="btn" id="cerrar">Cerrar turno y guardar respaldo</button>
      <p id="msg" style="color:var(--ok);margin:0"></p>
    </div>
    <div class="resumen" id="resumen"></div>
    <div class="card" style="overflow:auto"><h3 style="margin-top:0">Ventas por forma de pago</h3>
      <table><thead><tr><th>Forma</th><th class="num">Operaciones</th><th class="num">Total</th></tr></thead><tbody id="formas"></tbody></table>
    </div>`;

  const dia = vista.querySelector("#dia");
  const resumen = vista.querySelector("#resumen");
  const formas = vista.querySelector("#formas");
  const msg = vista.querySelector("#msg");
  let ventas = [];
  let compras = [];
  let abonos = [];
  const subs = [];

  const suscribir = () => {
    subs.splice(0).forEach((u) => u());
    subs.push(onSnapshot(query(collection(db, "ventas"), where("dia", "==", dia.value)), (s) => {
      ventas = s.docs.map((d) => ({ id: d.id, ...d.data() })); window.__corteListo = true; pintar();
    }));
    subs.push(onSnapshot(query(collection(db, "compras"), where("dia", "==", dia.value)), (s) => {
      compras = s.docs.map((d) => d.data()); pintar();
    }));
    subs.push(onSnapshot(query(collection(db, "abonos"), where("dia", "==", dia.value)), (s) => {
      abonos = s.docs.map((d) => d.data()); pintar();
    }));
  };

  function calcular() {
    const totalVentas = ventas.reduce((s, v) => s + (v.total || 0), 0);
    const ganancia = ventas.reduce((s, v) => s + (v.ganancia || 0), 0);
    const efectivoVentas = ventas.filter((v) => v.metodo === "efectivo")
      .reduce((s, v) => s + (v.total || 0), 0);
    const cambios = ventas.reduce((s, v) => s + (v.cambio || 0), 0);
    const efectivoAbonos = abonos.filter((a) => a.metodo === "efectivo").reduce((s, a) => s + (a.monto || 0), 0);
    const totalCompras = compras.reduce((s, c) => s + (c.total || 0), 0);
    const baseInicial = window.__config?.efectivoInicial || 0;
    const efectivoEsperado = baseInicial + efectivoVentas - cambios + efectivoAbonos - totalCompras;
    const porMetodo = {};
    ventas.forEach((v) => {
      const k = v.metodo === "transferencia" && v.medio ? `transferencia · ${v.medio}` : v.metodo;
      porMetodo[k] = porMetodo[k] || { n: 0, t: 0 };
      porMetodo[k].n++;
      porMetodo[k].t += v.total || 0;
    });
    return { totalVentas, ganancia, efectivoVentas, cambios, efectivoAbonos, totalCompras, efectivoEsperado, porMetodo, n: ventas.length };
  }

  function pintar() {
    const c = calcular();
    resumen.innerHTML = `
      <div class="card metrica"><div>Ventas (${c.n})</div><div class="valor">${formatoCOP(c.totalVentas)}</div></div>
      <div class="card metrica"><div>Ganancia del día</div><div class="valor">${formatoCOP(c.ganancia)}</div></div>
      <div class="card metrica"><div>Abonos de crédito</div><div class="valor">${formatoCOP(abonos.reduce((s, a) => s + (a.monto || 0), 0))}</div></div>
      <div class="card metrica"><div>Compras del día</div><div class="valor">${formatoCOP(c.totalCompras)}</div></div>
      <div class="card metrica"><div>Efectivo esperado en caja</div><div class="valor">${formatoCOP(c.efectivoEsperado)}</div>
        <div style="color:var(--suave);font-size:12px">Base inicial + efectivo de ventas − cambios + abonos en efectivo − compras</div></div>`;
    formas.innerHTML = Object.entries(c.porMetodo).map(([k, v]) =>
      `<tr><td>${k}</td><td class="num">${v.n}</td><td class="num">${formatoCOP(v.t)}</td></tr>`).join("")
      || `<tr><td colspan="3">Sin ventas en este día</td></tr>`;
  }

  dia.addEventListener("change", suscribir);

  async function guardarCierre() {
    const c = calcular();
    const hora = new Date().toTimeString().slice(0, 5).replace(":", "-");
    const corte = {
      dia: dia.value, ...c, abonosTotal: abonos.reduce((s, a) => s + (a.monto || 0), 0),
      cajero: window.__cajero?.nombre || "",
      cerradoTexto: fechaHoraTexto(), creado: serverTimestamp(),
    };
    await addDoc(collection(db, "cortes"), corte);
    // Respaldo automático de la PC al cerrar turno: resumen y ventas del día.
    await window.mitienda?.guardarRespaldo?.(`corte-${dia.value}-${hora}.json`, {
      corte: { ...c, dia: dia.value, cerradoTexto: fechaHoraTexto() },
      ventas,
      compras,
      abonos,
    });
    msg.textContent = "Turno cerrado y respaldo guardado.";
    setTimeout(() => (msg.textContent = ""), 4000);
  }
  vista.querySelector("#cerrar").addEventListener("click", guardarCierre);
  window.__cerrarTurno = guardarCierre;

  window.__unsubVista?.();
  window.__unsubVista = () => subs.splice(0).forEach((u) => u());
  suscribir();
}
