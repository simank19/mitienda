const { contextBridge, ipcRenderer } = require("electron");

// Puente seguro: la pantalla solo puede pedir guardar un respaldo JSON.
contextBridge.exposeInMainWorld("mitienda", {
  guardarRespaldo: (nombre, datos) => ipcRenderer.invoke("respaldo:guardar", nombre, datos),
});
