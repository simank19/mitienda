// Promociones por producto. Se usan en la PC y en la caja del celular.
// Tipos:
//   nxm       → "Lleva N, paga M" (2x1 = lleva 2, paga 1; 3x2 = lleva 3, paga 2)
//   cantidad  → "N unidades por un precio especial" (3 por $10.000)
//   porcentaje → "Descuento en porcentaje" sobre el precio del producto

export const TIPOS_PROMO = [
  ["nxm", "Lleva N, paga M (ej. 2x1)"],
  ["cantidad", "N unidades por precio especial"],
  ["porcentaje", "Descuento en porcentaje"],
];

const numero = (v) => Number(v) || 0;

// Devuelve la promoción activa y vigente hoy para el producto, o null.
// hoy se pasa en formato AAAA-MM-DD (fecha local).
export function promoVigente(promos, productoId, hoy) {
  return (promos || []).find((p) =>
    p.activa !== false
    && p.productoId === productoId
    && (!p.fechaInicio || p.fechaInicio <= hoy)
    && (!p.fechaFin || p.fechaFin >= hoy)) || null;
}

// Texto corto de la regla, para la tabla de promociones y el carrito.
export function reglaPromo(p, formato) {
  if (!p) return "";
  if (p.tipo === "nxm") return `Lleva ${numero(p.n)} paga ${numero(p.valor)}`;
  if (p.tipo === "cantidad") return `${numero(p.n)} por ${formato(p.valor)}`;
  if (p.tipo === "porcentaje") return `${numero(p.valor)}% de descuento`;
  return "";
}

// Importe de una línea con su promoción. Nunca cobra más que el precio normal.
export function importeConPromo(precio, cantidad, promo) {
  const pr = numero(precio);
  const c = Math.max(0, Math.floor(numero(cantidad)));
  const base = pr * c;
  if (!promo || c === 0) return { importe: base, aplicada: false };

  let importe = base;
  if (promo.tipo === "nxm") {
    const n = numero(promo.n);
    const m = numero(promo.valor);
    if (n >= 2 && m >= 0 && m < n) {
      const grupos = Math.floor(c / n);
      const resto = c % n;
      importe = (grupos * m + resto) * pr;
    }
  } else if (promo.tipo === "cantidad") {
    const n = numero(promo.n);
    const precioPaquete = numero(promo.valor);
    if (n >= 2 && precioPaquete > 0) {
      const grupos = Math.floor(c / n);
      const resto = c % n;
      importe = grupos * precioPaquete + resto * pr;
    }
  } else if (promo.tipo === "porcentaje") {
    const pct = Math.min(100, Math.max(0, numero(promo.valor)));
    importe = base * (1 - pct / 100);
  }

  importe = Math.min(base, Math.round(importe));
  return { importe, aplicada: importe < base };
}
