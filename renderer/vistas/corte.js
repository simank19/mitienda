import { collection, onSnapshot, query, where, addDoc, serverTimestamp } from "../firestore.js";
import { db } from "../firebase.js";
import { subirAhora } from "../nube.js";
import { porcionesPago, etiquetaPago, formatoCOP, hoyISO, fechaHoraTexto } from "../util.js";

const hora = (d) => (d ? d.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" }) : "—");

// Corte de cajero: solo las ventas del cajero en sesión, desde que inició su turno.
// Corte del día: todas las ventas del día y todos los cajeros.
export function renderCorte(vista) {
  window.__corteListo = false;
  let modo = "cajero";

  vista.innerHTML = `
    <h2>Corte</h2>
    <div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <button class="btn" id="btnCajero">Hacer corte de cajero</button>
      <button class="btn sec" id="btnDia">Hacer corte del día</button>
      <label>Día<input type="date" id="dia" value="${hoyISO()}" /></label>
      <span style="flex:1"></span>
      <button class="btn sec" id="imprimir">Imprimir</button>
      <button class="btn peligro" id="cerrar">Cerrar turno</button>
      <p id="msg" style="color:var(--ok);margin:0;width:100%"></p>
    </div>
    <div class="card">
      <h3 id="titulo" style="margin-top:0"></h3>
      <div id="rango" style="color:var(--suave);margin-bottom:12px"></div>
      <div class="corte-grid" id="cuerpo"></div>
    </div>`;

  const dia = vista.querySelector("#dia");
  const cuerpo = vista.querySelector("#cuerpo");
  const titulo = vista.querySelector("#titulo");
  const rango = vista.querySelector("#rango");
  const msg = vista.querySelector("#msg");
  let ventas = [];
  let compras = [];
  let abonos = [];
  let movs = [];
  const subs = [];

  const suscribir = () => {
    subs.splice(0).forEach((u) => u());
    subs.push(onSnapshot(query(collection(db, "ventas"), where("dia", "==", dia.value)), (s) => {
      ventas = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      window.__corteListo = true;
      pintar();
    }));
    subs.push(onSnapshot(query(collection(db, "compras"), where("dia", "==", dia.value)), (s) => {
      compras = s.docs.map((d) => d.data()); pintar();
    }));
    subs.push(onSnapshot(query(collection(db, "abonos"), where("dia", "==", dia.value)), (s) => {
      abonos = s.docs.map((d) => d.data()); pintar();
    }));
    subs.push(onSnapshot(query(collection(db, "caja_movimientos"), where("dia", "==", dia.value)), (s) => {
      movs = s.docs.map((d) => d.data()); pintar();
    }));
  };

  // Ventas que entran en el corte actual.
  // Ventas devueltas van aparte: no suman a ventas, pero sí restan del efectivo.
  function ventasDelCorte(devueltas = false) {
    const cajero = window.__cajero?.nombre || "";
    const inicio = window.__turno?.inicio;
    return ventas.filter((v) => !!v.devuelta === devueltas)
      .filter((v) => modo === "dia" || (v.cajero === cajero && (!inicio || !v.creado?.toDate || v.creado.toDate() >= inicio)));
  }

  // Entradas y salidas de efectivo (F7 y F8) del corte actual.
  function movimientosDelCorte() {
    if (modo === "dia") return movs;
    const cajero = window.__cajero?.nombre || "";
    return movs.filter((m) => m.cajero === cajero);
  }

  function calcular(lista, movsLista = [], devs = []) {
    const devolucionesTotal = devs.reduce((s, v) => s + (v.total || 0), 0);
    const devolucionesEfectivo = devs.reduce((s, v) => s + porcionesPago(v).filter((p) => p.metodo === "efectivo").reduce((t, p) => t + p.monto, 0), 0);
    const entradas = movsLista.filter((m) => m.tipo === "entrada").reduce((s, m) => s + (m.monto || 0), 0);
    const salidasCaja = movsLista.filter((m) => m.tipo === "salida").reduce((s, m) => s + (m.monto || 0), 0);
    const suma = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);
    const totalVentas = suma(lista, (v) => v.total);
    const ganancia = suma(lista, (v) => v.ganancia);
    const pagos = lista.flatMap((v) => porcionesPago(v));
    const por = (m) => suma(pagos.filter((p) => p.metodo === m), (p) => p.monto);
    const efectivoVentas = por("efectivo");
    const cambios = suma(lista, (v) => v.cambio);
    const efectivoAbonos = suma(abonos.filter((a) => a.metodo === "efectivo"), (a) => a.monto);
    const totalAbonos = suma(abonos, (a) => a.monto);
    const totalCompras = suma(compras, (c) => c.total);
    // Base de caja del turno; si no hay turno, la de Configuración.
    const baseInicial = window.__turno?.efectivoInicial ?? (window.__config?.efectivoInicial || 0);
    const enCaja = baseInicial + efectivoVentas - cambios + efectivoAbonos - totalCompras + entradas - salidasCaja - devolucionesEfectivo;
    const departamentos = {};
    lista.forEach((v) => (v.items || []).forEach((i) => {
      const k = i.departamento || "Sin Departamento";
      departamentos[k] = (departamentos[k] || 0) + (i.importe || 0);
    }));
    const impuestos = suma(lista, (v) => v.impuesto);
    const clientes = {};
    lista.forEach((v) => {
      const k = v.clienteNombre || "Público en general";
      clientes[k] = (clientes[k] || 0) + (v.total || 0);
    });
    const primera = lista.map((v) => v.creado?.toDate?.()).filter(Boolean).sort((a, b) => a - b)[0];
    const ultima = lista.map((v) => v.creado?.toDate?.()).filter(Boolean).sort((a, b) => b - a)[0];
    return {
      n: lista.length, totalVentas, ganancia, baseInicial, efectivoVentas, cambios, efectivoAbonos, totalAbonos,
      totalCompras, enCaja, departamentos, impuestos, clientes, primera, ultima, entradas, salidasCaja,
      devolucionesTotal, devolucionesEfectivo,
      efectivo: efectivoVentas,
      tarjeta: por("tarjeta"), credito: por("credito"), vales: por("vales"),
      transferencia: pagos.filter((p) => p.metodo === "transferencia").reduce((s, p) => s + p.monto, 0),
      cheque: por("cheque"),
    };
  }

  const fila = (t, v, clase = "") => `<div class="corte-fila ${clase}"><span>${t}</span><span>${formatoCOP(v)}</span></div>`;

  function pintar() {
    const lista = ventasDelCorte();
    const devs = ventasDelCorte(true);
    const c = calcular(lista, movimientosDelCorte(), devs);
    titulo.textContent = modo === "cajero"
      ? `Corte de cajero · ${window.__cajero?.nombre || "sin cajero"}`
      : `Corte del día · ${dia.value}`;
    rango.textContent = `De las ${hora(c.primera)} a las ${hora(c.ultima)} · ${c.n} ventas`;
    const top = Object.entries(c.clientes).sort((a, b) => b[1] - a[1]).slice(0, 5);
    cuerpo.innerHTML = `
      <div class="corte-col">
        ${fila("<strong>Ventas totales</strong>", c.totalVentas, "destacado")}
        <h4>Dinero en caja</h4>
        ${fila("Fondo de caja", c.baseInicial)}
        ${fila("Ventas en efectivo", c.efectivo)}
        ${fila("Abonos en efectivo", c.efectivoAbonos)}
        ${fila("Entradas de efectivo (F7)", c.entradas)}
        ${fila("Salidas de efectivo (F8)", -c.salidasCaja)}
        ${fila("Devoluciones en efectivo", -c.devolucionesEfectivo)}
        ${fila("Cambios entregados", -c.cambios)}
        ${fila("<strong>Efectivo esperado en caja</strong>", c.enCaja, "destacado")}
        <h4>Ventas por departamento</h4>
        ${Object.entries(c.departamentos).map(([k, v]) => fila(k, v)).join("") || `<p style="color:var(--suave)">No se registró ninguna venta.</p>`}
        <h4>Impuestos</h4>
        ${c.impuestos ? fila(window.__config?.impuestoNombre || "Impuesto incluido", c.impuestos) : `<p style="color:var(--suave)">No hubo ventas con impuesto.</p>`}
      </div>
      <div class="corte-col">
        ${fila("<strong>Ganancia</strong>", c.ganancia, "destacado")}
        <h4>Ventas por forma de pago</h4>
        ${fila("En efectivo", c.efectivo)}
        ${fila("Con tarjeta", c.tarjeta)}
        ${fila("A crédito", c.credito)}
        ${fila("Con vales de despensa", c.vales)}
        ${fila("Con transferencia", c.transferencia)}
        ${fila("Con cheque", c.cheque)}
        ${fila("Devoluciones de ventas", -c.devolucionesTotal)}
        <h4>Pagos de créditos</h4>
        ${c.totalAbonos ? fila("Abonos recibidos", c.totalAbonos) : `<p style="color:var(--suave)">No se recibieron pagos de créditos.</p>`}
        <h4>Compras del día</h4>
        ${fila("Total de compras", c.totalCompras)}
        <h4>Clientes con más ventas</h4>
        ${top.map(([k, v]) => fila(k, v)).join("") || `<p style="color:var(--suave)">Sin ventas.</p>`}
      </div>`;
  }

  function activarModo(m) {
    modo = m;
    vista.querySelector("#btnCajero").className = m === "cajero" ? "btn" : "btn sec";
    vista.querySelector("#btnDia").className = m === "dia" ? "btn" : "btn sec";
    pintar();
  }
  vista.querySelector("#btnCajero").addEventListener("click", () => activarModo("cajero"));
  vista.querySelector("#btnDia").addEventListener("click", () => activarModo("dia"));
  vista.querySelector("#imprimir").addEventListener("click", () => window.print());
  dia.addEventListener("change", suscribir);

  async function guardarCierre() {
    const lista = ventasDelCorte();
    const devs = ventasDelCorte(true);
    const c = calcular(lista, movimientosDelCorte(), devs);
    const horaArchivo = new Date().toTimeString().slice(0, 5).replace(":", "-");
    await addDoc(collection(db, "cortes"), {
      dia: dia.value, modo, ...c, primera: null, ultima: null,
      cajero: window.__cajero?.nombre || "",
      cerradoTexto: fechaHoraTexto(), creado: serverTimestamp(),
    });
    const correo = window.__config?.correoNotificaciones;
    if (correo) {
      await addDoc(collection(db, "mail"), {
        to: correo,
        message: {
          subject: `Corte ${modo === "cajero" ? "de cajero" : "del día"} ${dia.value} · ${formatoCOP(c.totalVentas)}`,
          text: `Ventas: ${c.n} por ${formatoCOP(c.totalVentas)}\nGanancia: ${formatoCOP(c.ganancia)}\nEfectivo esperado en caja: ${formatoCOP(c.enCaja)}\nCajero: ${window.__cajero?.nombre || "—"}\nCerrado: ${fechaHoraTexto()}`,
        },
      });
    }
    await window.mitienda?.guardarRespaldo?.(`corte-${modo}-${dia.value}-${horaArchivo}.json`, {
      modo, corte: { ...c, dia: dia.value, cerradoTexto: fechaHoraTexto() }, ventas: lista, compras, abonos, movimientos: movimientosDelCorte(),
    });
    msg.textContent = "Turno cerrado y respaldo guardado.";
    setTimeout(() => (msg.textContent = ""), 4000);
    // Cierre de la jornada: aquí se sube todo a Firebase (en segundo plano, la caja sigue funcionando)
    if (modo === "dia" && navigator.onLine) {
      msg.textContent = "Turno cerrado. Subiendo el día a la nube…";
      subirAhora(300000).then((ok) => { msg.textContent = ok ? "Día cerrado y subido a la nube ✓" : "Día cerrado. La subida no terminó; se reintenta al cerrar la app (o Alt+N)."; });
    }
  }
  vista.querySelector("#cerrar").addEventListener("click", guardarCierre);
  window.__cerrarTurno = guardarCierre;

  window.__unsubVista?.();
  window.__unsubVista = () => subs.splice(0).forEach((u) => u());
  suscribir();
  activarModo("cajero");
}
