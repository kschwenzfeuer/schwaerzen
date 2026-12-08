// Schwärzen – eigenständige Mac-App (Electron). Alles läuft lokal, es gibt keine Netzwerkzugriffe.
const { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme, session } = require('electron');
const isMac = process.platform === 'darwin';
const path = require('path');
const fs = require('fs');
const { createTools, isAppFrame } = require('./native-tools');
const { isAllowedRequest, sanitizeMenu, sanitizeName } = require('./main-guards');
const { resultFile, runSelftest } = require('./selftest');

const APP_DIR = path.join(__dirname, 'app');
const APP_PAGE = path.join(APP_DIR, 'index.html');
// Obergrenze für eine gespeicherte Datei: Ein PDF mit vielen gerasterten (gescannten) Seiten kann einige hundert MB
// groß werden; mehr nimmt der Main-Prozess nicht an.
const MAX_SAVE = 512 * 1024 * 1024;
// Selbsttest der gepackten App (CI): `--selftest=<ergebnisdatei>` prüft nach dem Laden und beendet die App (selftest.js).
const SELFTEST = resultFile(process.argv);
// Texterkennung, Namenserkennung, HEIC: feste Programme, Helper aus Contents/Resources/helpers bzw. resources\helpers
const tools = createTools({
  platform: process.platform,
  helperDir: app.isPackaged ? path.join(process.resourcesPath, 'helpers') : path.join(__dirname, 'scripts')
});

// Jeder Renderer läuft in der Chromium-Sandbox (auch Fenster, die kein sandbox: true angeben); Systemwerkzeuge nur über IPC.
app.enableSandbox();

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 760, minHeight: 540,
    title: 'Schwärzen',
    icon: path.join(__dirname, 'build', 'icon.png'),
    ...(isMac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 20 }, vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000' }
      : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e20' : '#e8e8eb', autoHideMenuBar: false }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false }
  });
  win.loadFile(APP_PAGE);
}

// Für jedes webContents (App-Fenster, Prüffenster des Selbsttests, DevTools): keine neuen Fenster, keine Navigation
// aus der Seite heraus (loadFile/loadURL aus dem Main-Prozess lösen will-navigate nicht aus), keine <webview>. Links
// werden nirgends geöffnet, auch nicht im Browser.
// Keine Verbindungen ins Internet und keine fremden Dateien: jede Anfrage jeder Session wird abgebrochen, außer
// file: unterhalb von app/, data:, blob: und (nur ungepackt) devtools: – isAllowedRequest in main-guards.js. Filter
// ausdrücklich <all_urls> (seit Electron 35 die Schreibweise für „alle URLs“, gilt für jedes Scheme; ohne Filter setzt
// Electron dasselbe ein).
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => cb({ cancel: !isAllowedRequest(d.url, APP_DIR, app.isPackaged) }));
});

// IPC nur für die App-Seite im Hauptframe des App-Fensters (isAppFrame); sonst { error: 'Nicht erlaubt' }.
const fromApp = e => isAppFrame(e, win && !win.isDestroyed() ? win.webContents : null, APP_PAGE);
const DENIED = { error: 'Nicht erlaubt' };
const failure = err => ({ error: String((err && err.message) || err) });

// Speichern: Name nur als Vorschlag im Dialog (sanitizeName: ohne Pfad und Steuerzeichen), Inhalt nur als Bytes bis
// MAX_SAVE. Antwort { ok: true, path }, { canceled: true } oder { error }.
ipcMain.handle('save', async (e, name, data) => {
  if (!fromApp(e)) return DENIED;
  if (!(data instanceof Uint8Array)) return { error: 'Speichern: keine Daten' };
  if (data.byteLength > MAX_SAVE) return { error: 'Datei zu groß zum Speichern (höchstens 512 MB)' };
  try {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), sanitizeName(name)) });
    if (r.canceled || !r.filePath) return { canceled: true };
    await fs.promises.writeFile(r.filePath, data);
    return { ok: true, path: r.filePath };
  } catch (err) {
    return failure(err);
  }
});

// Menü aus dem Renderer: nur was sanitizeMenu durchlässt; ein Klick meldet die id an die Seite (menu-click).
ipcMain.handle('menu', (e, tpl) => {
  if (!fromApp(e)) return DENIED;
  const sender = e.sender;
  const map = t => t.map(i => {
    const o = { ...i };
    if (i.id) { const id = i.id; o.click = () => { if (!sender.isDestroyed()) sender.send('menu-click', id); }; }
    if (i.submenu) o.submenu = map(i.submenu);
    return o;
  });
  const items = map(sanitizeMenu(tpl));
  Menu.setApplicationMenu(Menu.buildFromTemplate(isMac ? [{ role: 'appMenu' }, ...items, { role: 'windowMenu' }] : [...items, { label: 'Hilfe', submenu: [{ role: 'about', label: 'Über Schwärzen' }, { role: 'quit', label: 'Beenden' }] }]));
  return { ok: true };
});

// Systemwerkzeuge; Antwort { ok: true, result } bzw. { error }.
for (const [channel, run] of [['tools:ocr', b => tools.ocr(b)], ['tools:ner', t => tools.ner(t)], ['tools:heic', b => tools.heicToJpeg(b)]]) {
  ipcMain.handle(channel, async (e, input) => {
    if (!fromApp(e)) return DENIED;
    try { return { ok: true, result: await run(input) }; } catch (err) { return failure(err); }
  });
}

app.whenReady().then(() => {
  // Keine Berechtigungen für Webinhalte (Kamera, Mikrofon, Bildschirm, Standort, Mitteilungen, Zwischenablage-API, …):
  // Anfragen und Prüfungen werden abgelehnt, bevor das erste Fenster lädt. Einfügen (paste-Ereignis), Drag-and-drop,
  // Öffnen und Speichern brauchen keine.
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  tools.sweep();
  createWindow();
  if (SELFTEST) runSelftest({ app, BrowserWindow, win, tools, file: SELFTEST });
});
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => tools.dispose());
