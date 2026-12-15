import { transaccion } from "./tx.js";
// Número de ticket compartido por la PC y el celular: un solo contador en Firestore.
// Cada ticket que se abre toma el siguiente número, así no se repiten entre equipos.
import { doc } from "firebase/firestore";
import { db } from "./firebase.js";

export function tomarNumeroTicket() {
  const ref = doc(db, "contadores", "tickets");
  return transaccion(async (tx) => {
    const snap = await tx.get(ref);
    const n = (snap.exists() && snap.data().siguiente) || 1;
    tx.set(ref, { siguiente: n + 1 }, { merge: true });
    return n;
  });
}
