const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const { autoUpdater } = require("electron-updater");
const { execFile } = require("child_process");
const path = require("path");
const fs = require("fs");
const { iniciarServidorLAN } = require("./lan-server.js");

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

// Historial de Eleventa: lee el respaldo .json.gz exportado (solo lectura). La ruta elegida se recuerda.
const zlib = require("zlib");
const rutaRecordadaEleventa = () => path.join(app.getPath("userData"), "eleventa-ruta.txt");

ipcMain.handle("eleventa:cargar", async (evento, elegirOtro) => {
  const ventana = BrowserWindow.fromWebContents(evento.sender);
  let ruta = null;
  if (!elegirOtro) {
    try { ruta = (await fs.promises.readFile(rutaRecordadaEleventa(), "utf8")).trim(); } catch { ruta = null; }
    // Si hay un respaldo de Eleventa más nuevo en Descargas, Documentos o Escritorio, se usa ese
    // (antes abría siempre el archivo recordado, aunque ya hubiera uno nuevo).
    let mejor = ruta && fs.existsSync(ruta) ? { ruta, t: fs.statSync(ruta).mtimeMs } : null;
    for (const dir of ["downloads", "documents", "desktop"]) {
      let base; try { base = app.getPath(dir); } catch { continue; }
      let nombres = []; try { nombres = await fs.promises.readdir(base); } catch { continue; }
      for (const n of nombres) {
        if (!/^respaldo-eleventa.*\.json(\.gz)?$/i.test(n)) continue;
        const r = path.join(base, n);
        try { const t = fs.statSync(r).mtimeMs; if (!mejor || t > mejor.t) mejor = { ruta: r, t }; } catch {}
      }
    }
    if (mejor && mejor.ruta !== ruta) { ruta = mejor.ruta; await fs.promises.writeFile(rutaRecordadaEleventa(), ruta, "utf8"); }
  }
  if (!ruta || !fs.existsSync(ruta)) {
    const r = await dialog.showOpenDialog(ventana, {
      title: "Abrir respaldo de Eleventa",
      properties: ["openFile"],
      filters: [{ name: "Respaldo de Eleventa", extensions: ["gz", "json"] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    ruta = r.filePaths[0];
    await fs.promises.writeFile(rutaRecordadaEleventa(), ruta, "utf8");
  }
  const bruto = await fs.promises.readFile(ruta);
  const texto = ruta.toLowerCase().endsWith(".gz") ? zlib.gunzipSync(bruto).toString("utf8") : bruto.toString("utf8");
  return { ruta, datos: JSON.parse(texto) };
});

// Último respaldo completo que hizo la app (al cerrar caja): solo lectura.
ipcMain.handle("respaldo:ultimo", async () => {
  const raiz = path.join(app.getPath("documents"), "mitienda-respaldos");
  let carpetas;
  try {
    carpetas = (await fs.promises.readdir(raiz)).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort().reverse();
  } catch {
    return null;
  }
  for (const carpeta of carpetas) {
    const archivos = (await fs.promises.readdir(path.join(raiz, carpeta)))
      .filter((n) => n.startsWith("respaldo-completo-") && n.endsWith(".json"))
      .sort()
      .reverse();
    if (archivos.length) {
      const ruta = path.join(raiz, carpeta, archivos[0]);
      return { ruta, datos: JSON.parse(await fs.promises.readFile(ruta, "utf8")) };
    }
  }
  return null;
});

// Después de un aviso (alert/confirm) Windows deja la ventana sin teclado hasta hacer clic: se le devuelve el foco.
ipcMain.handle("ventana:reenfocar", (evento) => {
  const w = BrowserWindow.fromWebContents(evento.sender);
  if (!w) return;
  w.blur(); traerAlFrente(w);
});
ipcMain.handle("ventana:minimizar", (evento) => {
  BrowserWindow.fromWebContents(evento.sender)?.minimize();
});

// Al cerrar la ventana (X, Alt+F4 o "Salir") primero se muestra el respaldo con barra de progreso.
// La ventana no se cierra hasta que la pantalla avise que el respaldo terminó.
let respaldoListo = false;

function pedirRespaldoAntesDeSalir(win) {
  win.on("close", (e) => {
    if (respaldoListo) return;
    e.preventDefault();
    win.webContents.send("app:antesDeSalir");
  });
}

ipcMain.handle("app:listoParaCerrar", (evento) => {
  respaldoListo = true;
  BrowserWindow.fromWebContents(evento.sender)?.close();
});

ipcMain.handle("ventana:salir", (evento) => {
  BrowserWindow.fromWebContents(evento.sender)?.close();
});

// Impresoras instaladas en el PC.
ipcMain.handle("impresion:listar", async (evento) => {
  const w = BrowserWindow.fromWebContents(evento.sender);
  const lista = await w.webContents.getPrintersAsync();
  return lista.map((p) => p.name);
});

// Imprime el ticket en la impresora elegida (sin diálogo) o muestra el diálogo si no hay ninguna.

// Envía bytes en crudo a la cola de impresión de Windows (winspool). Sirve para el pulso del cajón ESC/POS.
const SCRIPT_RAW_PRINT = [
  "param([string]$Impresora, [string]$Archivo, [string]$Dll)",
  "$src = @\"",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public class RawPrinterHelper {",
  "  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]",
  "  public class DOCINFOA {",
  "    [MarshalAs(UnmanagedType.LPStr)] public string pDocName;",
  "    [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;",
  "    [MarshalAs(UnmanagedType.LPStr)] public string pDataType;",
  "  }",
  "  [DllImport(\"winspool.drv\", EntryPoint = \"OpenPrinterA\", SetLastError = true, CharSet = CharSet.Ansi)]",
  "  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);",
  "  [DllImport(\"winspool.drv\", SetLastError = true)] public static extern bool ClosePrinter(IntPtr hPrinter);",
  "  [DllImport(\"winspool.drv\", EntryPoint = \"StartDocPrinterA\", SetLastError = true, CharSet = CharSet.Ansi)]",
  "  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);",
  "  [DllImport(\"winspool.drv\", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr hPrinter);",
  "  [DllImport(\"winspool.drv\", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr hPrinter);",
  "  [DllImport(\"winspool.drv\", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr hPrinter);",
  "  [DllImport(\"winspool.drv\", SetLastError = true)] public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);",
  "  public static bool SendBytes(string printerName, byte[] bytes) {",
  "    IntPtr h; int written = 0;",
  "    if (!OpenPrinter(printerName, out h, IntPtr.Zero)) return false;",
  "    var di = new DOCINFOA { pDocName = \"mitienda\", pDataType = \"RAW\" };",
  "    bool ok = false;",
  "    if (StartDocPrinter(h, 1, di)) {",
  "      if (StartPagePrinter(h)) {",
  "        IntPtr p = Marshal.AllocCoTaskMem(bytes.Length);",
  "        Marshal.Copy(bytes, 0, p, bytes.Length);",
  "        ok = WritePrinter(h, p, bytes.Length, out written);",
  "        Marshal.FreeCoTaskMem(p);",
  "        EndPagePrinter(h);",
  "      }",
  "      EndDocPrinter(h);",
  "    }",
  "    ClosePrinter(h);",
  "    return ok;",
  "  }",
  "}",
  "\"@",
  // Se compila una sola vez a un .dll: compilar en cada apertura del cajón abría el compilador de Windows
  // (csc.exe), que le quitaba el teclado a mitienda.
  "if (-not (Test-Path $Dll)) { Add-Type -TypeDefinition $src -OutputAssembly $Dll -OutputType Library }",
  "Add-Type -Path $Dll",
  "if (-not $Impresora) { exit 0 }",
  "$bytes = [System.IO.File]::ReadAllBytes($Archivo)",
  "if ([RawPrinterHelper]::SendBytes($Impresora, $bytes)) { exit 0 } else { exit 1 }",
].join("\r\n");

// Abre el cajón de dinero: el pulso ESC p 0 25 250 sale por el puerto del cajón de la impresora.
// Al imprimir o abrir el cajón (PowerShell), Windows le quitaba el teclado a mitienda y el lector de
// códigos escribía en ninguna parte. Durante unos segundos, si la ventana pierde el foco, se recupera sola.
function traerAlFrente(w) {
  try {
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) return;
    w.setAlwaysOnTop(true); w.focus(); w.webContents.focus(); w.setAlwaysOnTop(false);
  } catch {}
}
const proteccionFoco = new WeakMap();
function protegerFoco(w, ms = 5000) {
  if (!w || w.isDestroyed()) return;
  proteccionFoco.set(w, Date.now() + ms);
  if (w.__protegeFoco) return;
  w.__protegeFoco = true;
  let ultimo = 0;
  w.on("blur", () => {
    // Como mucho una vez cada 600 ms, para no pelear con otra ventana en bucle
    if (Date.now() < (proteccionFoco.get(w) || 0) && Date.now() - ultimo > 600) { ultimo = Date.now(); setTimeout(() => traerAlFrente(w), 120); }
  });
}
ipcMain.handle("impresion:cajon", (_evento, impresora) => new Promise((resolve0, reject0) => {
  const principal = BrowserWindow.fromWebContents(_evento.sender);
  protegerFoco(principal);
  const resolve = (v) => { traerAlFrente(principal); resolve0(v); };
  const reject = (e) => { traerAlFrente(principal); reject0(e); };
  if (process.platform !== "win32") return reject(new Error("La apertura del cajón solo funciona en Windows."));
  if (!impresora) return reject(new Error("Elige la impresora de tickets en Configuración."));
  const dir = app.getPath("userData");
  const ps1 = path.join(dir, "mitienda-impresion-raw.ps1");
  const bin = path.join(dir, `cajon-${Date.now()}.bin`);
  fs.writeFileSync(ps1, SCRIPT_RAW_PRINT, "utf8");
  fs.writeFileSync(bin, Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]));
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File", ps1, "-Impresora", impresora, "-Archivo", bin, "-Dll", path.join(dir, "mitienda-raw-v1.dll")],
    { windowsHide: true }, (err) => {
      fs.rm(bin, () => {});
      if (err) reject(new Error("No se pudo abrir el cajón. Revisa que la impresora esté encendida y conectada por USB."));
      else resolve(true);
    });
}));

// Impresión directa (con impresora elegida): se usa SIEMPRE la misma ventana oculta, que nunca se cierra.
// Antes se creaba y cerraba una ventana por ticket, y al cerrarla Windows pasaba el teclado a otra app:
// el cursor ya no volvía a la casilla del código.
let ventanaImpresion = null;
let colaImpresion = Promise.resolve();
function obtenerVentanaImpresion() {
  if (ventanaImpresion && !ventanaImpresion.isDestroyed()) return ventanaImpresion;
  ventanaImpresion = new BrowserWindow({ show: false, focusable: false, skipTaskbar: true, webPreferences: { sandbox: true } });
  return ventanaImpresion;
}
function imprimirEn(w, html, impresora, ancho) {
  return new Promise((resolve, reject) => {
    const fallo = () => reject(new Error("No se pudo preparar el ticket."));
    w.webContents.once("did-fail-load", fallo);
    w.webContents.once("did-finish-load", () => {
      w.webContents.removeListener("did-fail-load", fallo);
      w.webContents.print({
        silent: Boolean(impresora),
        deviceName: impresora || undefined,
        printBackground: true,
        margins: { marginType: "none" },
        pageSize: { width: Number(ancho) * 1000, height: 600000 }, // micras
      }, (ok, motivo) => ok ? resolve(true) : reject(new Error(motivo || "Impresión cancelada.")));
    });
    w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  });
}
ipcMain.handle("impresion:imprimir", (_evento, html, impresora, ancho) => {
  const principal = BrowserWindow.fromWebContents(_evento.sender);
  if (impresora) {
    protegerFoco(principal);
    const trabajo = colaImpresion.then(() => imprimirEn(obtenerVentanaImpresion(), html, impresora, ancho));
    colaImpresion = trabajo.catch(() => {});
    return trabajo.finally(() => traerAlFrente(principal));
  }
  // Sin impresora elegida: diálogo de impresión en una ventana temporal
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  return imprimirEn(w, html, impresora, ancho).finally(() => { if (!w.isDestroyed()) w.close(); traerAlFrente(principal); });
});

// Registro de fallas: Documentos\mitienda-registro.txt (para saber qué pasó si la app se bloquea o se cierra)
function registrar(texto) {
  try {
    const f = path.join(app.getPath("documents"), "mitienda-registro.txt");
    try { if (fs.statSync(f).size > 2_000_000) fs.renameSync(f, f + ".anterior"); } catch {}
    fs.appendFileSync(f, `${new Date().toLocaleString("es-CO")} · v${app.getVersion()} · ${texto}\n`);
  } catch {}
}
process.on("uncaughtException", (e) => registrar("Error en el programa: " + (e?.stack || e)));
ipcMain.on("registro:error", (_e, texto) => registrar("Pantalla: " + String(texto).slice(0, 2000)));

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 800,
    fullscreen: true,
    autoHideMenuBar: true,
    title: "mitienda",
    icon: path.join(__dirname, "renderer", "icon.ico"),
    backgroundColor: "#0f1115",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  pedirRespaldoAntesDeSalir(win);
  // La ventana oculta de impresión no debe dejar la app abierta
  win.on("closed", () => { if (ventanaImpresion && !ventanaImpresion.isDestroyed()) ventanaImpresion.destroy(); });
  // Si la pantalla se cae (memoria, error grave) se registra y se vuelve a cargar sola en vez de cerrarse
  win.webContents.on("render-process-gone", (_e, d) => {
    registrar(`La pantalla se cayó: ${d.reason} (código ${d.exitCode})`);
    if (d.reason !== "clean-exit" && !win.isDestroyed()) setTimeout(() => { try { win.reload(); } catch {} }, 800);
  });
  win.on("unresponsive", () => registrar("La pantalla dejó de responder (bloqueo)"));
  win.on("responsive", () => registrar("La pantalla volvió a responder"));
  app.on("child-process-gone", (_e, d) => { if (d.type !== "Utility" || d.reason !== "clean-exit") registrar(`Proceso ${d.type} terminó: ${d.reason}`); });
  return win;
}

// Actualizaciones: busca versiones nuevas en GitHub Releases al abrir y cada 4 horas.
// Solo funciona en la app instalada (no al correr con npm start).
function activarActualizaciones(win) {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  // Aviso dentro de la app (abajo a la derecha): descargando con %, y «Reiniciar y actualizar» cuando está lista.
  const avisar = (estado) => { if (!win.isDestroyed()) win.webContents.send("act:estado", estado); };
  autoUpdater.on("update-available", (info) => avisar({ fase: "descargando", version: info.version, porcentaje: 0 }));
  autoUpdater.on("download-progress", (p) => avisar({ fase: "descargando", porcentaje: Math.round(p.percent || 0) }));
  autoUpdater.on("update-downloaded", (info) => avisar({ fase: "lista", version: info.version }));
  ipcMain.handle("act:instalar", () => autoUpdater.quitAndInstall());
  ipcMain.handle("act:buscar", () => { manual = true; avisar({ fase: "buscando", actual: app.getVersion() }); return buscar(); });
  let manual = false;
  autoUpdater.on("update-not-available", () => { if (manual) avisar({ fase: "aldia", actual: app.getVersion() }); manual = false; });
  autoUpdater.on("update-available", () => { manual = false; });
  autoUpdater.on("error", (err) => { console.warn("Actualización:", err?.message); if (manual) avisar({ fase: "error", mensaje: "No se pudo revisar. ¿Hay internet?" }); manual = false; });
  const buscar = () => autoUpdater.checkForUpdates().catch((err) => console.warn("Actualización:", err?.message));
  buscar();
  autoUpdater.autoInstallOnAppQuit = true; // si eliges «Después», se instala sola al cerrar
  setInterval(buscar, 30 * 60 * 1000); // busca cada media hora
}

// Prepara el .dll del cajón al abrir la app (en segundo plano), para que el primer cobro no compile nada.
function prepararCajon() {
  if (process.platform !== "win32") return;
  try {
    const dir = app.getPath("userData");
    const dll = path.join(dir, "mitienda-raw-v1.dll");
    if (fs.existsSync(dll)) return;
    const ps1 = path.join(dir, "mitienda-impresion-raw.ps1");
    fs.writeFileSync(ps1, SCRIPT_RAW_PRINT, "utf8");
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File", ps1, "-Impresora", "", "-Archivo", "", "-Dll", dll], { windowsHide: true }, () => {});
  } catch {}
}

app.whenReady().then(() => {
  const win = createWindow();
  setTimeout(prepararCajon, 4000);
  activarActualizaciones(win);
  iniciarServidorLAN(win);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
