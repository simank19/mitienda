// Igual que "firebase/firestore", pero las escrituras no se quedan esperando cuando la PC está en modo local
// (subida nocturna) o sin internet: quedan en la cola de la PC y se suben después. Antes una ventana
// podía quedarse "pegada" hasta la noche esperando a que la nube confirmara.
export * from "firebase/firestore";
import { addDoc as _add, setDoc as _set, updateDoc as _upd, deleteDoc as _del, doc } from "firebase/firestore";
import { modoLocal } from "./nube.js";

const sinRed = () => modoLocal() || !navigator.onLine;
const enCola = (p) => { p.catch((e) => console.warn("Cambio en cola:", e?.message || e)); return Promise.resolve(); };

export function setDoc(...a) { const p = _set(...a); return sinRed() ? enCola(p) : p; }
export function updateDoc(...a) { const p = _upd(...a); return sinRed() ? enCola(p) : p; }
export function deleteDoc(...a) { const p = _del(...a); return sinRed() ? enCola(p) : p; }
export function addDoc(col, datos) {
  if (!sinRed()) return _add(col, datos);
  const ref = doc(col);
  return enCola(_set(ref, datos)).then(() => ref);
}
