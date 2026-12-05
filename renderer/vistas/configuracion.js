import { addDoc, collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firebase.js";
import { fechaHoraTexto, hoyISO } from "../util.js";
import { importarInventarioDesdeArchivo } from "./excel.js";
import { listarCajeros, crearCajero, eliminarCajero } from "../login.js";

const FORMAS = [["efectivo", "Efectivo"], ["transferencia", "Transferencia"], ["tarjeta", "Tarjeta"], ["credito", "Crédito (fiado)"]];

const LISTO = [
  ["Lector de códigos", "Funciona como lector USB o Bluetooth en modo teclado. En el celular se usa la cámara."],
  ["Nube", "Los datos se sincronizan con Firebase en tiempo real."],
  ["Respaldo automático", "Cada cobro y cada cierre de turno se respalda en la PC; opcionalmente, un respaldo diario del inventario."],
  ["Compras y proveedores", "La lista de proveedores de esta pantalla aparece al registrar compras."],
];
const NO_DISPONIBLE = [
  ["Cajón de dinero", "Necesita el comando de la impresora térmica conectada directamente. No está implementado."],
  ["Báscula", "Necesita el controlador del equipo. No está implementado."],
  ["Terminal TPV", "Necesita integración con el datáfono del banco. No está implementado."],
  ["Recargas electrónicas", "Necesita contrato con el proveedor de recargas. No está implementado."],
  ["Pago de servicios", "Necesita contrato con el operador de pagos. No está implementado."],
  ["Notificaciones por correo", "Necesita un servicio de correo en la nube. No está implementado."],
  ["Actualizaciones automáticas", "Necesita publicar versiones con actualizador integrado. No está implementado."],
];

export function renderConfiguracion(vista) {
  vista.innerHTML = `
    <h2>Configuración</h2>
    <div class="card">
      <h3 style="margin-top:0">Datos de la tienda y logotipo</h3>
      <form id="fConfig" class="grid-form">
        <label>Nombre de la tienda<input name="nombre" /></label>
        <label>NIT o documento<input name="nit" /></label>
        <label>Dirección<input name="direccion" /></label>
        <label>Teléfono<input name="telefono" /></label>
        <label>Logotipo (PNG o JPG)<input type="file" name="logoArchivo" accept="image/*" /></label>
        <div><img id="logoVista" alt="" style="max-height:60px;background:#fff;padding:4px;border-radius:6px" hidden /></div>

        <h3 style="grid-column:1/-1;margin:10px 0 0">Ticket</h3>
        <label>Ancho del ticket
          <select name="ticketAncho"><option value="80">80 mm</option><option value="58">58 mm</option></select>
        </label>
        <label>Encabezado del ticket<input name="ticketEncabezado" placeholder="Ej. Régimen simplificado" /></label>
        <label>Mensaje al pie<input name="pie" placeholder="Gracias por su compra" /></label>
        <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="mostrarNit" /> Mostrar NIT en el ticket</label>

        <h3 style="grid-column:1/-1;margin:10px 0 0">Formas de pago</h3>
        <div style="grid-column:1/-1;display:flex;gap:14px;flex-wrap:wrap">
          ${FORMAS.map(([k, t]) => `<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="forma_${k}" /> ${t}</label>`).join("")}
        </div>
        <label style="grid-column:1/-1">Medios de transferencia (separados por coma)
          <input name="mediosTransferencia" placeholder="Nequi, Daviplata, Bre-B, Otro" />
        </label>

        <h3 style="grid-column:1/-1;margin:10px 0 0">Impuestos, moneda y caja</h3>
        <label>Nombre del impuesto<input name="impuestoNombre" placeholder="IVA" /></label>
        <label>Tasa incluida en el precio (%)<input name="impuestoTasa" type="number" min="0" step="0.01" /></label>
        <label>Símbolo de moneda<input name="simboloMoneda" placeholder="$" /></label>
        <label>Base inicial de caja (efectivo)<input name="efectivoInicial" type="number" min="0" step="1" /></label>

        <h3 style="grid-column:1/-1;margin:10px 0 0">Catálogos</h3>
        <label style="grid-column:1/-1">Unidades de medida (separadas por coma)
          <input name="unidades" placeholder="Pieza, Kg, Litro, Caja, Paquete" />
        </label>
        <label style="grid-column:1/-1">Proveedores (separados por coma)<input name="proveedores" /></label>

        <h3 style="grid-column:1/-1;margin:10px 0 0">Impresora y respaldo</h3>
        <label>Impresora de tickets<select name="impresora"><option value="">Preguntar al imprimir</option></select></label>
        <div style="display:flex;align-items:end"><button type="button" class="btn sec" id="btnImpresoras">Buscar impresoras</button></div>
        <label style="grid-column:1/-1;flex-direction:row;align-items:center;gap:6px">
          <input type="checkbox" name="respaldoAutoDiario" /> Respaldo diario del inventario al iniciar sesión
        </label>

        <div style="grid-column:1/-1;display:flex;gap:10px;align-items:center">
          <button class="btn" type="submit">Guardar configuración</button>
          <span id="msg" style="color:var(--ok)"></span>
        </div>
      </form>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Cajeros</h3>
      <p style="color:var(--suave);font-size:13px;margin-top:0">Cada cajero inicia sesión con su usuario y contraseña. Al cerrar turno vuelve la pantalla de inicio de sesión.</p>
      <div style="overflow:auto"><table>
        <thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th></th></tr></thead>
        <tbody id="cajeros"></tbody>
      </table></div>
      <form id="fCajero" class="grid-form" style="margin-top:12px">
        <label>Nombre<input name="nombre" required /></label>
        <label>Usuario<input name="usuario" required placeholder="ej. maria" /></label>
        <label>Contraseña<input name="clave" type="password" required /></label>
        <label>Rol
          <select name="rol"><option value="cajero">Cajero</option><option value="admin">Administrador</option></select>
        </label>
        <div style="display:flex;align-items:end"><button class="btn" type="submit">Agregar cajero</button></div>
      </form>
      <p id="msgCajero"></p>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Importar inventario desde Eleventa</h3>
      <p style="color:var(--suave);font-size:13px;margin-top:0">Sube el Excel o CSV exportado desde Eleventa. Columnas: Código, Descripción, Departamento, Costo, Precio, Existencia, Perecedero, Vencimiento, Inv. mínimo.</p>
      <div style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
        <input type="file" id="archivo" accept=".xlsx,.xls,.csv" />
        <button class="btn" id="btnImportar">Importar</button>
      </div>
      <p id="msgImport"></p>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Funciones de Eleventa</h3>
      <table>
        <thead><tr><th>Función</th><th>Estado</th><th>Detalle</th></tr></thead>
        <tbody>
          ${LISTO.map(([n, d]) => `<tr><td>${n}</td><td style="color:var(--ok)">Listo</td><td>${d}</td></tr>`).join("")}
          ${NO_DISPONIBLE.map(([n, d]) => `<tr><td>${n}</td><td style="color:var(--alerta)">Pendiente</td><td>${d}</td></tr>`).join("")}
        </tbody>
      </table>
    </div>`;

  // ---- Configuración de la tienda ----
  const form = vista.querySelector("#fConfig");
  const msg = vista.querySelector("#msg");
  const logoVista = vista.querySelector("#logoVista");
  let logo = "";
  let cargado = false;

  onSnapshot(doc(db, "config", "tienda"), (snap) => {
    if (cargado) return; // no sobrescribe lo que el usuario está escribiendo
    cargado = true;
    const c = snap.data() || {};
    logo = c.logo || "";
    ["nombre", "nit", "direccion", "telefono", "pie", "ticketEncabezado", "impuestoNombre", "simboloMoneda"]
      .forEach((k) => (form[k].value = c[k] || ""));
    form.ticketAncho.value = c.ticketAncho || "80";
    form.impuestoTasa.value = c.impuestoTasa ?? "";
    form.efectivoInicial.value = c.efectivoInicial ?? "";
    form.mostrarNit.checked = !!c.mostrarNit;
    form.respaldoAutoDiario.checked = !!c.respaldoAutoDiario;
    FORMAS.forEach(([k]) => (form[`forma_${k}`].checked = (c.formasPago?.[k] ?? true)));
    form.mediosTransferencia.value = (c.mediosTransferencia || ["Nequi", "Daviplata", "Bre-B", "Otro"]).join(", ");
    form.unidades.value = (c.unidades || ["Pieza", "Kg", "Litro", "Caja", "Paquete"]).join(", ");
    form.proveedores.value = (c.proveedores || []).join(", ");
    if (logo) { logoVista.src = logo; logoVista.hidden = false; }
    llenarImpresoras(c.impresora || "");
  });

  const leerArchivo = (file) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("No se pudo leer el logotipo."));
    r.readAsDataURL(file);
  });

  // Reduce el logotipo a 300 px de ancho para que el documento no crezca demasiado.
  async function reducirLogo(file) {
    const url = await leerArchivo(file);
    const img = new Image();
    img.src = url;
    await img.decode();
    const escala = Math.min(1, 300 / img.width);
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * escala);
    c.height = Math.round(img.height * escala);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  }

  form.logoArchivo.addEventListener("change", async () => {
    const file = form.logoArchivo.files[0];
    if (!file) return;
    try {
      logo = await reducirLogo(file);
      logoVista.src = logo;
      logoVista.hidden = false;
    } catch (err) {
      alert(err.message);
    }
  });

  async function llenarImpresoras(actual) {
    const sel = form.impresora;
    if (!window.mitienda?.impresion) return;
    try {
      const lista = await window.mitienda.impresion.listar();
      sel.innerHTML = `<option value="">Preguntar al imprimir</option>` +
        lista.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
      if (actual && !lista.includes(actual)) sel.innerHTML += `<option value="${esc(actual)}">${esc(actual)} (no encontrada)</option>`;
      sel.value = actual;
    } catch (err) {
      msg.textContent = "No se pudieron listar las impresoras: " + err.message;
    }
  }
  vista.querySelector("#btnImpresoras").addEventListener("click", () => llenarImpresoras(form.impresora.value));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const formasPago = Object.fromEntries(FORMAS.map(([k]) => [k, form[`forma_${k}`].checked]));
    if (!Object.values(formasPago).some(Boolean)) {
      alert("Activa al menos una forma de pago.");
      return;
    }
    const lista = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
    await setDoc(doc(db, "config", "tienda"), {
      nombre: form.nombre.value.trim(),
      nit: form.nit.value.trim(),
      direccion: form.direccion.value.trim(),
      telefono: form.telefono.value.trim(),
      pie: form.pie.value.trim(),
      logo,
      ticketAncho: form.ticketAncho.value,
      ticketEncabezado: form.ticketEncabezado.value.trim(),
      mostrarNit: form.mostrarNit.checked,
      formasPago,
      mediosTransferencia: lista(form.mediosTransferencia.value),
      impuestoNombre: form.impuestoNombre.value.trim(),
      impuestoTasa: Number(form.impuestoTasa.value) || 0,
      simboloMoneda: form.simboloMoneda.value.trim() || "$",
      efectivoInicial: Number(form.efectivoInicial.value) || 0,
      unidades: lista(form.unidades.value),
      proveedores: lista(form.proveedores.value),
      impresora: form.impresora.value,
      respaldoAutoDiario: form.respaldoAutoDiario.checked,
      actualizado: serverTimestamp(),
    }, { merge: true });
    msg.textContent = "Configuración guardada.";
    setTimeout(() => (msg.textContent = ""), 2500);
  });

  // ---- Cajeros ----
  const tbodyC = vista.querySelector("#cajeros");
  const fCajero = vista.querySelector("#fCajero");
  const msgC = vista.querySelector("#msgCajero");

  const avisoC = (texto, ok) => {
    msgC.textContent = texto;
    msgC.style.color = ok ? "var(--ok)" : "var(--alerta)";
  };

  async function pintarCajeros() {
    try {
      const lista = await listarCajeros();
      tbodyC.innerHTML = lista.map((c) => `<tr>
        <td>${esc(c.nombre)}</td>
        <td>${esc(c.id)}</td>
        <td>${c.rol === "admin" ? "Administrador" : "Cajero"}</td>
        <td class="num"><button class="btn peligro" data-id="${esc(c.id)}">Quitar</button></td>
      </tr>`).join("") || `<tr><td colspan="4">Sin cajeros</td></tr>`;
    } catch (e) {
      avisoC("No se pudo cargar los cajeros: " + e.message, false);
    }
  }

  tbodyC.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-id]");
    if (!b) return;
    const id = b.dataset.id;
    if (id === window.__cajero?.id) {
      avisoC("No puedes quitar al cajero con el que tienes la sesión abierta.", false);
      return;
    }
    const lista = await listarCajeros();
    const quien = lista.find((c) => c.id === id);
    const admins = lista.filter((c) => c.rol === "admin").length;
    if (quien?.rol === "admin" && admins <= 1) {
      avisoC("Debe quedar al menos un administrador.", false);
      return;
    }
    if (!confirm(`¿Quitar a ${quien?.nombre || id}? Ya no podrá iniciar sesión.`)) return;
    await eliminarCajero(id);
    avisoC("Cajero quitado.", true);
    pintarCajeros();
  });

  fCajero.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = new FormData(fCajero);
    try {
      await crearCajero({ nombre: d.get("nombre"), usuario: d.get("usuario"), clave: d.get("clave"), rol: d.get("rol") });
      fCajero.reset();
      avisoC("Cajero agregado.", true);
      pintarCajeros();
    } catch (err) {
      avisoC(err.message, false);
    }
  });

  pintarCajeros();

  // ---- Importar desde Eleventa ----
  const msgI = vista.querySelector("#msgImport");
  vista.querySelector("#btnImportar").addEventListener("click", async () => {
    const file = vista.querySelector("#archivo").files[0];
    if (!file) { msgI.textContent = "Elige un archivo primero."; return; }
    msgI.textContent = "Importando…";
    try {
      const n = await importarInventarioDesdeArchivo(file, altaProducto);
      msgI.textContent = `Se importaron ${n} productos. Revisa la consola si alguna fila se omitió.`;
    } catch (err) {
      msgI.textContent = "No se pudo importar: " + err.message;
    }
  });
}

// Guarda un producto importado y su existencia inicial en el kárdex.
async function altaProducto(r) {
  const ref = await addDoc(collection(db, "productos"), {
    codigo: r.codigo, descripcion: r.descripcion, departamento: r.departamento,
    costo: r.costo, precio: r.precio, minimo: r.minimo, existencia: r.existencia,
    perecedero: r.perecedero, vencimiento: r.vencimiento, unidad: "Pieza",
    activo: true, fechaIngreso: hoyISO(), ingresoTexto: fechaHoraTexto(), creado: serverTimestamp(),
  });
  if (r.existencia > 0) {
    await addDoc(collection(db, "movimientos"), {
      productoId: ref.id, tipo: "inicial", cantidad: r.existencia, sentido: "+",
      existenciaAnterior: 0, existenciaResultante: r.existencia,
      precioVenta: r.precio, costoPromedio: r.costo, motivo: "Importado desde Eleventa",
      dia: hoyISO(), fecha: serverTimestamp(), fechaTexto: fechaHoraTexto(),
    });
  }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
