import { collection, doc, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase.js";
import { fechaHoraTexto, hoyISO } from "./util.js";

// Al comenzar turno pide el efectivo inicial en caja y lo registra para el corte.
// No se puede cerrar la ventana sin registrar el valor.
export function pedirEfectivoInicial(cajero) {
  return new Promise((resolve) => {
    const valorDefecto = window.__config?.efectivoInicial || 0;
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <form class="card" style="min-width:340px;margin:0" id="fTurno">
        <h3 style="margin-top:0">Dinero en caja</h3>
        <label>¿Efectivo inicial en caja?
          <input name="inicial" type="number" min="0" step="1" value="${valorDefecto}" required />
        </label>
        <p class="alerta" id="errTurno"></p>
        <button class="btn" type="submit" style="width:100%;margin-top:10px">Registrar dinero inicial en caja</button>
      </form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener("cancel", (e) => e.preventDefault()); // Esc no cierra la ventana
    const f = dlg.querySelector("#fTurno");
    const input = f.querySelector("[name=inicial]");

    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const monto = Number(input.value);
      if (!(monto >= 0)) {
        dlg.querySelector("#errTurno").textContent = "Escribe un valor válido.";
        return;
      }
      // Sin await: sin internet la escritura queda en cola local y se sube al volver la conexión.
      const ref = doc(collection(db, "turnos"));
      setDoc(ref, {
        cajero: cajero?.nombre || "",
        dia: hoyISO(),
        efectivoInicial: monto,
        inicioTexto: fechaHoraTexto(),
        inicio: serverTimestamp(),
        origen: "pc",
      }).catch(() => {});
      window.__turno = { id: ref.id, efectivoInicial: monto, inicio: new Date() };
      dlg.close();
      dlg.remove();
      resolve(window.__turno);
    });
    dlg.showModal();
    input.select();
  });
}
