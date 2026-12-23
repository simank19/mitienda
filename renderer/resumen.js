// Resumen del día en la nube: cada 2 minutos la PC sube UN documento pequeño (resumenes/<día>) con las
// ventas de hoy, para verlas desde el celular estando lejos. Va por una conexión de Firebase aparte
// (sin copia en disco y siempre en línea), así no depende del modo local ni frena la caja; si no hay
// internet, se intenta en la siguiente vuelta. Gasta ~1 escritura cada 2 minutos y solo si hubo cambios.
import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import { initializeFirestore, memoryLocalCache, doc, setDoc } from "firebase/firestore";
import { collection, onSnapshot, query, where } from "./firestore.js";
import { db, firebaseConfig } from "./firebase.js";
import { hoyISO } from "./util.js";

const CADA = 2 * 60 * 1000;
const ms = (v) => v?.toMillis?.() || (typeof v === "number" ? v : 0) || v?.creadoMs || 0;

export function iniciarResumen() {
  let app2, db2, auth2;
  try {
    app2 = initializeApp(firebaseConfig, "resumen");
    db2 = initializeFirestore(app2, { localCache: memoryLocalCache() });
    auth2 = getAuth(app2);
  } catch (e) { console.warn("Resumen:", e?.message); return; }

  let dia = "", ventas = [], quitar = null, ultimoEnviado = "", enviando = false;
  const vigilar = () => {
    const d = hoyISO();
    if (d === dia) return;
    dia = d; ventas = []; quitar?.();
    quitar = onSnapshot(query(collection(db, "ventas"), where("dia", "==", d)), (s) => {
      ventas = s.docs.map((x) => {
        const v = x.data();
        return {
          id: x.id, t: ms(v.creado) || v.creadoMs || v.creadoCelular || 0, ticket: v.ticket || null,
          total: v.total || 0, ganancia: v.ganancia || 0, cajero: v.cajero || "", origen: v.origen || "",
          metodo: (v.pagos || []).map((p) => p.metodo).join("+") || v.metodoPago || "", devuelta: !!v.devuelta,
          items: (v.items || []).map((i) => ({ d: String(i.descripcion || "").slice(0, 60), c: i.cantidad || 0, i: i.importe ?? (i.precio || 0) * (i.cantidad || 0) })),
        };
      }).filter((v) => v.origen !== "eleventa");
    }, () => {});
  };

  const enviar = async () => {
    vigilar();
    if (enviando || !navigator.onLine) return;
    const datos = { dia, ventas: [...ventas].sort((a, b) => b.t - a.t) };
    const firma = JSON.stringify(datos);
    if (firma === ultimoEnviado) return; // sin cambios: no se gasta nada
    enviando = true;
    try {
      if (!auth2.currentUser) await signInAnonymously(auth2);
      const validas = datos.ventas.filter((v) => !v.devuelta);
      await Promise.race([
        setDoc(doc(db2, "resumenes", dia), {
          ...datos, actualizado: Date.now(), n: validas.length,
          total: validas.reduce((s, v) => s + v.total, 0), ganancia: validas.reduce((s, v) => s + v.ganancia, 0),
        }),
        new Promise((_, no) => setTimeout(() => no(new Error("tiempo")), 60000)),
      ]);
      ultimoEnviado = firma;
    } catch (e) { console.warn("Resumen no subió:", e?.message); }
    finally { enviando = false; }
  };

  vigilar();
  setTimeout(enviar, 20000);
  setInterval(enviar, CADA);
}
