// Brücke zwischen App-Oberfläche und macOS (Dateien im Temp-Ordner, osascript, sips, Speichern-Dialog).
const { contextBridge, ipcRenderer } = require('electron');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ALLOWED = {
  '/usr/bin/osascript': '/usr/bin/osascript',
  '/usr/bin/sips': '/usr/bin/sips',
  'powershell.exe': path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
};

const procs = {};
let pid = 0;
contextBridge.exposeInMainWorld('__native', {
  platform: () => process.platform,
  tmpdir: () => os.tmpdir(),
  mkdir: (p, o) => fs.promises.mkdir(p, o).then(() => {}),
  writeFile: (p, d, enc) => fs.promises.writeFile(p, enc === 'base64' ? Buffer.from(d, 'base64') : d, enc === 'base64' ? undefined : enc).then(() => {}),
  readFile: p => fs.promises.readFile(p).then(b => new Uint8Array(b)),
  rm: (p, o) => fs.promises.rm(p, o || {}).then(() => {}),
  // Nur feste Systemprogramme dürfen gestartet werden
  spawn: (cmd, args, on) => {
    const exe = ALLOWED[cmd];
    if (!exe) throw new Error('Nicht erlaubt: ' + cmd);
    const c = cp.spawn(exe, args || [], { windowsHide: true });
    const id = ++pid; procs[id] = c;
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8');
    c.stdout.on('data', d => on('stdout', d));
    c.stderr.on('data', d => on('stderr', d));
    c.on('error', e => on('error', e.message));
    c.on('close', code => { delete procs[id]; on('close', code); });
    return id;
  },
  kill: id => { try { procs[id] && procs[id].kill(); } catch (e) {} },
  save: (name, bytes) => ipcRenderer.invoke('save', name, bytes),
  menu: tpl => ipcRenderer.invoke('menu', tpl),
  onMenu: cb => ipcRenderer.on('menu-click', (_e, id) => cb(id))
});
