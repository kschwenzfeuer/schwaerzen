// Schwärzen – eigenständige Mac-App (Electron). Alles läuft lokal, es gibt keine Netzwerkzugriffe.
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, nativeTheme, session } = require('electron');
const isMac = process.platform === 'darwin';
const path = require('path');
const fs = require('fs');
const { createTools, isAppFrame } = require('./native-tools');
const { resultFile, runSelftest } = require('./selftest');

const APP_PAGE = path.join(__dirname, 'app', 'index.html');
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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.loadFile(APP_PAGE);
  // Links extern öffnen, nie im App-Fenster navigieren
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https:/.test(url)) shell.openExternal(url); } });
}

// Keine Verbindungen ins Internet: jede Anfrage jeder Session außer lokalen Schemes wird abgebrochen. Filter ausdrücklich
// <all_urls> (seit Electron 35 die Schreibweise für „alle URLs“, gilt für jedes Scheme; ohne Filter setzt Electron
// dasselbe ein).
app.on('web-contents-created', (_e, wc) => {
  wc.session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => cb({ cancel: !/^(file|data|blob|devtools|chrome-extension):/.test(d.url) }));
});

ipcMain.handle('save', async (e, name, data) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(w, { defaultPath: path.join(app.getPath('downloads'), name) });
  if (r.canceled || !r.filePath) return { canceled: true };
  await fs.promises.writeFile(r.filePath, Buffer.from(data));
  return { ok: true, path: r.filePath };
});

ipcMain.handle('menu', (e, tpl) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const map = t => t.map(i => {
    const o = { ...i };
    if (i.id) { const id = i.id; o.click = () => w.webContents.send('menu-click', id); }
    if (i.submenu) o.submenu = map(i.submenu);
    return o;
  });
  const items = tpl ? map(tpl) : [];
  Menu.setApplicationMenu(Menu.buildFromTemplate(isMac ? [{ role: 'appMenu' }, ...items, { role: 'windowMenu' }] : [...items, { label: 'Hilfe', submenu: [{ role: 'about', label: 'Über Schwärzen' }, { role: 'quit', label: 'Beenden' }] }]));
});

// Systemwerkzeuge nur für die App-Seite im Hauptframe des App-Fensters; Antwort { ok: true, result } bzw. { error }.
const fromApp = e => isAppFrame(e, win && !win.isDestroyed() ? win.webContents : null, APP_PAGE);
for (const [channel, run] of [['tools:ocr', b => tools.ocr(b)], ['tools:ner', t => tools.ner(t)], ['tools:heic', b => tools.heicToJpeg(b)]]) {
  ipcMain.handle(channel, async (e, input) => {
    if (!fromApp(e)) return { error: 'Nicht erlaubt' };
    try { return { ok: true, result: await run(input) }; } catch (err) { return { error: String((err && err.message) || err) }; }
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
