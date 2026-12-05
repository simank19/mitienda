import * as XLSX from "xlsx";
import { getDocs, collection, query, orderBy } from "firebase/firestore";
import { db } from "../firebase.js";
import { hoyISO } from "../util.js";

const COLUMNAS = [
  { campo: "codigo", titulo: "Código" },
  { campo: "descripcion", titulo: "Descripción" },
  { campo: "departamento", titulo: "Departamento" },
  { campo: "costo", titulo: "Costo" },
  { campo: "precio", titulo: "Precio" },
  { campo: "existencia", titulo: "Existencia" },
  { campo: "perecedero", titulo: "Perecedero" },
  { campo: "vencimiento", titulo: "Vencimiento" },
  { campo: "fechaIngreso", titulo: "Fecha ingreso" },
  { campo: "ingresoTexto", titulo: "Fecha y hora ingreso" },
];

// Exporta el inventario (hoja Inventario) y todos los movimientos (hoja Kárdex).
export async function exportarInventario(productos) {
  const libro = XLSX.utils.book_new();

  const filas = productos.map((p) => ({
    "Código": p.codigo || "",
    "Descripción": p.descripcion || "",
    "Departamento": p.departamento || "",
    "Costo promedio": p.costo ?? 0,
    "Precio venta": p.precio ?? 0,
    "Inv. mínimo": p.minimo ?? 3,
    "Ganancia por unidad": Math.round(((p.precio || 0) - (p.costo || 0)) * 100) / 100,
    "Margen %": p.precio ? Math.round((((p.precio || 0) - (p.costo || 0)) / p.precio) * 1000) / 10 : 0,
    "Valor costo total": Math.round((p.costo || 0) * (p.existencia || 0) * 100) / 100,
    "Valor venta total": Math.round((p.precio || 0) * (p.existencia || 0) * 100) / 100,
    "Existencia": p.existencia ?? 0,
    "Perecedero": p.perecedero ? "Sí" : "No",
    "Vencimiento": p.vencimiento || "",
    "Fecha ingreso": p.fechaIngreso || "",
    "Fecha y hora ingreso": p.ingresoTexto || "",
    "En papelera": p.activo === false ? "Sí" : "No",
  }));
  XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas), "Inventario");

  const nombres = new Map(productos.map((p) => [p.id, p.descripcion || p.id]));
  const movs = await getDocs(query(collection(db, "movimientos"), orderBy("fecha", "desc")));
  const kardex = movs.docs.map((d) => {
    const m = d.data();
    return {
      "Fecha y hora": m.fechaTexto || "",
      "Producto": nombres.get(m.productoId) || m.productoId,
      "Tipo": m.tipo,
      "Cantidad": m.cantidad,
      "Existencia resultante": m.existenciaResultante ?? "",
      "Nota": m.nota || "",
    };
  });
  XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(kardex), "Kárdex");

  XLSX.writeFile(libro, `inventario-${hoyISO()}.xlsx`);
}

// Importa productos desde la primera hoja. Devuelve cuántos se crearon.
// `alta` es la función que guarda cada producto válido.
export async function importarInventarioDesdeArchivo(file, alta) {
  const buffer = await file.arrayBuffer();
  const libro = XLSX.read(buffer, { type: "array", cellDates: true });
  const hoja = libro.Sheets[libro.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json(hoja, { defval: "" });

  let creados = 0;
  const errores = [];
  for (let i = 0; i < filas.length; i++) {
    const fila = filas[i];
    const r = normalizar(fila);
    if (!r.descripcion) { errores.push(`Fila ${i + 2}: falta la descripción`); continue; }
    if (r.perecedero && !r.vencimiento) { errores.push(`Fila ${i + 2}: perecedero sin vencimiento`); continue; }
    await alta(r);
    creados++;
  }
  if (errores.length) console.warn("Filas omitidas:\n" + errores.join("\n"));
  return creados;
}

function normalizar(fila) {
  const get = (...nombres) => {
    for (const n of nombres) {
      const k = Object.keys(fila).find((c) => c.trim().toLowerCase() === n.toLowerCase());
      if (k !== undefined) return fila[k];
    }
    return "";
  };
  const perecedero = String(get("Perecedero")).trim().toLowerCase();
  return {
    codigo: String(get("Código", "Codigo")).trim(),
    descripcion: String(get("Descripción", "Descripcion")).trim(),
    departamento: String(get("Departamento")).trim(),
    costo: Number(get("Costo promedio", "Costo", "Costo de compra")) || 0,
    precio: Number(get("Precio venta", "Precio")) || 0,
    minimo: Number(get("Inv. mínimo", "Minimo")) || 3,
    existencia: Number(get("Existencia")) || 0,
    perecedero: perecedero === "sí" || perecedero === "si" || perecedero === "true",
    vencimiento: fechaISO(get("Vencimiento")),
  };
}

// Acepta fecha tipo Date (celda de Excel), número serial de Excel o texto AAAA-MM-DD.
function fechaISO(v) {
  if (!v) return "";
  if (v instanceof Date) return hoyISO(v);
  if (typeof v === "number") {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return hoyISO(d);
  }
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}
