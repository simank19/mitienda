import { doc, onSnapshot, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";

export function renderConfiguracion(vista) {
  vista.innerHTML = `
    <h2>Configuración</h2>
    <div class="card">
      <h3 style="margin-top:0">Datos de la tienda</h3>
      <form id="form" class="grid-form">
        <label>Nombre de la tienda<input name="nombre" /></label>
        <label>NIT o documento<input name="nit" /></label>
        <label>Dirección<input name="direccion" /></label>
        <label>Teléfono<input name="telefono" /></label>
        <label style="grid-column:1/-1">Mensaje al pie del ticket<input name="pie" placeholder="Gracias por su compra" /></label>
        <div style="display:flex;align-items:end"><button class="btn" type="submit">Guardar</button></div>
      </form>
      <p id="msg" style="color:var(--ok)"></p>
    </div>
    <div class="card">
      <h3 style="margin-top:0">Respaldos</h3>
      <p>Cada cobro y cada cierre de turno se guardan en <strong>Documentos\\mitienda-respaldos\\AAAA-MM-DD</strong> de este PC, además de la copia automática en la nube.</p>
    </div>`;

  const form = vista.querySelector("#form");
  const msg = vista.querySelector("#msg");

  const unsub = onSnapshot(doc(db, "config", "tienda"), (snap) => {
    const c = snap.data() || {};
    ["nombre", "nit", "direccion", "telefono", "pie"].forEach((k) => {
      if (form[k]) form[k].value = c[k] || "";
    });
  });
  window.__unsubVista?.();
  window.__unsubVista = unsub;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = new FormData(form);
    await setDoc(doc(db, "config", "tienda"), {
      nombre: String(d.get("nombre") || "").trim(),
      nit: String(d.get("nit") || "").trim(),
      direccion: String(d.get("direccion") || "").trim(),
      telefono: String(d.get("telefono") || "").trim(),
      pie: String(d.get("pie") || "").trim(),
      actualizado: serverTimestamp(),
    }, { merge: true });
    msg.textContent = "Guardado.";
    setTimeout(() => (msg.textContent = ""), 2500);
  });
}
