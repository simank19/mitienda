// Orden del inventario, compartido por la PC y el celular.
// "modificado" se guarda en cada cambio de producto; los que no lo tienen usan la fecha de ingreso.
export const ORDENES = [
  { id: "az", texto: "A a Z" },
  { id: "ingresados", texto: "Recién ingresados" },
  { id: "modificados", texto: "Recién modificados" },
  { id: "departamento", texto: "Departamento" },
  { id: "existencia", texto: "Existencia (mayor a menor)" },
  { id: "precio", texto: "Precio (mayor a menor)" },
];

const ms = (d) => d?.toMillis?.() || 0;

export function ordenar(lista, clave) {
  const desc = (a) => String(a.descripcion || "");
  const copia = [...lista];
  switch (clave) {
    case "ingresados": return copia.sort((a, b) => ms(b.creado) - ms(a.creado));
    case "modificados": return copia.sort((a, b) => (ms(b.modificado) || ms(b.creado)) - (ms(a.modificado) || ms(a.creado)));
    case "departamento": return copia.sort((a, b) => String(a.departamento || "").localeCompare(String(b.departamento || ""), "es") || desc(a).localeCompare(desc(b), "es"));
    case "existencia": return copia.sort((a, b) => (b.existencia || 0) - (a.existencia || 0));
    case "precio": return copia.sort((a, b) => (b.precio || 0) - (a.precio || 0));
    default: return copia.sort((a, b) => desc(a).localeCompare(desc(b), "es"));
  }
}
