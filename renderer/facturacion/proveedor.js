// Punto de conexión para el proveedor tecnológico de factura electrónica (DIAN).
//
// Para integrar un proveedor, crear un archivo renderer/facturacion/<nombre>.js con:
//
//   import { registrarProveedor } from "./proveedor.js";
//   registrarProveedor("<clave>", {
//     nombre: "Nombre visible",
//     // documento: el objeto de documento.js. ajustes: config.facturacion (credenciales, ambiente).
//     // Debe devolver { numero, cufe, urlPdf } si el proveedor aceptó la factura.
//     async emitir(documento, ajustes) { ... },
//   });
//
// Y importarlo una vez en renderer/facturacion/index.js. Después, en Configuración se elige la clave.
// Las credenciales del proveedor se guardan en config.facturacion, nunca en el código.

const proveedores = new Map();

export function registrarProveedor(clave, implementacion) {
  if (!clave || typeof implementacion?.emitir !== "function") {
    throw new Error("Proveedor de facturación inválido.");
  }
  proveedores.set(clave, implementacion);
}

export function proveedoresDisponibles() {
  return [...proveedores].map(([clave, p]) => ({ clave, nombre: p.nombre || clave }));
}

// Envía el documento al proveedor configurado. Si no hay proveedor, avisa sin enviar nada.
export async function emitirFactura(documento, cfg = {}) {
  const ajustes = cfg.facturacion || {};
  const clave = ajustes.proveedor;
  if (!clave || clave === "ninguno") {
    throw new Error("La factura electrónica aún no tiene proveedor conectado. Esta venta sigue como factura interna.");
  }
  const p = proveedores.get(clave);
  if (!p) throw new Error(`El proveedor "${clave}" no está instalado en esta versión de mitienda.`);
  return p.emitir(documento, ajustes);
}
