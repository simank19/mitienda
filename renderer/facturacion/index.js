// Proveedores de factura electrónica instalados en esta versión.
// Al integrar un proveedor, importarlo aquí (por ejemplo: import "./<nombre>.js";).
// Mientras la lista esté vacía, las ventas siguen como factura interna.
export { emitirFactura, proveedoresDisponibles } from "./proveedor.js";
export { construirDocumento, problemasDocumento } from "./documento.js";
