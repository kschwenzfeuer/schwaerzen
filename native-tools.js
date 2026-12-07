// Systemwerkzeuge im Main-Prozess: Texterkennung (Vision bzw. Windows.Media.Ocr), Namenserkennung (NaturalLanguage)
// und HEIC → JPEG (sips). Nimmt nur Bytes bzw. Text, nie Pfade: Jeder Aufruf prüft seine Eingabe, schreibt sie in ein
// eigenes Temp-Verzeichnis und startet ein festes Programm mit festen Argumenten (ohne Shell). Lädt Electron nicht,
// damit sich das Modul mit `node --test` prüfen lässt (test/native-tools.test.js).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { fileURLToPath } = require('url');

const MB = 1024 * 1024;
const MAX_PNG = 64 * MB;
const MAX_TEXT = 2 * MB;
const MAX_HEIC = 100 * MB;
const MAX_STDOUT = 16 * MB;
const MAX_STDERR = 64 * 1024;
const TIMEOUT = 120 * 1000;
const KILL_GRACE = 5000;
const PARALLEL = 2;
const SWEEP_AGE = 10 * 60 * 1000;
const PREFIX = 'schwaerzen-';
// Arbeitsordner älterer Versionen (Helper als Datei im Temp-Ordner), wird beim Start gelöscht.
const LEGACY_DIR = 'schwaerzen-app';
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);
const GONE = 'Schwärzen wird beendet';
const RM = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

const startsWith = (bytes, sig) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
const fourCC = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

// HEIF-Container: Box `ftyp` am Anfang (Größe, „ftyp“, Major-Brand, Minor-Version, Compatible-Brands);
// Major- oder eine Compatible-Brand muss HEIC/HEIF sein. Ein umbenanntes JPEG hat kein `ftyp`.
function isHeic(b) {
  if (b.length < 16 || fourCC(b, 4) !== 'ftyp') return false;
  const size = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0);
  if (size < 16 || size > b.length) return false;
  if (HEIC_BRANDS.has(fourCC(b, 8))) return true;
  for (let i = 16; i + 4 <= size; i += 4) if (HEIC_BRANDS.has(fourCC(b, i))) return true;
  return false;
}

function createTools({ platform, helperDir, tmpRoot = os.tmpdir(), spawn = childProcess.spawn, timeout = TIMEOUT } = {}) {
  if (typeof helperDir !== 'string' || !helperDir) throw new TypeError('helperDir fehlt');
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  const powershell = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const procs = new Set();
  const dirs = new Set();
  const waiting = [];
  let running = 0;
  let disposed = false;

  // Höchstens PARALLEL Aufrufe gleichzeitig, der Rest wartet der Reihe nach.
  function limited(job) {
    return new Promise((resolve, reject) => {
      const start = () => {
        running++;
        Promise.resolve().then(job).then(resolve, reject).finally(() => {
          running--;
          const next = waiting.shift();
          if (next) next.start();
        });
      };
      if (running < PARALLEL) start();
      else waiting.push({ start, reject });
    });
  }

  // Eigenes Verzeichnis je Aufruf (mkdtemp: 0700), wird immer gelöscht – auch bei Fehler und Zeitüberschreitung.
  async function inTempDir(work) {
    if (disposed) throw new Error(GONE);
    const dir = await fs.promises.mkdtemp(path.join(tmpRoot, PREFIX));
    dirs.add(dir);
    try {
      if (disposed) throw new Error(GONE);
      return await work(dir);
    } finally {
      await fs.promises.rm(dir, RM).catch(() => {});
      dirs.delete(dir);
    }
  }

  const writeNew = (file, data) => fs.promises.writeFile(file, data, { mode: 0o600, flag: 'wx' });

  // Startet ein festes Programm ohne Shell; liefert stdout (UTF-8), sonst Fehler mit stderr.
  function run(file, args) {
    return new Promise((resolve, reject) => {
      if (disposed) return reject(new Error(GONE));
      let child;
      try {
        child = spawn(file, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        return reject(e);
      }
      procs.add(child);
      const out = [];
      const err = [];
      let outLen = 0;
      let errLen = 0;
      let failure = null;
      let done = false;
      let grace = null;
      const finish = (e, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(grace);
        procs.delete(child);
        if (e) reject(e);
        else resolve(value);
      };
      // Abbrechen: Prozess beenden und auf sein Ende warten (Dateien unter Windows erst dann frei), höchstens KILL_GRACE.
      const stop = (e) => {
        if (failure) return;
        failure = e;
        try { child.kill('SIGKILL'); } catch (_) { /* schon beendet */ }
        grace = setTimeout(() => finish(failure), KILL_GRACE);
      };
      const timer = setTimeout(() => stop(new Error('Zeitüberschreitung')), timeout);
      child.stdout.on('data', (d) => {
        outLen += d.length;
        if (outLen > MAX_STDOUT) stop(new Error('Antwort des Hilfsprogramms zu groß'));
        else out.push(d);
      });
      child.stderr.on('data', (d) => {
        if (errLen < MAX_STDERR) { err.push(d); errLen += d.length; }
      });
      child.on('error', (e) => finish(failure || e));
      child.on('close', (code, signal) => {
        if (failure) return finish(failure);
        if (disposed) return finish(new Error(GONE));
        if (code !== 0) {
          const msg = Buffer.concat(err).toString('utf8').trim() || (code === null ? `Abgebrochen (${signal})` : `Fehlercode ${code}`);
          return finish(new Error(msg.slice(0, 240)));
        }
        finish(null, Buffer.concat(out).toString('utf8'));
      });
    });
  }

  // Helper: Mac per osascript (JXA), Windows per powershell.exe; Antwort ist JSON, {error} wird zur Ablehnung.
  async function helper(cmd, file) {
    const out = win
      ? await run(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', P.join(helperDir, 'ocr-windows.ps1'), cmd, file])
      : await run('/usr/bin/osascript', ['-l', 'JavaScript', P.join(helperDir, 'ocr-mac.js'), cmd, file]);
    let j;
    try { j = JSON.parse(out.trim()); } catch (_) { j = null; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('Unerwartete Antwort des Hilfsprogramms');
    if (j.error) throw new Error(String(j.error));
    return j;
  }

  async function ocr(bytes) {
    if (platform !== 'darwin' && !win) throw new Error('Texterkennung gibt es nur auf dem Mac und unter Windows');
    if (!(bytes instanceof Uint8Array)) throw new TypeError('Texterkennung: Bild fehlt');
    if (bytes.length > MAX_PNG) throw new Error('Bild zu groß für die Texterkennung (höchstens 64 MB)');
    if (!startsWith(bytes, PNG)) throw new Error('Texterkennung: nur PNG-Bilder');
    return limited(() => inTempDir(async (dir) => {
      const file = path.join(dir, 'in.png');
      await writeNew(file, bytes);
      const j = await helper('ocr', file);
      if (!Array.isArray(j.lines)) throw new Error('Unerwartete Antwort der Texterkennung');
      return j;
    }));
  }

  async function ner(text) {
    if (platform !== 'darwin') throw new Error('Namenserkennung gibt es nur auf dem Mac');
    if (typeof text !== 'string') throw new TypeError('Namenserkennung: Text fehlt');
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT) throw new Error('Text zu lang für die Namenserkennung (höchstens 2 MB)');
    return limited(() => inTempDir(async (dir) => {
      const file = path.join(dir, 'in.txt');
      await writeNew(file, text);
      const j = await helper('ner', file);
      if (!Array.isArray(j.ents)) throw new Error('Unerwartete Antwort der Namenserkennung');
      return j;
    }));
  }

  async function heicToJpeg(bytes) {
    if (platform !== 'darwin') throw new Error('HEIC geht nur auf dem Mac');
    if (!(bytes instanceof Uint8Array)) throw new TypeError('HEIC: Datei fehlt');
    if (bytes.length > MAX_HEIC) throw new Error('HEIC-Datei zu groß (höchstens 100 MB)');
    if (!isHeic(bytes)) throw new Error('Keine HEIC-Datei');
    return limited(() => inTempDir(async (dir) => {
      const input = path.join(dir, 'in.heic');
      const output = path.join(dir, 'out.jpg');
      await writeNew(input, bytes);
      await writeNew(output, '');
      await run('/usr/bin/sips', ['-s', 'format', 'jpeg', input, '--out', output]);
      const jpg = await fs.promises.readFile(output);
      if (!startsWith(jpg, JPEG)) throw new Error('HEIC konnte nicht umgewandelt werden');
      return jpg;
    }));
  }

  // Beim Start: Altordner und liegengebliebene Arbeitsverzeichnisse (älter als 10 Minuten) löschen.
  function sweep() {
    const removed = [];
    let names;
    try { names = fs.readdirSync(tmpRoot); } catch (_) { return removed; }
    const now = Date.now();
    for (const name of names) {
      if (!name.startsWith(PREFIX)) continue;
      const dir = path.join(tmpRoot, name);
      if (dirs.has(dir)) continue;
      try {
        const st = fs.lstatSync(dir);
        if (!st.isDirectory()) continue;
        if (name !== LEGACY_DIR && now - st.mtimeMs <= SWEEP_AGE) continue;
        fs.rmSync(dir, RM);
        removed.push(name);
      } catch (_) { /* nächstes Mal */ }
    }
    return removed;
  }

  // Beim Beenden: wartende Aufrufe ablehnen, Kindprozesse beenden, aktive Verzeichnisse sofort löschen.
  function dispose() {
    disposed = true;
    for (const w of waiting.splice(0)) w.reject(new Error(GONE));
    for (const c of procs) {
      try { c.kill('SIGKILL'); } catch (_) { /* schon beendet */ }
    }
    for (const d of dirs) {
      try { fs.rmSync(d, RM); } catch (_) { /* nächster Start: sweep */ }
    }
  }

  return { ocr, ner, heicToJpeg, sweep, dispose };
}

// Kommt ein IPC-Aufruf aus dem Hauptframe des App-Fensters, das app/index.html zeigt? Verglichen werden Dateipfade,
// keine URL-Strings: loadFile baut die URL per url.format und kodiert damit anders als pathToFileURL.
function isAppFrame(e, webContents, page, platform = process.platform) {
  try {
    if (!e || !webContents || e.sender !== webContents) return false;
    const frame = e.senderFrame;
    if (!frame || frame !== e.sender.mainFrame) return false;
    const url = new URL(frame.url);
    if (url.protocol !== 'file:') return false;
    url.search = '';
    url.hash = '';
    // url.format lässt „%“ im Pfad stehen; ein „%“ ohne zwei Hex-Ziffern bleibt auch in der Frame-URL so
    // (Chromium wie WHATWG) und würde fileURLToPath scheitern lassen – als %25 kodieren.
    url.pathname = url.pathname.replace(/%(?![0-9A-Fa-f]{2})/g, '%25');
    const file = fileURLToPath(url, { windows: platform === 'win32' });
    return platform === 'win32' ? file.toLowerCase() === page.toLowerCase() : file === page;
  } catch (_) {
    return false;
  }
}

module.exports = { createTools, isAppFrame };
