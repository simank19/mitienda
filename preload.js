const { contextBridge, ipcRenderer } = require("electron");

// Puente seguro: la pantalla solo puede pedir respaldos, controlar la ventana e imprimir tickets.
// Errores de la pantalla al registro de fallas
window.addEventListener("error", (e) => ipcRenderer.send("registro:error", `${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => ipcRenderer.send("registro:error", "Promesa: " + (e.reason?.stack || e.reason)));
contextBridge.exposeInMainWorld("mitienda", {
  guardarRespaldo: (nombre, datos) => ipcRenderer.invoke("respaldo:guardar", nombre, datos),
  ventana: {
    minimizar: () => ipcRenderer.invoke("ventana:minimizar"),
    reenfocar: () => ipcRenderer.invoke("ventana:reenfocar"),
    salir: () => ipcRenderer.invoke("ventana:salir"),
  },
  ultimoRespaldo: () => ipcRenderer.invoke("respaldo:ultimo"),
  eleventa: {
    cargar: (elegirOtro) => ipcRenderer.invoke("eleventa:cargar", !!elegirOtro),
  },
  alSalir: (cuando) => ipcRenderer.on("app:antesDeSalir", () => cuando()),
  listoParaCerrar: () => ipcRenderer.invoke("app:listoParaCerrar"),
  actualizacion: {
    alEstado: (fn) => ipcRenderer.on("act:estado", (_e, est) => fn(est)),
    instalar: () => ipcRenderer.invoke("act:instalar"),
    buscar: () => ipcRenderer.invoke("act:buscar"),
  },
  lan: {
    productos: (cambios, quitados, completo) => ipcRenderer.invoke("lan:productos", cambios, quitados, completo),
    extras: (e) => ipcRenderer.invoke("lan:extras", e),
    info: () => ipcRenderer.invoke("lan:info"),
    permitirFirewall: () => ipcRenderer.invoke("lan:firewall"),
    alPedido: (fn) => ipcRenderer.on("lan:pedido", async (_e, p) => {
      let r;
      try { r = await fn(p); } catch (err) { r = { error: err?.message || String(err) }; }
      ipcRenderer.invoke("lan:respuesta", p.id, r ?? {});
    }),
  },
  impresion: {
    listar: () => ipcRenderer.invoke("impresion:listar"),
    imprimir: (html, impresora, ancho) => ipcRenderer.invoke("impresion:imprimir", html, impresora, ancho),
    cajon: (impresora) => ipcRenderer.invoke("impresion:cajon", impresora),
  },
});
