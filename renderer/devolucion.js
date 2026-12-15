import { transaccion } from "./tx.js";
import { collection, doc, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto, porcionesPago } from "./util.js";

// Devolución de una venta completa: regresa el inventario, descuenta el crédito del cliente y marca la venta.
export async function devolverVenta(v, quien, { confirmar = true } = {}) {
  if (!v) return;
  if (v.devuelta) { if (!confirmar) throw new Error("Esta venta ya fue devuelta."); return alert("Esta venta ya fue devuelta."); }
  const credito = porcionesPago(v).filter((p) => p.metodo === "credito").reduce((s, p) => s + p.monto, 0);
  if (confirmar && !confirm(`¿Devolver la venta #${v.id.slice(0, 6)} por ${formatoCOP(v.total)}?\nSe regresa el inventario${credito ? " y se descuenta del saldo del cliente" : ""}. Esta acción no se puede deshacer.`)) return;
  await transaccion(async (tx) => {
    const ventaRef = doc(db, "ventas", v.id);
    const snapV = await tx.get(ventaRef);
    if (snapV.data()?.devuelta) throw new Error("Esta venta ya fue devuelta.");
    // Primero todas las lecturas, luego las escrituras (requisito de las transacciones).
    const prods = [];
    for (const it of v.items || []) {
      if (!it.productoId) continue;
      const ref = doc(db, "productos", it.productoId);
      const sp = await tx.get(ref);
      if (sp.exists() && sp.data().usaInventario !== false) prods.push({ ref, ex: sp.data().existencia || 0, it });
    }
    let clienteRef = null;
    let saldo = 0;
    if (v.clienteId && credito > 0) {
      clienteRef = doc(db, "clientes", v.clienteId);
      const sc = await tx.get(clienteRef);
      saldo = sc.data()?.saldo || 0;
    }
    tx.update(ventaRef, { devuelta: true, devueltaTexto: fechaHoraTexto(), devueltaCajero: quien || window.__cajero?.nombre || "" });
    for (const { ref, ex, it } of prods) {
      tx.update(ref, { existencia: ex + it.cantidad });
      tx.set(doc(collection(db, "movimientos")), {
        productoId: it.productoId, tipo: "devolucion", cantidad: it.cantidad, sentido: "+",
        existenciaAnterior: ex, existenciaResultante: ex + it.cantidad,
        motivo: `Devolución venta #${v.id.slice(0, 6)}`, dia: hoyISO(), fecha: serverTimestamp(), fechaTexto: fechaHoraTexto(),
      });
    }
    if (clienteRef) tx.update(clienteRef, { saldo: Math.max(0, saldo - credito) });
  });
}

