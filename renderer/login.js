import { collection, doc, getDoc, getDocs, setDoc, deleteDoc, serverTimestamp } from "./firestore.js";
import { db } from "./firebase.js";

// Las contraseñas no se guardan en claro: se guarda un hash SHA-256 con sal aleatoria.
const enc = new TextEncoder();
async function hashClave(sal, clave) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(`${sal}:${clave}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function listarCajeros() {
  const snap = await getDocs(collection(db, "cajeros"));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function crearCajero({ nombre, usuario, clave, rol }) {
  const id = String(usuario || "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,20}$/.test(id)) {
    throw new Error("El usuario tiene de 3 a 20 caracteres: letras, números, punto, guion o guion bajo.");
  }
  if (!String(nombre || "").trim()) throw new Error("Escribe el nombre del cajero.");
  if (String(clave || "").length < 4) throw new Error("La contraseña debe tener al menos 4 caracteres.");
  const ref = doc(db, "cajeros", id);
  // Sin internet (o en modo local) getDoc falla si el documento no está en la PC: se toma como que no existe.
  if (await getDoc(ref).then((x) => x.exists()).catch(() => false)) throw new Error(`Ya existe el usuario ${id}.`);
  const sal = crypto.randomUUID();
  await setDoc(ref, {
    nombre: String(nombre).trim(), usuario: id, rol: rol === "admin" ? "admin" : "cajero",
    sal, hash: await hashClave(sal, clave), activo: true, creado: serverTimestamp(),
  });
}

export function eliminarCajero(id) {
  return deleteDoc(doc(db, "cajeros", id));
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Muestra la pantalla de inicio de sesión y resuelve con el cajero que entró.
// Si no hay cajeros todavía, pide crear el administrador.
export function pedirLogin() {
  return new Promise((resolve) => {
    const cont = document.getElementById("login");
    cont.hidden = false;

    const mostrar = async () => {
      let cajeros = null;
      try { cajeros = await listarCajeros(); } catch (_) { cajeros = null; }
      const primera = cajeros !== null && cajeros.length === 0;
      cont.innerHTML = `
        <form class="login-caja" id="fLogin">
          <h2 style="margin:0">${primera ? "Crear administrador" : "Iniciar sesión"}</h2>
          ${cajeros === null ? `<p class="alerta">No se pudieron leer los cajeros. Revisa la conexión.</p>` : ""}
          ${primera ? `<label>Nombre<input name="nombre" required /></label>` : ""}
          ${primera
            ? `<label>Usuario<input name="usuario" autocomplete="username" required /></label>`
            : `<label>Cajero
                <select name="usuario" required>
                  ${(cajeros || []).filter((c) => c.activo !== false).map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)} (${esc(c.id)})</option>`).join("")}
                </select>
              </label>`}
          <label>Contraseña<input name="clave" type="password" autocomplete="current-password" required /></label>
          <p class="alerta" id="errLogin"></p>
          <button class="btn" type="submit">${primera ? "Crear y entrar" : "Entrar"}</button>
          <button class="btn sec" type="button" id="btnCerrarLogin">✕ Cerrar aplicación</button>
        </form>`;
      const f = cont.querySelector("#fLogin");
      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        const d = new FormData(f);
        const err = cont.querySelector("#errLogin");
        err.textContent = "";
        try {
          const usuario = String(d.get("usuario")).trim().toLowerCase();
          if (primera) await crearCajero({ nombre: d.get("nombre"), usuario, clave: d.get("clave"), rol: "admin" });
          const c = (await listarCajeros()).find((x) => x.id === usuario && x.activo !== false);
          if (!c || (await hashClave(c.sal, d.get("clave"))) !== c.hash) {
            throw new Error("Usuario o contraseña incorrectos.");
          }
          window.__cajero = { id: c.id, nombre: c.nombre, rol: c.rol, permisos: c.permisos || null };
          cont.hidden = true;
          cont.innerHTML = "";
          resolve(window.__cajero);
        } catch (ex) {
          err.textContent = ex.message;
        }
      });
      // Sin sesión iniciada también se puede cerrar la aplicación (no hay turno que cerrar).
      cont.querySelector("#btnCerrarLogin").addEventListener("click", () => {
        if (confirm("¿Cerrar la aplicación?")) window.mitienda?.ventana?.salir();
      });
      f.querySelector("input").focus();
    };
    mostrar();
  });
}
