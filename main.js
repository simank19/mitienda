const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

// Carpeta de respaldos del día: Documentos\mitienda-respaldos\AAAA-MM-DD
function carpetaRespaldosDelDia() {
  const f = new Date();
  const hoy = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
  const dir = path.join(app.getPath("documents"), "mitienda-respaldos", hoy);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

ipcMain.handle("respaldo:guardar", async (_evento, nombre, datos) => {
  const seguro = String(nombre).replace(/[^a-zA-Z0-9._-]/g, "_");
  const ruta = path.join(carpetaRespaldosDelDia(), seguro);
  await fs.promises.writeFile(ruta, JSON.stringify(datos, null, 2), "utf8");
  return ruta;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 800,
    title: "mitienda",
    backgroundColor: "#0f1115",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
