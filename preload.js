const { contextBridge, ipcRenderer } = require("electron");

// Puente seguro: la pantalla solo puede pedir respaldos, controlar la ventana e imprimir tickets.
contextBridge.exposeInMainWorld("mitienda", {
  guardarRespaldo: (nombre, datos) => ipcRenderer.invoke("respaldo:guardar", nombre, datos),
  ventana: {
    minimizar: () => ipcRenderer.invoke("ventana:minimizar"),
    salir: () => ipcRenderer.invoke("ventana:salir"),
  },
  impresion: {
    listar: () => ipcRenderer.invoke("impresion:listar"),
    imprimir: (html, impresora, ancho) => ipcRenderer.invoke("impresion:imprimir", html, impresora, ancho),
    cajon: (impresora) => ipcRenderer.invoke("impresion:cajon", impresora),
  },
});
