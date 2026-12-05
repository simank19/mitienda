// Símbolo de moneda configurable en Configuración (por defecto $).
export function formatoCOP(valor) {
  const simbolo = window.__config?.simboloMoneda ?? "$";
  return simbolo + new Intl.NumberFormat("es-CO", { maximumFractionDigits: 0 }).format(Number(valor) || 0);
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
