import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firebase.js";

// Módulos que se pueden ocultar o dar a cada cajero.
export const MODULOS_CONFIGURABLES = ["Ventas", "Clientes", "Productos", "Inventario", "Créditos", "Compras", "Facturas", "Corte", "Reportes", "Configuración"];

// Opciones de Configuración que abren su ficha. Guardan la configuración en la nube.
export const FICHAS = [
  "Opciones habilitadas", "Facturación", "Modificar Folios", "Administrar Cajas",
  "Báscula", "Terminal TPV", "Recargas Electrónicas", "Pago de Servicios", "Actualizaciones Automáticas",
];

const DISPOSITIVOS = {
  "Báscula": { clave: "bascula", requisito: "el controlador de la báscula" },
  "Terminal TPV": { clave: "terminalTPV", requisito: "el contrato y la integración con el datáfono del banco" },
  "Recargas Electrónicas": { clave: "recargas", requisito: "un contrato con el proveedor de recargas" },
  "Pago de Servicios": { clave: "pagoServicios", requisito: "un contrato con el operador de pagos" },
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Ventana de ficha: título, contenido, mensaje y botones. Cierra con el botón Cerrar (sin formularios).
function abrirDialogo(titulo, cuerpo) {
  const dlg = document.createElement("dialog");
  dlg.style.cssText = "width:min(560px,92vw);padding:0;border:0;background:transparent";
  dlg.innerHTML = `
    <div class="card" style="margin:0;max-height:80vh;overflow:auto">
      <h3 style="margin-top:0">${esc(titulo)}</h3>
      <div id="cuerpoFicha" style="display:grid;gap:10px">${cuerpo}</div>
      <p id="msgFicha" style="min-height:1.2em;margin:8px 0 0"></p>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn sec" type="button" id="cerrarFicha">Cerrar</button>
        <button class="btn" type="button" id="guardarFicha" hidden>Guardar</button>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  const cierres = [];
  dlg.querySelector("#cerrarFicha").onclick = () => dlg.close();
  dlg.addEventListener("close", () => {
    cierres.forEach((fn) => fn());
    dlg.remove();
  });
  dlg.showModal();
  return {
    q: (sel) => dlg.querySelector(sel),
    cuerpo: () => dlg.querySelector("#cuerpoFicha"),
    msg: (texto, ok) => {
      const m = dlg.querySelector("#msgFicha");
      m.textContent = texto;
      m.style.color = ok ? "var(--ok)" : "var(--alerta)";
    },
    guardable: (fn) => {
      const b = dlg.querySelector("#guardarFicha");
      b.hidden = false;
      b.onclick = async () => {
        try {
          await fn();
        } catch (err) {
          const m = dlg.querySelector("#msgFicha");
          m.textContent = "No se pudo guardar: " + err.message;
          m.style.color = "var(--alerta)";
        }
      };
    },
    alCerrar: (fn) => cierres.push(fn),
  };
}

const check = (nombre, marcado, texto) =>
  `<label style="display:flex;align-items:center;gap:6px"><input type="checkbox" value="${esc(nombre)}" ${marcado ? "checked" : ""} /> ${esc(texto || nombre)}</label>`;

// Abre la ficha de una opción de Configuración.
export function abrirFicha(nombre) {
  const cfg = window.__config || {};
  if (nombre === "Opciones habilitadas") return fichaModulos(cfg);
  if (nombre === "Facturación") return fichaFacturacion(cfg);
  if (nombre === "Modificar Folios") return fichaFolios(cfg);
  if (nombre === "Administrar Cajas") return fichaCajas();
  if (nombre === "Actualizaciones Automáticas") return fichaActualizaciones();
  if (DISPOSITIVOS[nombre]) return fichaDispositivo(nombre, cfg);
}

function fichaModulos(cfg) {
  const ocultos = cfg.modulosOcultos || [];
  const f = abrirDialogo("Opciones habilitadas", `
    <p style="color:var(--suave);font-size:13px;margin:0">Marca los módulos que usas. Los desmarcados se ocultan del menú para todos los cajeros. Configuración siempre queda visible.</p>
    <div class="cuadricula">${MODULOS_CONFIGURABLES.filter((n) => n !== "Configuración")
      .map((n) => check(n, !ocultos.includes(n))).join("")}</div>`);
  f.guardable(async () => {
    const nuevos = [...f.cuerpo().querySelectorAll("input")].filter((i) => !i.checked).map((i) => i.value);
    await setDoc(doc(db, "config", "tienda"), { modulosOcultos: nuevos }, { merge: true });
    f.msg("Guardado.", true);
  });
}

function fichaFacturacion(cfg) {
  const fa = cfg.facturacionFicha || {};
  const f = abrirDialogo("Facturación", `
    <p style="color:var(--suave);font-size:13px;margin:0">El documento electrónico ya está listo. Aquí se guarda la configuración del proveedor tecnológico; la conexión se hace cuando lo elijas.</p>
    <label>Proveedor tecnológico<input name="proveedor" value="${esc(fa.proveedor || "")}" placeholder="Nombre del proveedor" /></label>
    <label>Ambiente<select name="ambiente"><option value="pruebas">Pruebas</option><option value="produccion">Producción</option></select></label>
    <label>Número de resolución DIAN<input name="resolucion" value="${esc(fa.resolucion || "")}" /></label>
    <label>Prefijo<input name="prefijo" value="${esc(fa.prefijo || "")}" /></label>
    <label>Número inicial<input name="numeroInicial" type="number" min="1" value="${esc(fa.numeroInicial ?? "")}" /></label>`);
  f.q("[name=ambiente]").value = fa.ambiente || "pruebas";
  f.guardable(async () => {
    const v = (n) => f.q(`[name=${n}]`).value.trim();
    await setDoc(doc(db, "config", "tienda"), {
      facturacionFicha: {
        proveedor: v("proveedor"), ambiente: v("ambiente"), resolucion: v("resolucion"),
        prefijo: v("prefijo"), numeroInicial: Number(v("numeroInicial")) || 1,
      },
    }, { merge: true });
    f.msg("Guardado.", true);
  });
}

function fichaFolios(cfg) {
  const fo = cfg.folios || {};
  const f = abrirDialogo("Modificar Folios", `
    <p style="color:var(--suave);font-size:13px;margin:0">Prefijo y número siguiente para tickets y facturas.</p>
    <label>Prefijo de tickets<input name="ticketPrefijo" value="${esc(fo.ticketPrefijo || "")}" /></label>
    <label>Siguiente número de ticket<input name="ticketSiguiente" type="number" min="1" value="${esc(fo.ticketSiguiente ?? 1)}" /></label>
    <label>Prefijo de facturas<input name="facturaPrefijo" value="${esc(fo.facturaPrefijo || "")}" /></label>
    <label>Siguiente número de factura<input name="facturaSiguiente" type="number" min="1" value="${esc(fo.facturaSiguiente ?? 1)}" /></label>`);
  f.guardable(async () => {
    const v = (n) => f.q(`[name=${n}]`).value.trim();
    await setDoc(doc(db, "config", "tienda"), {
      folios: {
        ticketPrefijo: v("ticketPrefijo"), ticketSiguiente: Number(v("ticketSiguiente")) || 1,
        facturaPrefijo: v("facturaPrefijo"), facturaSiguiente: Number(v("facturaSiguiente")) || 1,
      },
    }, { merge: true });
    f.msg("Guardado.", true);
  });
}

// Cajas para vincular celulares: agregar, activar o desactivar y quitar.
function fichaCajas() {
  const f = abrirDialogo("Administrar Cajas", `
    <p style="color:var(--suave);font-size:13px;margin:0">Cada caja se vincula a un celular con el código QR de la PC.</p>
    <div id="listaCajas"></div>
    <div style="display:flex;gap:8px;align-items:end">
      <label style="flex:1">Nombre de la nueva caja<input id="nombreCaja" placeholder="Ej. Caja 2" /></label>
      <button class="btn" type="button" id="agregarCaja">Agregar caja</button>
    </div>`);
  const lista = f.q("#listaCajas");
  const quitar = onSnapshot(collection(db, "cajas"), (snap) => {
    lista.innerHTML = snap.docs.map((d) => {
      const c = d.data();
      return `<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--borde)">
        <span><strong>${esc(c.nombre || "Caja")}</strong> ${c.activa === false ? "· inactiva" : ""}<br><small style="color:var(--suave)">${esc(d.id)}</small></span>
        <span style="display:flex;gap:6px">
          <button class="btn sec" data-act="activar" data-id="${esc(d.id)}" data-activa="${c.activa === false ? "1" : "0"}">${c.activa === false ? "Activar" : "Desactivar"}</button>
          <button class="btn peligro" data-act="quitar" data-id="${esc(d.id)}">Quitar</button>
        </span></div>`;
    }).join("") || `<p style="color:var(--suave)">Sin cajas. Agrega una para vincular el celular.</p>`;
  });
  f.alCerrar(() => quitar());
  lista.onclick = async (e) => {
    const b = e.target.closest("button[data-id]");
    if (!b) return;
    const ref = doc(db, "cajas", b.dataset.id);
    if (b.dataset.act === "activar") {
      await setDoc(ref, { activa: b.dataset.activa === "1" }, { merge: true });
    } else if (confirm("¿Quitar esta caja? Los celulares vinculados dejarán de funcionar.")) {
      await deleteDoc(ref);
    }
  };
  f.q("#agregarCaja").onclick = async () => {
    const nombre = f.q("#nombreCaja").value.trim();
    if (!nombre) return f.msg("Escribe un nombre para la caja.", false);
    await addDoc(collection(db, "cajas"), { nombre, activa: true, creado: serverTimestamp() });
    f.q("#nombreCaja").value = "";
    f.msg("Caja agregada.", true);
  };
}

function fichaDispositivo(nombre, cfg) {
  const { clave, requisito } = DISPOSITIVOS[nombre];
  const d = (cfg.dispositivos || {})[clave] || {};
  const f = abrirDialogo(nombre, `
    <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" name="activo" ${d.activo ? "checked" : ""} /> Usar esta función en la tienda</label>
    <label>Modelo, proveedor o notas<textarea name="notas" rows="3">${esc(d.notas || "")}</textarea></label>
    <p style="color:var(--suave);font-size:13px;margin:0">Esta función necesita ${esc(requisito)}. Aquí se guarda la preferencia; la conexión se completa cuando esté disponible.</p>`);
  f.guardable(async () => {
    await setDoc(doc(db, "config", "tienda"), {
      dispositivos: { [clave]: { activo: f.q("[name=activo]").checked, notas: f.q("[name=notas]").value.trim() } },
    }, { merge: true });
    f.msg("Guardado.", true);
  });
}

function fichaActualizaciones() {
  abrirDialogo("Actualizaciones Automáticas", `
    <p style="margin:0">Las actualizaciones están activas en la app instalada. Al abrir la app y cada 4 horas se busca una versión nueva en GitHub Releases.</p>
    <p style="margin:0;color:var(--suave);font-size:13px">Cuando hay una versión nueva, la app pregunta si quieres reiniciar para instalarla. Los datos quedan guardados en la nube.</p>`);
}

// Funciones que puede usar cada cajero. Los administradores siempre tienen todo.
export function abrirFuncionesCajero(c) {
  const permisos = c.permisos || MODULOS_CONFIGURABLES;
  const f = abrirDialogo(`Funciones de ${c.nombre}`, `
    <p style="color:var(--suave);font-size:13px;margin:0">Marca lo que este cajero puede usar. Los administradores siempre tienen todo. El cambio se aplica en el siguiente inicio de sesión del cajero.</p>
    <div class="cuadricula">${MODULOS_CONFIGURABLES.map((n) => check(n, permisos.includes(n))).join("")}</div>`);
  f.guardable(async () => {
    const lista = [...f.cuerpo().querySelectorAll("input")].filter((i) => i.checked).map((i) => i.value);
    if (!lista.length) return f.msg("Deja marcada al menos una función.", false);
    await setDoc(doc(db, "cajeros", c.id), { permisos: lista }, { merge: true });
    f.msg("Guardado.", true);
  });
}
