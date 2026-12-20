import { cfgNube, subirAhora } from "./nube.js";
import { collection, getDocs, getDocsFromCache } from "./firestore.js";
import { db } from "./firebase.js";
import { hoyISO } from "./util.js";

// Colecciones que se copian en el respaldo completo.
const COLECCIONES = [
  "config", "productos", "clientes", "cajeros", "cajas", "promociones",
  "ventas", "compras", "abonos", "caja_movimientos", "cortes", "facturasElectronicas",
];

// Copia todas las colecciones a un archivo en la PC. Informa el avance (0 a 1).
export async function respaldoCompleto(progreso = () => {}) {
  const total = COLECCIONES.length + 1;
  const datos = {};
  for (let i = 0; i < COLECCIONES.length; i++) {
    const nombre = COLECCIONES[i];
    progreso(i / total, `Copiando ${nombre}…`);
    // Desde la copia local de la PC: no gasta lecturas de la nube (cada venta además ya tiene su respaldo propio).
    const snap = await getDocsFromCache(collection(db, nombre)).catch(() => null);
    if (!snap) { datos[nombre] = []; continue; }
    datos[nombre] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  progreso(COLECCIONES.length / total, "Guardando archivo…");
  const ahora = new Date();
  const hora = `${String(ahora.getHours()).padStart(2, "0")}-${String(ahora.getMinutes()).padStart(2, "0")}`;
  const ruta = await window.mitienda?.guardarRespaldo?.(`respaldo-completo-${hoyISO()}-${hora}.json`, {
    creado: ahora.toISOString(),
    ...datos,
  });
  progreso(1, "Respaldo guardado");
  return ruta;
}

// Muestra el aviso con la barra de progreso y, al terminar, deja cerrar la ventana.
export function respaldoAntesDeSalir() {
  if (document.getElementById("capaRespaldo")) return;
  const capa = document.createElement("div");
  capa.id = "capaRespaldo";
  capa.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:9999";
  capa.innerHTML = `
    <div class="card" style="width:min(420px,90vw);text-align:center">
      <h3 style="margin-top:0">Guardando respaldo</h3>
      <p id="estadoRespaldo" style="color:var(--suave)">Preparando copia de seguridad…</p>
      <div style="background:#2a2f3a;border-radius:8px;overflow:hidden;height:14px">
        <div id="barraRespaldo" style="height:100%;width:0;background:var(--ok);transition:width .2s"></div>
      </div>
      <p id="porcentajeRespaldo" style="margin:8px 0 0">0%</p>
      <div id="accionesRespaldo" style="display:flex;gap:8px;justify-content:center;margin-top:12px"></div>
    </div>`;
  document.body.appendChild(capa);

  const estado = capa.querySelector("#estadoRespaldo");
  const barra = capa.querySelector("#barraRespaldo");
  const porcentaje = capa.querySelector("#porcentajeRespaldo");
  const acciones = capa.querySelector("#accionesRespaldo");

  const salir = () => {
    capa.remove();
    window.mitienda?.listoParaCerrar?.();
  };

  async function ejecutar() {
    acciones.innerHTML = "";
    // Antes de cerrar se sube a la nube lo que quedó en la PC durante el día (máx. 90 s).
    if (cfgNube().activo && navigator.onLine) {
      estado.textContent = "Subiendo a la nube lo del día…";
      barra.style.width = "5%";
      const ok = await subirAhora(90000);
      estado.textContent = ok ? "Nube al día. Guardando respaldo…" : "No terminó de subir; queda en la PC y se sube en el próximo cierre. Guardando respaldo…";
    }
    try {
      const ruta = await respaldoCompleto((fraccion, texto) => {
        const pct = Math.round(fraccion * 100);
        barra.style.width = `${pct}%`;
        porcentaje.textContent = `${pct}%`;
        estado.textContent = texto;
      });
      estado.textContent = `Respaldo guardado en ${ruta || "Documentos\\mitienda-respaldos"}`;
      setTimeout(salir, 1500);
    } catch (err) {
      estado.textContent = "No se pudo guardar el respaldo: " + err.message;
      acciones.innerHTML = `<button class="btn" id="reintentarRespaldo">Reintentar</button>
        <button class="btn sec" id="salirSinRespaldo">Salir sin respaldo</button>`;
      acciones.querySelector("#reintentarRespaldo").onclick = ejecutar;
      acciones.querySelector("#salirSinRespaldo").onclick = () => {
        if (confirm("¿Salir sin guardar el respaldo?")) salir();
      };
    }
  }
  ejecutar();
}
