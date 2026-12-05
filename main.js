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

ipcMain.handle("ventana:minimizar", (evento) => {
  BrowserWindow.fromWebContents(evento.sender)?.minimize();
});

ipcMain.handle("ventana:salir", () => {
  app.quit();
});

// Impresoras instaladas en el PC.
ipcMain.handle("impresion:listar", async (evento) => {
  const w = BrowserWindow.fromWebContents(evento.sender);
  const lista = await w.webContents.getPrintersAsync();
  return lista.map((p) => p.name);
});

// Imprime el ticket en la impresora elegida (sin diálogo) o muestra el diálogo si no hay ninguna.
ipcMain.handle("impresion:imprimir", (_evento, html, impresora, ancho) => new Promise((resolve, reject) => {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  w.webContents.once("did-fail-load", () => {
    w.close();
    reject(new Error("No se pudo preparar el ticket."));
  });
  w.webContents.once("did-finish-load", () => {
    w.webContents.print({
      silent: Boolean(impresora),
      deviceName: impresora || undefined,
      printBackground: true,
      margins: { marginType: "none" },
      pageSize: { width: Number(ancho) * 1000, height: 600000 }, // micras
    }, (ok, motivo) => {
      w.close();
      if (ok) resolve(true);
      else reject(new Error(motivo || "Impresión cancelada."));
    });
  });
  w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
}));

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 800,
    fullscreen: true,
    autoHideMenuBar: true,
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
