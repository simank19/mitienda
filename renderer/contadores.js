import { transaccion } from "./tx.js";
// Número de ticket compartido por la PC y el celular: un solo contador en Firestore.
// Cada ticket que se abre toma el siguiente número, así no se repiten entre equipos.
import { doc } from "./firestore.js";
import { db } from "./firebase.js";
import { hoyISO } from "./util.js";

// Solo se toma un número al COBRAR (antes se tomaba al abrir cada ticket y al abrir la caja del celular,
// y quedaban números saltados: «Ticket 8» sin haber vendido nada).
export function tomarNumeroTicket() {
  const ref = doc(db, "contadores", "tickets");
  return transaccion(async (tx) => {
    const snap = await tx.get(ref);
    // Empieza en 1 cada día (el contador guarda de qué día es)
    const d = snap.exists() ? snap.data() : {};
    const n = d.dia === hoyISO() ? d.siguiente || 1 : 1;
    tx.set(ref, { siguiente: n + 1, dia: hoyISO() }, { merge: true });
    return n;
  });
}
