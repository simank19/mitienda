import { collection, doc, getDocs, getDocsFromCache, onSnapshot } from "firebase/firestore";
import { db } from "./firebase.js";
import { hoyISO } from "./util.js";

// Escucha la configuración de la tienda y la comparte con todas las pantallas.
export function iniciarConfig() {
  onSnapshot(doc(db, "config", "tienda"), (snap) => {
    window.__config = snap.data() || {};
    aplicarMarca();
  });
}

function aplicarMarca() {
  const c = window.__config || {};
  document.querySelector(".logo")?.setAttribute("src", c.logo || "logo.svg");
  const b = document.querySelector(".brand");
  if (b) b.textContent = c.nombre || "mitienda";
  window.dispatchEvent(new Event("config-cambio")); // módulos ocultos y permisos
}

// Respaldo diario del inventario: una vez por día, si la opción está activa.
export async function respaldoDiarioSiCorresponde() {
  if (!window.__config?.respaldoAutoDiario) return;
  const hoy = hoyISO();
  if (localStorage.getItem("respaldoDiario") === hoy) return;
  const snap = await getDocsFromCache(collection(db, "productos")).catch(() => getDocs(collection(db, "productos")));
  await window.mitienda?.guardarRespaldo?.(`inventario-${hoy}.json`, {
    fecha: hoy,
    productos: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
  });
  localStorage.setItem("respaldoDiario", hoy);
}
