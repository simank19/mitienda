// Igual que runTransaction, pero funciona sin internet y en modo local (subida nocturna):
// lee de la copia local y guarda en lote; Firestore lo sube cuando haya conexión.
import { getDocFromCache, runTransaction, writeBatch } from "firebase/firestore";
import { db } from "./firebase.js";
import { modoLocal } from "./nube.js";

const DE_RED = ["unavailable", "deadline-exceeded", "resource-exhausted"];
export async function transaccion(fn) {
  if (!modoLocal() && navigator.onLine) {
    try { return await runTransaction(db, fn); }
    catch (e) { if (!DE_RED.includes(e?.code)) throw e; }
  }
  const b = writeBatch(db);
  const tx = {
    get: async (ref) => {
      try { return await getDocFromCache(ref); }
      catch { return { id: ref.id, ref, exists: () => false, data: () => undefined, get: () => undefined }; }
    },
    set(ref, data, opc) { opc ? b.set(ref, data, opc) : b.set(ref, data); return tx; },
    update(ref, data) { b.update(ref, data); return tx; },
    delete(ref) { b.delete(ref); return tx; },
  };
  const r = await fn(tx);
  b.commit().catch((e) => console.warn("Cambio en cola sin subir:", e?.message || e));
  return r;
}
