// Cálculos de costo y ganancia, igual que en el punto de venta de referencia.

// Costo promedio ponderado al recibir mercancía.
// Ej.: 10 en existencia a $15 + 10 nuevas a $18  =>  $16.50
export function costoPromedio(existenciaAnt, costoAnt, cantidadNueva, costoCompra) {
  const total = existenciaAnt + cantidadNueva;
  if (total <= 0) return costoCompra;
  return (existenciaAnt * costoAnt + cantidadNueva * costoCompra) / total;
}

// Ganancia por unidad: precio de venta menos costo promedio.
export function gananciaUnitaria(precioVenta, costo) {
  return (Number(precioVenta) || 0) - (Number(costo) || 0);
}

// Margen de ganancia sobre el precio de venta, en porcentaje.
export function margenPorcentaje(precioVenta, costo) {
  const p = Number(precioVenta) || 0;
  if (p <= 0) return 0;
  return (gananciaUnitaria(p, costo) / p) * 100;
}

export function redondear2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}
