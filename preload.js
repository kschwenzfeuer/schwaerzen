// Brücke zwischen App-Oberfläche und Main-Prozess. Läuft in der Chromium-Sandbox und lädt nur `electron`: kein
// Dateizugriff, keine Prozesse. Texterkennung, Namenserkennung und HEIC → JPEG übernimmt der Main-Prozess
// (IPC tools:ocr/tools:ner/tools:heic → native-tools.js, nur für den Hauptframe des App-Fensters);
// Antwort { ok: true, result } bzw. { error }.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__native', {
  platform: () => process.platform,
  ocr: (png) => ipcRenderer.invoke('tools:ocr', png),
  ner: (text) => ipcRenderer.invoke('tools:ner', text),
  heicToJpeg: (heic) => ipcRenderer.invoke('tools:heic', heic),
  save: (name, bytes) => ipcRenderer.invoke('save', name, bytes),
  menu: (tpl) => ipcRenderer.invoke('menu', tpl),
  onMenu: (cb) => ipcRenderer.on('menu-click', (_e, id) => cb(id))
});
