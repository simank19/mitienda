import { addDoc, collection, doc, onSnapshot, serverTimestamp, setDoc } from "../firestore.js";
import { db } from "../firebase.js";
import { fechaHoraTexto, hoyISO } from "../util.js";
import { importarInventarioDesdeArchivo } from "./excel.js";
import { listarCajeros, crearCajero, eliminarCajero } from "../login.js";
import { abrirFicha, abrirFuncionesCajero, FICHAS } from "./fichas.js";

const FORMAS = [["efectivo", "Efectivo"], ["transferencia", "Transferencia"], ["tarjeta", "Tarjeta"], ["cheque", "Cheque"], ["vales", "Vales de despensa"], ["credito", "Crédito (fiado)"]];

const LISTO = [
  ["Lector de códigos", "Funciona como lector USB o Bluetooth en modo teclado. En el celular se usa la cámara."],
  ["Nube", "Los datos se sincronizan con Firebase en tiempo real."],
  ["Respaldo automático", "Cada cobro y cada cierre de turno se respalda en la PC; opcionalmente, un respaldo diario del inventario."],
  ["Compras y proveedores", "La lista de proveedores de esta pantalla aparece al registrar compras."],
  ["Cajón de dinero", "Se abre con el pulso ESC/POS que la impresora envía por su puerto de cajón (probado con DigitalPOS DIG-K200L de 80 mm, USB). Requiere Windows y la impresora instalada con su nombre."],
  ["Notificaciones por correo", "Envía el corte de cada cierre de turno al correo configurado. Requiere la extensión Trigger Email de Firebase con la colección mail."],
  ["Actualizaciones automáticas", "Se buscan en GitHub Releases al abrir la app y cada 4 horas; se instalan al reiniciar."],
  ["Opciones, folios y cajas", "Se configuran desde su ficha en esta pantalla."],
];
const NO_DISPONIBLE = [
  ["Báscula", "Se guarda su configuración. Falta el controlador del equipo para leer el peso."],
  ["Terminal TPV", "Se guarda su configuración. Falta la integración con el datáfono del banco."],
  ["Recargas electrónicas", "Se guarda su configuración. Falta el contrato con el proveedor de recargas."],
  ["Pago de servicios", "Se guarda su configuración. Falta el contrato con el operador de pagos."],
];


// Cuadrícula de opciones, igual que la pantalla de Eleventa. Cada opción muestra su estado real
// y, si ya tiene sección en esta pantalla, al tocarla baja hasta ella.
const OPCIONES = [
  ["General", "Opciones habilitadas", "Listo", null, "Elige qué módulos aparecen en el menú."],
  ["General", "Cajeros", "Listo", "Cajeros", "Agregar, quitar y dar acceso con usuario y contraseña."],
  ["General", "Base de Datos", "Listo", "Nube de mitienda", "Datos en la nube de Firebase; respaldos en la PC."],
  ["General", "Facturación", "Falta proveedor", null, "Documento listo para la DIAN. Falta conectar el proveedor tecnológico."],
  ["General", "Modificar Folios", "Listo", null, "Prefijo y número siguiente de tickets y facturas."],
  ["General", "Administrar Cajas", "Listo", null, "Cajas para vincular celulares: agregar, activar o quitar."],
  ["Personalización", "Logotipo del Programa", "Listo", "Datos de la tienda", "Logotipo para el ticket y la pantalla."],
  ["Personalización", "Ticket", "Listo", "Ticket", "Ancho, encabezado y pie del ticket."],
  ["Personalización", "Formas de Pago", "Listo", "Formas de pago", "Efectivo, transferencia, tarjeta, cheque, vales y crédito."],
  ["Personalización", "Impuestos", "Listo", "Impuestos", "Tasa incluida en el precio, por ejemplo IVA 19 %."],
  ["Personalización", "Corte", "Listo", "Impuestos, moneda y caja", "Base inicial de caja del turno."],
  ["Personalización", "Símbolo de Moneda", "Listo", "Impuestos, moneda y caja", "Símbolo que aparece en precios y tickets."],
  ["Personalización", "Unidades de Medida", "Listo", "Catálogos", "Lista de unidades para los productos."],
  ["Dispositivos", "Impresora de Tickets", "Listo", "Impresora y respaldo", "Impresora térmica de 80 o 58 mm."],
  ["Dispositivos", "Lector de Códigos", "Listo", "Funciones de Eleventa", "Lector USB o Bluetooth en modo teclado; en el celular, la cámara."],
  ["Dispositivos", "Cajón de Dinero", "Listo", "Impresora y respaldo", "Se abre con F12 o al cobrar en efectivo."],
  ["Dispositivos", "Báscula", "Falta controlador", null, "Guarda la configuración; falta el controlador del equipo."],
  ["Dispositivos", "Terminal TPV", "Falta contrato", null, "Guarda la configuración; falta la integración con el datáfono."],
  ["Servicios", "Recargas Electrónicas", "Falta contrato", null, "Guarda la configuración; falta el contrato con el proveedor."],
  ["Servicios", "Pago de Servicios", "Falta contrato", null, "Guarda la configuración; falta el contrato con el operador."],
  ["Servicios", "Compras / Proveedores", "Listo", "Catálogos", "Lista de proveedores para las compras."],
  ["Servicios", "Nube mitienda", "Listo", "Nube de mitienda", "Sincronización en tiempo real con Firebase."],
  ["Servicios", "Notificaciones por Correo", "Listo", "Impresora y respaldo", "Correo con el corte de cada cierre de turno."],
  ["Mantenimiento", "Respaldo Automático", "Listo", "Impresora y respaldo", "Cada cobro, cada cierre y un respaldo diario del inventario."],
  ["Mantenimiento", "Actualizaciones Automáticas", "Listo", null, "Se buscan versiones nuevas en GitHub Releases."],
];

// Icono de cada grupo y de cada opción (emoji, igual que el menú principal).
const ICONO_GRUPO = { General: "🏢", Personalización: "🎨", Dispositivos: "🖨️", Servicios: "🧩", Mantenimiento: "🛠️" };
const ICONO_OPCION = {
  "Opciones habilitadas": "🧭", "Cajeros": "👥", "Base de Datos": "🗄️", "Facturación": "📄",
  "Modificar Folios": "🔢", "Administrar Cajas": "📱", "Logotipo del Programa": "🖼️", "Ticket": "🎫",
  "Formas de Pago": "💳", "Impuestos": "💲", "Corte": "🧮", "Símbolo de Moneda": "💱",
  "Unidades de Medida": "📏", "Impresora de Tickets": "🖨️", "Lector de Códigos": "📷", "Cajón de Dinero": "💵",
  "Báscula": "⚖️", "Terminal TPV": "🏧", "Recargas Electrónicas": "📶", "Pago de Servicios": "💡",
  "Compras / Proveedores": "🚚", "Nube mitienda": "☁️", "Notificaciones por Correo": "✉️",
  "Respaldo Automático": "💾", "Actualizaciones Automáticas": "🔄",
};

function cuadriculaHTML() {
  const grupos = [...new Set(OPCIONES.map((o) => o[0]))];
  return grupos.map((g) => `
    <h4 class="grupo-config"><span aria-hidden="true">${ICONO_GRUPO[g] || "⚙️"}</span> ${g}</h4>
    <div class="cuadricula">${OPCIONES.filter((o) => o[0] === g).map(([, nombre, estado]) => `
      <button type="button" class="opcion ${estado === "Listo" ? "listo" : "pend"}" data-op="${nombre}">
        <span class="op-ico" aria-hidden="true">${ICONO_OPCION[nombre] || "⚙️"}</span>
        <strong>${nombre}</strong><span>${estado}</span>
      </button>`).join("")}</div>`).join("");
}

function montarCuadricula(vista) {
  const info = vista.querySelector("#cuadriculaInfo");
  vista.querySelectorAll("button[data-op]").forEach((b) => b.addEventListener("click", () => {
    const op = OPCIONES.find((o) => o[1] === b.dataset.op);
    if (!op) return;
    const [, nombre, estado, ancla, descripcion] = op;
    if (FICHAS.includes(nombre)) return abrirFicha(nombre); // cada opción abre su ficha para configurarla
    info.textContent = `${nombre}: ${estado}. ${descripcion}`;
    if (!ancla) return;
    const titulo = [...vista.querySelectorAll("h3, h4")].find((h) => h.textContent.trim().startsWith(ancla));
    titulo?.scrollIntoView({ behavior: "smooth", block: "start" });
    // Con teclado: el cursor pasa al primer campo de esa sección
    let el = titulo;
    while (el && !(el.matches?.("input, select, textarea, button") ) && !el.querySelector?.("input, select, textarea")) el = el.nextElementSibling;
    const campo = el?.matches?.("input, select, textarea, button") ? el : el?.querySelector?.("input, select, textarea");
    campo?.focus({ preventScroll: true });
  }));
}

export function renderConfiguracion(vista) {
  vista.innerHTML = `
    <h2>Configuración</h2>
    <div class="card">
      <h3 style="margin-top:0">Opciones</h3>
      ${cuadriculaHTML()}
      <p id="cuadriculaInfo" style="color:var(--suave);font-size:13px;margin-bottom:0"></p>
    </div>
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
        <label>Encabezado del ticket<input name="ticketEncabezado" placeholder="Ej. Régimen simplificado · No somos responsables de IVA" /></label>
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
        <label>Tasa incluida en el precio (%) · IVA Colombia general: 19<input name="impuestoTasa" type="number" min="0" step="0.01" /></label>
        <label>Símbolo de moneda<input name="simboloMoneda" placeholder="$" /></label>
        <label>Base inicial de caja (efectivo)<input name="efectivoInicial" type="number" min="0" step="1" /></label>

        <h3 style="grid-column:1/-1;margin:10px 0 0">Catálogos</h3>
        <label style="grid-column:1/-1">Departamentos (separados por coma)
          <input name="departamentos" placeholder="Abarrotes, Lácteos, Aseo, Bebidas, Sin Departamento" />
        </label>
        <label style="grid-column:1/-1">Unidades de medida (separadas por coma)
          <input name="unidades" placeholder="Pieza, Kg, Litro, Caja, Paquete" />
        </label>
        <label style="grid-column:1/-1">Proveedores (separados por coma)<input name="proveedores" /></label>

        <h3 style="grid-column:1/-1;margin:10px 0 0">Impresora y respaldo</h3>
        <label>Impresora de tickets<select name="impresora"><option value="">Preguntar al imprimir</option></select></label>
        <div style="display:flex;align-items:end"><button type="button" class="btn sec" id="btnImpresoras">Buscar impresoras</button></div>
        <label style="grid-column:1/-1;flex-direction:row;align-items:center;gap:6px">
          <input type="checkbox" name="respaldoAutoDiario" /> Respaldo diario del inventario al iniciar sesión</label>
        <label style="grid-column:1/-1;flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="cajonAuto" /> Abrir el cajón al cobrar en efectivo</label>
        <label style="grid-column:1/-1">Correo para recibir el corte al cerrar turno<input name="correoNotificaciones" type="email" placeholder="correo@ejemplo.com" /></label>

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
      <h3 style="margin-top:0">Nube de mitienda</h3>
      <p style="color:var(--suave);font-size:13px;margin-top:0">La información de la tienda se guarda en la nube de Firebase (proyecto <strong>mitienda-4c153</strong>) y se sincroniza en tiempo real con la PC y con el celular.</p>
      <ul style="font-size:14px;line-height:1.7">
        <li>Datos de la tienda: configuración general (nombre, NIT, dirección, teléfono, ciudad y departamento).</li>
        <li>Colecciones: productos, clientes, ventas, movimientos, turnos, cortes, créditos, compras y cajas del celular.</li>
        <li>Sin conexión: la PC guarda los cambios y los envía cuando vuelve internet.</li>
        <li>Respaldos: copia diaria y al cerrar turno en Documentos\mitienda-respaldos.</li>
      </ul>
      <p style="font-size:13px;color:var(--suave)">Todas las tiendas comparten este mismo proyecto de nube.</p>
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
  montarCuadricula(vista);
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
    form.cajonAuto.checked = !!c.cajonAuto;
    form.correoNotificaciones.value = c.correoNotificaciones || "";
    FORMAS.forEach(([k]) => (form[`forma_${k}`].checked = (c.formasPago?.[k] ?? true)));
    form.mediosTransferencia.value = (c.mediosTransferencia || ["Nequi", "Daviplata", "Bre-B", "Otro"]).join(", ");
    form.unidades.value = (c.unidades || ["Pieza", "Kg", "Litro", "Caja", "Paquete"]).join(", ");
    form.departamentos.value = (c.departamentos || ["Sin Departamento"]).join(", ");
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
      departamentos: lista(form.departamentos.value),
      proveedores: lista(form.proveedores.value),
      impresora: form.impresora.value,
      respaldoAutoDiario: form.respaldoAutoDiario.checked,
      cajonAuto: form.cajonAuto.checked,
      correoNotificaciones: form.correoNotificaciones.value.trim(),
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
        <td class="num"><button class="btn sec" data-fn="${esc(c.id)}">Funciones</button> <button class="btn peligro" data-id="${esc(c.id)}">Quitar</button></td>
      </tr>`).join("") || `<tr><td colspan="4">Sin cajeros</td></tr>`;
    } catch (e) {
      avisoC("No se pudo cargar los cajeros: " + e.message, false);
    }
  }

  tbodyC.addEventListener("click", async (e) => {
    const fn = e.target.closest("button[data-fn]");
    if (fn) {
      const c = (await listarCajeros()).find((x) => x.id === fn.dataset.fn);
      if (c) abrirFuncionesCajero(c);
      return;
    }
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
