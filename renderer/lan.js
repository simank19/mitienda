// Red local: le pasa al servidor de la PC los productos, promociones y cajas, y atiende lo que piden los celulares.
// Todo se escribe en la copia local de la PC (Firestore en cola), así que se sube junto con lo de la PC en la noche.
import {
  collection, doc, getDocFromCache, getDocs, getDocsFromCache, increment, onSnapshot, query, serverTimestamp, where, writeBatch,
} from "./firestore.js";
import { db } from "./firebase.js";
import { tomarNumeroTicket } from "./contadores.js";
import { devolverVenta } from "./devolucion.js";
import { hoyISO } from "./util.js";

const CAMPOS = ["codigo", "descripcion", "departamento", "precio", "costo", "existencia", "precioMayoreo", "usaInventario", "activo", "tipoVenta", "minimo", "unidad"];
const corto = (d) => {
  const x = d.data(); const o = { id: d.id };
  for (const k of CAMPOS) if (x[k] !== undefined) o[k] = x[k];
  const c = x.creado?.toMillis?.(); if (c) o.creado = c; // para «Ingresados hoy» en el celular
  return o;
};
const plano = (v) => JSON.parse(JSON.stringify(v, (k, x) => (x && typeof x.toMillis === "function" ? x.toMillis() : x)));

export function iniciarLAN() {
  const lan = window.mitienda?.lan;
  if (!lan) return;
  let primero = true;
  onSnapshot(collection(db, "productos"), (snap) => {
    const cambios = [], quitados = [];
    for (const c of snap.docChanges()) (c.type === "removed" ? quitados.push(c.doc.id) : cambios.push(corto(c.doc)));
    lan.productos(cambios, quitados, primero);
    primero = false;
  }, () => {});
  onSnapshot(collection(db, "promociones"), (s) => lan.extras({ promos: s.docs.map((d) => plano({ id: d.id, ...d.data() })) }), () => {});
  onSnapshot(doc(db, "config", "tienda"), (s) => lan.extras({ config: plano(s.data() || {}), nombre: s.data()?.nombre || "mitienda" }), () => {});
  onSnapshot(collection(db, "cajas"), (s) => lan.extras({ cajas: s.docs.filter((d) => d.data().activa !== false).map((d) => d.id) }), () => {});

  // Ventas de hoy en memoria (un solo oyente): el celular las pide cada pocos segundos y antes cada pedido
  // recorría toda la copia local de ventas (miles con el historial de Eleventa) y trababa la PC.
  let diaVivo = "", ventasHoy = [], quitarHoy = null;
  const vigilarHoy = () => {
    const d = hoyISO();
    if (d === diaVivo) return;
    diaVivo = d; ventasHoy = []; quitarHoy?.();
    quitarHoy = onSnapshot(query(collection(db, "ventas"), where("dia", "==", d)), (s) => {
      ventasHoy = s.docs.map((x) => plano({ id: x.id, ...x.data() }));
    }, () => {});
  };
  vigilarHoy();
  setInterval(vigilarHoy, 60000);

  lan.alPedido(async ({ ruta, cuerpo, cajaId }) => {
    if (ruta === "ticket") return { n: null }; // ya no se reservan números al abrir la caja
    if (ruta === "venta") return guardarVenta(cuerpo, cajaId);
    if (ruta === "ventas-dia") {
      const dia = cuerpo.dia || hoyISO();
      if (dia === diaVivo) return { ventas: ventasHoy };
      const q = query(collection(db, "ventas"), where("dia", "==", dia));
      const s = await getDocsFromCache(q).catch(() => null);
      return { ventas: (s?.docs || []).map((d) => plano({ id: d.id, ...d.data() })) };
    }
    if (ruta === "devolver") {
      const d = await getDocFromCache(doc(db, "ventas", String(cuerpo.id))).catch(() => null);
      if (!d?.exists()) return { error: "No se encontró esa venta en la PC" };
      await devolverVenta({ id: d.id, ...d.data() }, cuerpo.quien || "Caja celular", { confirmar: false });
      return { ok: true };
    }
    return { error: "Pedido desconocido" };
  });
}

// Venta que llega del celular: misma forma que las de la PC. El id lo pone el celular, así que si
// llega dos veces (reintento) no se cuenta doble.
async function guardarVenta(v, cajaId) {
  if (!v?.id || !Array.isArray(v.items)) return { error: "Venta incompleta" };
  const ref = doc(db, "ventas", String(v.id));
  const ya = await getDocFromCache(ref).catch(() => null);
  if (ya?.exists()) return { ok: true, repetida: true };
  // El número de venta se toma aquí, en la PC, al recibir la venta del celular (así no hay números saltados)
  const folio = v.ticket || await tomarNumeroTicket().catch(() => null);
  const b = writeBatch(db);
  const { creadoMs, ...resto } = v;
  resto.ticket = folio;
  b.set(ref, { ...resto, cajaId, origen: "celular", creado: serverTimestamp(), creadoCelular: creadoMs || Date.now() });
  for (const it of v.items) {
    if (!it.productoId) continue;
    const p = await getDocFromCache(doc(db, "productos", it.productoId)).catch(() => null);
    const ex = p?.data()?.existencia || 0;
    if (p?.exists() && p.data().usaInventario !== false) b.update(doc(db, "productos", it.productoId), { existencia: increment(-it.cantidad) });
    b.set(doc(collection(db, "movimientos")), {
      productoId: it.productoId, tipo: "venta", cantidad: it.cantidad, sentido: "−",
      existenciaAnterior: ex, existenciaResultante: ex - it.cantidad, precioVenta: it.precio, costoPromedio: it.costo || 0,
      motivo: `Venta celular #${String(v.id).slice(0, 6)}`, dia: v.dia, fecha: serverTimestamp(), fechaTexto: v.fechaTexto || "",
    });
  }
  b.commit().catch(() => {}); // queda en la copia de la PC; se sube en la subida de la noche
  return { ok: true, ticket: folio };
}
