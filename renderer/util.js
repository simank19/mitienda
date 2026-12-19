// Símbolo de moneda configurable en Configuración (por defecto $).
const NF = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 0 }); // crear el formateador es lento: uno solo
// Códigos de barras: se comparan solo letras y números. Algunos lectores (o la distribución del teclado)
// agregan una comilla, tilde, espacio o guion al final, y el producto «no existía».
export const limpiarCodigo = (c) => String(c ?? "").replace(/[^0-9a-z]/gi, "").toUpperCase();
export const mismoCodigo = (a, b) => { const x = limpiarCodigo(a); return !!x && x === limpiarCodigo(b); };

export function formatoCOP(valor) {
  const simbolo = window.__config?.simboloMoneda ?? "$";
  return simbolo + NF.format(Number(valor) || 0);
}

// Tablas largas (9.000+ productos): solo se dibujan las primeras filas y un botón «Ver más».
// Dibujar todo en cada cambio de existencias era lo que ponía lenta la PC.
export function pintarFilas(tbody, lista, fila, vacio, columnas) {
  const lim = Number(tbody.dataset.limite || 150);
  const parte = lista.length > lim ? lista.slice(0, lim) : lista;
  tbody.innerHTML = (parte.map(fila).join("") || (vacio ? `<tr><td colspan="${columnas}">${vacio}</td></tr>` : ""))
    + (lista.length > lim ? `<tr class="ver-mas"><td colspan="${columnas}" style="text-align:center;color:var(--suave)">Mostrando ${lim} de ${lista.length.toLocaleString("es-CO")} · escribe en la búsqueda para encontrar más rápido
      <button class="btn sec" data-ver-mas style="margin-left:8px">Ver ${Math.min(300, lista.length - lim)} más</button></td></tr>` : "");
  if (!tbody._verMas) {
    tbody._verMas = true;
    tbody.addEventListener("click", (e) => {
      if (!e.target.closest("[data-ver-mas]")) return;
      e.stopPropagation();
      tbody.dataset.limite = String(Number(tbody.dataset.limite || 150) + 300);
      tbody.dispatchEvent(new CustomEvent("repintar"));
    }, true);
  }
}

export function hoyISO(d = new Date()) {
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d - off).toISOString().slice(0, 10);
}

export function fechaHoraTexto(d = new Date()) {
  return d.toLocaleString("es-CO", { dateStyle: "short", timeStyle: "medium" });
}

export function sumarDias(iso, dias) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + dias);
  return hoyISO(d);
}

// Rango de fechas (AAAA-MM-DD) para un período que contiene la fecha dada.
// tipo: "dia" | "semana" | "mes" | "trimestre" | "semestre" | "anio"
export function rangoPeriodo(tipo, iso) {
  const base = new Date(iso + "T00:00:00");
  const y = base.getFullYear();
  const m = base.getMonth();
  let desde;
  let hasta;
  let etiqueta;
  switch (tipo) {
    case "semana": {
      const dow = (base.getDay() + 6) % 7; // lunes = 0
      desde = new Date(base);
      desde.setDate(base.getDate() - dow);
      hasta = new Date(desde);
      hasta.setDate(desde.getDate() + 6);
      etiqueta = `Semana del ${hoyISO(desde)} al ${hoyISO(hasta)}`;
      break;
    }
    case "mes":
      desde = new Date(y, m, 1);
      hasta = new Date(y, m + 1, 0);
      etiqueta = desde.toLocaleString("es-CO", { month: "long", year: "numeric" });
      break;
    case "trimestre": {
      const q = Math.floor(m / 3);
      desde = new Date(y, q * 3, 1);
      hasta = new Date(y, q * 3 + 3, 0);
      etiqueta = `T${q + 1} ${y}`;
      break;
    }
    case "semestre": {
      const s = m < 6 ? 0 : 1;
      desde = new Date(y, s * 6, 1);
      hasta = new Date(y, s * 6 + 6, 0);
      etiqueta = `S${s + 1} ${y}`;
      break;
    }
    case "anio":
      desde = new Date(y, 0, 1);
      hasta = new Date(y, 11, 31);
      etiqueta = `Año ${y}`;
      break;
    default:
      desde = base;
      hasta = base;
      etiqueta = base.toLocaleDateString("es-CO", { dateStyle: "full" });
  }
  return { desde: hoyISO(desde), hasta: hoyISO(hasta), etiqueta };
}

// Partes de una venta por forma de pago. Una venta mixta trae `pagos`; una venta simple no.
export function porcionesPago(v) {
  if (Array.isArray(v.pagos) && v.pagos.length) {
    return v.pagos.map((p) => ({ metodo: p.metodo, medio: p.medio || "", monto: Number(p.monto) || 0 }));
  }
  return [{ metodo: v.metodo, medio: v.medio || "", monto: Number(v.total) || 0 }];
}

// Etiqueta de un pago para reportes y tickets.
export function etiquetaPago(p) {
  if (p.metodo === "transferencia" && p.medio) return `Transferencia · ${p.medio}`;
  const nombres = { efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta", credito: "Crédito (fiado)", cheque: "Cheque", vales: "Vales de despensa" };
  return nombres[p.metodo] || p.metodo;
}
