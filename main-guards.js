// Prüfungen für main.js als reine Funktionen (ohne Electron, testbar mit `node --test`, test/main-guards.test.js):
// welche Anfragen die Netzwerksperre durchlässt, welches Menü der Renderer bauen darf und welcher Dateiname beim
// Speichern vorgeschlagen wird. Eingaben aus dem Renderer gelten als nicht vertrauenswürdig.
'use strict';
const path = require('path');
const { fileURLToPath } = require('url');

// ---------- Netzwerksperre ----------
// Dateipfad einer file:-URL ohne Host (Windows: mit Laufwerksbuchstaben), sonst null. Verglichen werden Pfade, keine
// URL-Strings: loadFile baut die URL per url.format und kodiert damit anders als pathToFileURL. url.format lässt „%“ im
// Pfad stehen; ein „%“ ohne zwei Hex-Ziffern bleibt auch in der URL von Chromium so (wie WHATWG) und würde
// fileURLToPath scheitern lassen – daher als %25 kodieren. Kodierte Trenner (%2F, unter Windows auch %5C) lehnt
// fileURLToPath ab.
function fileUrlPath(href, platform = process.platform) {
  try {
    const url = new URL(href);
    if (url.protocol !== 'file:' || url.host !== '') return null;
    url.search = '';
    url.hash = '';
    url.pathname = url.pathname.replace(/%(?![0-9A-Fa-f]{2})/g, '%25');
    return fileURLToPath(url, { windows: platform === 'win32' });
  } catch (_) {
    return null;
  }
}

// Liegt `file` unterhalb von `dir`? Rein lexikalisch (path.relative), unter Windows ohne Groß-/Kleinschreibung (auch
// beim Laufwerksbuchstaben); `dir` selbst zählt nicht.
function isInside(file, dir, platform = process.platform) {
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  const fold = (p) => (win ? P.resolve(p).toLowerCase() : P.resolve(p));
  const rel = P.relative(fold(dir), fold(file));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel);
}

// Darf eine Anfrage (onBeforeRequest) durch? file: nur ohne Host und mit einem Pfad unterhalb von `appDir` (app/ im
// Paket bzw. im Projektordner: index.html, shim.js, app.js, vendor/ mit dem pdf.js-Worker); data: und blob: (von der
// Seite erzeugt); devtools: nur ungepackt. Alles andere – http(s), ws(s), chrome-extension:, chrome:, fremde Dateien,
// Netzlaufwerke – wird abgebrochen.
function isAllowedRequest(url, appDir, isPackaged, platform = process.platform) {
  let protocol;
  try {
    ({ protocol } = new URL(url));
  } catch (_) {
    return false;
  }
  if (protocol === 'data:' || protocol === 'blob:') return true;
  if (protocol === 'devtools:') return !isPackaged;
  if (protocol !== 'file:') return false;
  const file = fileUrlPath(url, platform);
  return file !== null && typeof appDir === 'string' && appDir !== '' && isInside(file, appDir, platform);
}

// ---------- Menü aus dem Renderer ----------
// Erlaubt sind nur die Schlüssel, die app/shim.js aus dem Menü von app/app.js macht: label, accelerator, type,
// id (statt click, „m<Zahl>“), role und submenu. Rollen nur zum Bearbeiten von Text (keine Entwicklerwerkzeuge, kein
// Neuladen, kein Beenden – die setzt main.js selbst), Typen nur normal und separator, höchstens zwei Ebenen.
// Unbekannte Schlüssel fallen weg; ein Eintrag mit unzulässigem Wert (Rolle, Typ, id, zu langer Text, Untermenü zu
// tief) fällt ganz weg.
const MENU_ROLES = new Set(['cut', 'copy', 'paste', 'selectAll']);
const MENU_TYPES = new Set(['normal', 'separator']);
const MENU_DEPTH = 2;
const MENU_ITEMS = 50;
const MAX_LABEL = 100;
const MAX_ACCELERATOR = 40;
const MAX_ID = 12;
// C0, DEL, C1 und Bidi-Steuerzeichen (könnten eine Dateiendung oder Beschriftung verdreht anzeigen)
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const hasControl = (s) => s.search(CONTROL) !== -1;

const MENU_CHECKS = {
  label: (v) => typeof v === 'string' && v.length <= MAX_LABEL && !hasControl(v),
  accelerator: (v) => typeof v === 'string' && v.length <= MAX_ACCELERATOR && /^[\x21-\x7e]+$/.test(v),
  type: (v) => MENU_TYPES.has(v),
  id: (v) => typeof v === 'string' && v.length <= MAX_ID && /^m\d+$/.test(v),
  role: (v) => MENU_ROLES.has(v),
};

function sanitizeMenu(tpl) {
  const list = (items, depth) => (Array.isArray(items) ? items.slice(0, MENU_ITEMS) : [])
    .map((item) => entry(item, depth)).filter(Boolean);
  const entry = (item, depth) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const out = {};
    for (const key of Object.keys(item)) {
      const value = item[key];
      if (value === undefined) continue;
      if (key === 'submenu') {
        if (depth >= MENU_DEPTH || !Array.isArray(value)) return null;
        out.submenu = list(value, depth + 1);
      } else if (Object.hasOwn(MENU_CHECKS, key)) {
        if (!MENU_CHECKS[key](value)) return null;
        out[key] = value;
      }
    }
    // Electron verlangt label, role oder type; ein Eintrag ohne label und role, der kein Trenner ist, fällt weg
    if (!('label' in out) && !('role' in out) && out.type !== 'separator') return null;
    return out;
  };
  return list(tpl, 1);
}

// ---------- Dateiname beim Speichern ----------
// Vorschlag für den Speichern-Dialog: nur der letzte Pfadteil (/ und \), ohne Steuerzeichen; unter Windows verbotene
// Zeichen (: * ? " < > |) werden zu „_“, führende Punkte (versteckte Datei) und Leerzeichen sowie Punkte am Ende fallen
// weg, reservierte Windows-Namen (CON, NUL, COM1, …) bekommen ein „_“ davor, höchstens 200 Zeichen (Endung bleibt).
// Umlaute und übliche Sonderzeichen (& ( ) – # , % ' !) bleiben. Leer → Dokument_geschwaerzt.pdf.
const DEFAULT_NAME = 'Dokument_geschwaerzt.pdf';
const MAX_NAME = 200;
function sanitizeName(name) {
  let s = typeof name === 'string' ? name.replace(CONTROL, '') : '';
  s = s.split(/[\\/]/).pop();
  s = s.replace(/[:*?"<>|]/g, '_').replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) s = `_${s}`;
  const chars = Array.from(s);
  if (chars.length > MAX_NAME) {
    const ext = /\.[^.\s]{1,10}$/.exec(s);
    const tail = ext ? Array.from(ext[0]) : [];
    s = chars.slice(0, MAX_NAME - tail.length).join('').replace(/[\s.]+$/, '') + tail.join('');
  }
  return s || DEFAULT_NAME;
}

module.exports = {
  isAllowedRequest, fileUrlPath, isInside, sanitizeMenu, sanitizeName,
  DEFAULT_NAME, MENU_ROLES, MENU_DEPTH, MAX_NAME,
};
