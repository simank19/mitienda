// Armado del documento de factura electrónica a partir de una venta.
// No depende de ningún proveedor: el proveedor recibe este objeto ya listo.
// Los precios de mitienda incluyen el impuesto; aquí se separa la base gravable y el IVA.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Separa un valor con impuesto incluido en base gravable + impuesto.
export function desglose(valorConImpuesto, tasaPorcentaje) {
  const total = r2(valorConImpuesto);
  const tasa = Number(tasaPorcentaje) || 0;
  if (tasa <= 0) return { base: total, impuesto: 0 };
  const base = r2(total / (1 + tasa / 100));
  return { base, impuesto: r2(total - base) };
}

// Venta -> documento. emisor viene de la configuración de la tienda;
// cliente es el documento del cliente (o null para consumidor final).
export function construirDocumento(venta, cfg = {}, cliente = null, numero = "") {
  const tasa = Number(cfg.impuestoTasa) || 0;
  const lineas = (venta.items || []).map((i) => {
    const importe = r2(i.importe ?? (Number(i.precio) || 0) * (Number(i.cantidad) || 0));
    const { base, impuesto } = desglose(importe, tasa);
    return {
      codigo: i.codigo || "",
      descripcion: i.descripcion || "",
      cantidad: Number(i.cantidad) || 0,
      precioUnitario: r2((Number(i.precio) || 0)),
      baseGravable: base,
      tasaImpuesto: tasa,
      valorImpuesto: impuesto,
      total: importe,
    };
  });
  const subtotal = r2(lineas.reduce((s, l) => s + l.baseGravable, 0));
  const impuesto = r2(lineas.reduce((s, l) => s + l.valorImpuesto, 0));
  const total = r2(lineas.reduce((s, l) => s + l.total, 0));

  const formas = (venta.pagos && venta.pagos.length)
    ? venta.pagos.map((p) => ({ metodo: p.metodo, monto: r2(p.monto) }))
    : [{ metodo: venta.metodo || "efectivo", monto: total }];

  return {
    tipo: "factura",
    numero,
    fecha: venta.dia || "",
    fechaTexto: venta.fechaTexto || "",
    ventaId: venta.id || "",
    emisor: {
      nombre: cfg.nombre || "",
      nit: cfg.nit || "",
      direccion: cfg.direccion || "",
      telefono: cfg.telefono || "",
    },
    adquirente: cliente
      ? {
        nombre: cliente.nombre || "",
        tipoDocumento: cliente.tipoDocumento || "CC",
        documento: cliente.documento || "",
        direccion: cliente.domicilio1 || cliente.direccion || "",
        ciudad: cliente.municipio || "",
        correo: cliente.correo || "",
      }
      : { nombre: "Consumidor final", tipoDocumento: "CC", documento: "222222222222", direccion: "", ciudad: "", correo: "" },
    lineas,
    totales: { subtotal, impuesto, total, tasaImpuesto: tasa },
    formasPago: formas,
  };
}

// Revisa que el documento tenga lo mínimo antes de enviarlo. Devuelve lista de problemas.
export function problemasDocumento(doc) {
  const p = [];
  if (!doc.emisor.nit) p.push("Falta el NIT de la tienda en Configuración → Datos de la tienda.");
  if (!doc.emisor.nombre) p.push("Falta el nombre de la tienda en Configuración → Datos de la tienda.");
  if (!doc.lineas.length) p.push("La venta no tiene artículos.");
  if (doc.adquirente.documento !== "222222222222" && !doc.adquirente.documento) p.push("El cliente no tiene cédula o NIT.");
  if (doc.totales.total <= 0) p.push("El total de la factura debe ser mayor a cero.");
  return p;
}
