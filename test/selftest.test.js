// Tests für selftest.js (Selbsttest der gepackten App): `npm test` (node --test). Der Schalter --selftest=<datei>, das
// eingebettete PDF und Testbild, die Auswertung jeder Prüfung (ok, fail, skip), der Code für die App-Seite (vm-Kontext
// mit Attrappen für claude.use, Canvas, pdf.js, navigator.permissions, window.open, Image, location und das DOM mit CSP)
// und der Ablauf mit Attrappen für app, BrowserWindow und das App-Fenster: Ergebnisdatei, Exit-Code,
// Zeitüberschreitungen. Ob die Prüfungen in echtem Electron greifen, zeigt der Lauf an der gepackten App (release.yml;
// lokal: CLAUDE.md, Abschnitt Entwickeln).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { EventEmitter } = require('events');
const st = require('../selftest');

const ROOT = path.join(__dirname, '..');
const OS = 'Version 27.2 (Build 26B123)';
const ALL = ['Language', 'Script', 'TokenType', 'NameType'];
const BASIC = ['Language', 'Script', 'TokenType'];
const BLOCKED = Object.assign(new Error("ERR_BLOCKED_BY_CLIENT (-20) loading 'http://example.invalid/'"), { code: 'ERR_BLOCKED_BY_CLIENT', errno: -20 });
const NOT_RESOLVED = Object.assign(new Error('ERR_NAME_NOT_RESOLVED (-105)'), { code: 'ERR_NAME_NOT_RESOLVED', errno: -105 });
const APP_URL = 'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app/index.html';
const DENIED = { geolocation: 'denied', notifications: 'denied' };
const PAGE_SCRIPTS = ['vendor/pdf.min.js', 'vendor/jspdf.umd.min.js', 'shim.js', 'app.js'];
const V_ELEM = { directive: 'script-src-elem', blocked: 'inline', disposition: 'enforce' };
const V_ATTR = { directive: 'script-src-attr', blocked: 'inline', disposition: 'enforce' };
// Antwort von pageInlineScript, wenn die CSP greift
const INLINE_OK = { script: 'blocked', attr: 'blocked', violations: [V_ELEM, V_ATTR], scripts: PAGE_SCRIPTS, ver: 'App-Version 12' };

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selftest-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('resultFile: nur mit --selftest=<datei>, Pfad absolut', () => {
  assert.equal(st.resultFile(['/Applications/Schwärzen.app/Contents/MacOS/Schwärzen']), null);
  assert.equal(st.resultFile(['electron', '.']), null);
  assert.equal(st.resultFile(['app', '--selftest']), null);
  assert.equal(st.resultFile(['app', '--selftest=']), null);
  assert.equal(st.resultFile(['app', '--selftest=/tmp/ergebnis.json']), path.resolve('/tmp/ergebnis.json'));
  assert.equal(st.resultFile(['app', '--selftest=ergebnis.json']), path.resolve('ergebnis.json'));
  assert.equal(st.resultFile(['app', '--selftest=a.json', '--selftest=b.json']), path.resolve('b.json'));
});

test('onePagePdf: eine Seite, Querverweistabelle mit echten Offsets', () => {
  const pdf = st.onePagePdf();
  assert.match(pdf, /^%PDF-1\.4\n/);
  assert.match(pdf, /\/Count 1\b/);
  assert.match(pdf, /\(Petra Mueller\) Tj/);
  assert.match(pdf, /^[\x20-\x7e\n]*$/, 'nur ASCII (Länge = Bytes)');
  const xref = Number(pdf.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  assert.equal(pdf.slice(xref, xref + 5), 'xref\n');
  const entries = pdf.slice(xref).split('\n').slice(3, 8);
  entries.forEach((e, i) => {
    assert.match(e, /^\d{10} 00000 n $/);
    assert.ok(pdf.startsWith(`${i + 1} 0 obj\n`, Number(e.slice(0, 10))), `Objekt ${i + 1}`);
  });
  const stream = pdf.match(/<< \/Length (\d+) >>\nstream\n([^\n]*)\nendstream/);
  assert.equal(Number(stream[1]), stream[2].length);
});

// CRC-32 (PNG, zlib) ohne zlib.crc32, das es erst ab Node 20.15/22.2 gibt
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

test('PROBE_PNG: gültiges PNG (Signatur, Chunks mit CRC, 1×1 RGB, IDAT entpackbar)', () => {
  const png = st.PROBE_PNG;
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const len = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + len);
    assert.equal(png.readUInt32BE(at + 8 + len), crc32(png.subarray(at + 4, at + 8 + len)), `CRC ${type}`);
    chunks.push([type, data]);
    at += 12 + len;
  }
  assert.deepEqual(chunks.map((c) => c[0]), ['IHDR', 'IDAT', 'IEND']);
  const ihdr = chunks[0][1];
  assert.deepEqual([ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ihdr[8], ihdr[9], ihdr[10], ihdr[11], ihdr[12]], [1, 1, 8, 2, 0, 0, 0]);
  assert.deepEqual([...zlib.inflateSync(chunks[1][1])], [0, 255, 255, 255], 'Filter 0, ein weißes Pixel');
});

test('nerVerdict: Treffer ok; ohne Treffer skip nur bei Deutsch mit TokenType ohne NameType', () => {
  const info = (de, en) => `macOS ${OS}; Tag-Schemes für Wörter – de: ${de}; en: ${en}`;
  assert.deepEqual(st.nerVerdict(3, { os: OS, de: ALL, en: ALL }), { status: 'ok', detail: `3 Treffer – ${info(ALL.join(', '), ALL.join(', '))}` });
  assert.equal(st.nerVerdict(1, { os: OS, error: 'kaputt' }).status, 'ok');
  assert.deepEqual(st.nerVerdict(0, { os: OS, de: BASIC, en: ALL }),
    { status: 'skip', detail: `Keine Namenserkennung für Deutsch auf diesem Mac (NameType nicht verfügbar) – ${info(BASIC.join(', '), ALL.join(', '))}` });
  for (const nl of [{ os: OS, de: ALL, en: ALL }, { os: OS, de: [], en: [] }, { os: OS, de: ['Language'], en: [] }, { os: 'Darwin 25.1.0', error: 'execution error' }]) {
    const v = st.nerVerdict(0, nl);
    assert.equal(v.status, 'fail', JSON.stringify(nl));
    assert.match(v.detail, /^keine Treffer – macOS /);
  }
});

test('Auswertung: Brücke, Sandbox, Texterkennung, HEIC, pdf.js, Netzwerk, Temp', () => {
  const bridge = { keys: [...st.BRIDGE_KEYS], require: 'undefined', process: 'undefined', platform: 'darwin' };
  assert.equal(st.evalBridge(bridge, 'darwin').status, 'ok');
  assert.equal(st.evalBridge({ ...bridge, keys: [...st.BRIDGE_KEYS].reverse() }, 'darwin').status, 'ok');
  for (const bad of [null, { ...bridge, keys: null }, { ...bridge, keys: [...st.BRIDGE_KEYS, 'spawn'] }, { ...bridge, keys: st.BRIDGE_KEYS.slice(1) },
    { ...bridge, require: 'function' }, { ...bridge, process: 'object' }, { ...bridge, platform: 'win32' }]) {
    assert.equal(st.evalBridge(bad, 'darwin').status, 'fail', JSON.stringify(bad));
  }
  assert.match(st.evalBridge({ ...bridge, keys: ['platform', 'tmpdir', 'spawn'] }, 'darwin').detail, /Schlüssel platform, tmpdir, spawn, erwartet platform, ocr/);

  const sandbox = { pid: 7, metrics: [{ pid: 1, type: 'Browser', sandboxed: false }, { pid: 7, type: 'Tab', sandboxed: true }], webPreferences: { sandbox: true }, enableSandbox: true };
  assert.deepEqual(st.evalSandbox(sandbox), { status: 'ok', detail: 'Renderer (pid 7, Tab) sandboxed; sandbox: true; app.enableSandbox()' });
  assert.match(st.evalSandbox({ ...sandbox, metrics: [{ pid: 7, type: 'Tab', sandboxed: false }] }).detail, /nicht sandboxed \(false\)/);
  assert.match(st.evalSandbox({ ...sandbox, metrics: [{ pid: 7, type: 'Tab' }] }).detail, /nicht sandboxed \(undefined\)/);
  assert.match(st.evalSandbox({ ...sandbox, pid: 8 }).detail, /pid 8\) fehlt/);
  // app.enableSandbox() überdeckt ein sandbox: false im Fenster – der Selbsttest meldet es trotzdem
  assert.deepEqual(st.evalSandbox({ ...sandbox, webPreferences: { sandbox: false } }), { status: 'fail', detail: 'webPreferences.sandbox ist false' });
  assert.deepEqual(st.evalSandbox({ ...sandbox, enableSandbox: false }), { status: 'fail', detail: 'app.enableSandbox() nicht aufgerufen' });

  const lines = ['Sehr geehrte Frau Petra Müller,', 'Ihre Kundennummer 4471-208-93.', 'Thomas Krüger, Stadtwerke Köln GmbH'];
  assert.equal(st.evalOcr({ lines }, 'darwin').status, 'ok');
  assert.match(st.evalOcr({ lines }, 'darwin').detail, /^3 von 3 Zeilen: /);
  assert.equal(st.evalOcr({ lines: lines.slice(0, 2) }, 'darwin').status, 'fail');
  assert.equal(st.evalOcr({ lines: ['a', 'b', 'c'] }, 'win32').status, 'fail');
  assert.deepEqual(st.evalOcr({ error: 'Keine Windows-Texterkennung installiert (…)' }, 'win32'), { status: 'skip', detail: 'Keine Windows-Texterkennung installiert (…)' });
  // auf dem Mac gibt es kein skip
  assert.equal(st.evalOcr({ error: 'Keine Windows-Texterkennung installiert' }, 'darwin').status, 'fail');
  assert.deepEqual(st.evalOcr({ error: 'osascript: …/helpers/ocr-mac.js: No such file or directory' }, 'darwin'),
    { status: 'fail', detail: 'osascript: …/helpers/ocr-mac.js: No such file or directory' });

  assert.deepEqual(st.evalHeic({ error: 'Keine HEIC-Datei' }), { status: 'ok', detail: 'abgelehnt: Keine HEIC-Datei' });
  assert.equal(st.evalHeic({ error: 'Nicht erlaubt' }).status, 'fail');
  assert.equal(st.evalHeic({ accepted: true, size: 3 }).status, 'fail');

  const pdf = { pages: 1, text: 'Petra Mueller', dark: 120, webWorker: true };
  assert.equal(st.evalPdf(pdf).status, 'ok');
  for (const [bad, re] of [[{ ...pdf, pages: 2 }, /2 Seiten/], [{ ...pdf, text: '' }, /Petra/], [{ ...pdf, dark: 0 }, /leer/],
    [{ ...pdf, webWorker: false }, /ohne Web Worker/], [{ error: 'Invalid PDF structure.' }, /Invalid PDF/], [null, /keine Antwort/]]) {
    assert.match(st.evalPdf(bad).detail, re);
    assert.equal(st.evalPdf(bad).status, 'fail');
  }

  assert.deepEqual(st.evalNetwork(BLOCKED), { status: 'ok', detail: 'http://example.invalid/: ERR_BLOCKED_BY_CLIENT (Sperre)' });
  assert.deepEqual(st.evalNetwork(NOT_RESOLVED), { status: 'fail', detail: 'http://example.invalid/: ERR_NAME_NOT_RESOLVED, erwartet ERR_BLOCKED_BY_CLIENT' });
  assert.equal(st.evalNetwork(null).status, 'fail');

  assert.deepEqual(st.evalTemp([], '/tmp'), { status: 'ok', detail: 'kein schwaerzen-*-Verzeichnis in /tmp' });
  assert.deepEqual(st.evalTemp(['schwaerzen-abc'], '/tmp'), { status: 'fail', detail: 'übrig in /tmp: schwaerzen-abc' });
});

test('Auswertung: Berechtigungen, window.open, fremde Datei als Bild, Navigation', () => {
  assert.deepEqual(st.PERMISSIONS, ['geolocation', 'notifications']);
  assert.deepEqual(st.evalPermissions(DENIED), { status: 'ok', detail: 'navigator.permissions.query – geolocation: denied, notifications: denied' });
  for (const bad of [{ geolocation: 'granted', notifications: 'denied' }, { geolocation: 'denied', notifications: 'prompt' },
    { geolocation: 'denied' }, { geolocation: 'Fehler: x', notifications: 'denied' }, {}, null, 'denied']) {
    assert.equal(st.evalPermissions(bad).status, 'fail', JSON.stringify(bad));
  }
  assert.match(st.evalPermissions({ geolocation: 'granted', notifications: 'denied' }).detail, /^erwartet überall denied – geolocation: granted, notifications: denied$/);

  assert.deepEqual(st.evalPopup({ page: ['null', 'null'], created: 0, extra: 0 }), { status: 'ok', detail: 'window.open 2× null, kein neues Fenster' });
  for (const [bad, re] of [[{ page: ['window', 'null'], created: 0, extra: 0 }, /window\.open lieferte \["window","null"\]/],
    [{ page: ['null', 'Fehler: x'], created: 0, extra: 0 }, /erwartet null/], [{ page: [], created: 0, extra: 0 }, /erwartet null/],
    [{ page: null, created: 0, extra: 0 }, /erwartet null/], [{ page: ['null'], created: 1, extra: 0 }, /1× did-create-window/],
    [{ page: ['null'], created: 0, extra: 2 }, /2 zusätzliche Fenster/]]) {
    const r = st.evalPopup(bad);
    assert.equal(r.status, 'fail', JSON.stringify(bad));
    assert.match(r.detail, re);
  }

  const url = 'file:///tmp/selbsttest-probe-1.png';
  assert.deepEqual(st.evalLocalFile({ url, file: 'error', data: 'load' }), { status: 'ok', detail: `${url}: onerror; dieselben Bytes als data:-URL geladen` });
  assert.deepEqual(st.evalLocalFile({ url, file: 'load', data: 'load' }), { status: 'fail', detail: `${url}: load, erwartet error` });
  assert.deepEqual(st.evalLocalFile({ url, file: 'timeout', data: 'load' }), { status: 'fail', detail: `${url}: timeout, erwartet error` });
  // ohne geladenes Kontrollbild sagt onerror nichts über die Sperre
  assert.deepEqual(st.evalLocalFile({ url, file: 'error', data: 'error' }), { status: 'fail', detail: 'Testbild als data:-URL: error, erwartet load' });

  const doc = { url: APP_URL, timeOrigin: 1700000000000.25 };
  const nav = { target: url, seen: [{ url, prevented: true }], before: doc, after: { ...doc } };
  assert.deepEqual(st.evalNavigation(nav), { status: 'ok', detail: `${url}: will-navigate verhindert, App-Seite unverändert` });
  assert.deepEqual(st.evalNavigation({ ...nav, seen: [] }), { status: 'fail', detail: 'will-navigate kam nicht' });
  assert.deepEqual(st.evalNavigation({ ...nav, seen: [{ url, prevented: false }] }), { status: 'fail', detail: `will-navigate nicht verhindert (${url})` });
  for (const after of [{ ...doc, timeOrigin: 1700000000999 }, { ...doc, url }, null]) {
    const r = st.evalNavigation({ ...nav, after });
    assert.equal(r.status, 'fail');
    assert.match(r.detail, /^App-Seite ersetzt \(vorher /);
  }
});

test('Auswertung: eingeschleustes Inline-Skript – nicht ausgeführt, CSP-Meldung für beide, Gegenprobe app.js', () => {
  assert.deepEqual(Object.keys(st.INLINE_DIRECTIVES), ['script-src-elem', 'script-src-attr']);
  assert.deepEqual(st.evalInlineScript(INLINE_OK), { status: 'ok', detail: 'Inline-<script> und onerror-Attribut nicht ausgeführt, '
    + 'CSP meldet script-src-elem und script-src-attr; Skripte der Seite: vendor/pdf.min.js, vendor/jspdf.umd.min.js, shim.js, app.js; '
    + 'app.js gelaufen (#ver "App-Version 12")' });
  // Reihenfolge egal, weitere Meldungen stören nicht
  const other = { directive: 'img-src', blocked: 'file:///tmp/x.png', disposition: 'enforce' };
  assert.equal(st.evalInlineScript({ ...INLINE_OK, violations: [other, V_ATTR, V_ELEM] }).status, 'ok');
  for (const [bad, re] of [
    [{ ...INLINE_OK, script: 'ran' }, /^Inline-<script> wurde ausgeführt$/],
    [{ ...INLINE_OK, script: undefined }, /^Inline-<script>: undefined$/],
    [{ ...INLINE_OK, attr: 'ran' }, /^onerror-Attribut wurde ausgeführt$/],
    [{ ...INLINE_OK, attr: 'no-error-event' }, /^kein error-Ereignis am Testbild, onerror-Attribut nicht geprüft \(no-error-event\)$/],
    // nicht gelaufen, aber ohne CSP-Meldung: nicht belegt, dass die CSP es verhindert hat
    [{ ...INLINE_OK, violations: [] }, /^keine CSP-Meldung script-src-elem für das Inline-<script> \(gemeldet: \[\]\); keine CSP-Meldung script-src-attr für das onerror-Attribut/],
    [{ ...INLINE_OK, violations: [V_ELEM] }, /^keine CSP-Meldung script-src-attr für das onerror-Attribut \(gemeldet: \[\{"directive":"script-src-elem"/],
    [{ ...INLINE_OK, violations: [{ ...V_ELEM, blocked: 'file:///x/app/a.js' }, V_ATTR] }, /^keine CSP-Meldung script-src-elem/],
    [{ ...INLINE_OK, violations: [{ ...V_ELEM, directive: 'script-src' }, V_ATTR] }, /^keine CSP-Meldung script-src-elem/],
    [{ ...INLINE_OK, violations: null }, /keine CSP-Meldung script-src-elem.*keine CSP-Meldung script-src-attr/],
    // Gegenprobe: ein Skript ohne src (z. B. die Probe nicht entfernt), app.js fehlt oder ist nicht gelaufen
    [{ ...INLINE_OK, scripts: [...PAGE_SCRIPTS, null] }, /^Skript ohne src auf der Seite \(\[.*"app\.js",null\]\)$/],
    [{ ...INLINE_OK, scripts: [] }, /^Skript ohne src auf der Seite \(\[\]\); app\.js nicht gelaufen/],
    [{ ...INLINE_OK, scripts: PAGE_SCRIPTS.slice(0, 3) }, /^app\.js nicht gelaufen \(Skripte \[.*"shim\.js"\], #ver "App-Version 12"\)$/],
    [{ ...INLINE_OK, ver: '' }, /^app\.js nicht gelaufen \(Skripte .*, #ver ""\)$/],
    [{ ...INLINE_OK, ver: null }, /^app\.js nicht gelaufen/],
    [{ error: "Cannot read properties of undefined (reading 'appendChild')" }, /^Cannot read properties/],
    [null, /^keine Antwort$/],
  ]) {
    const r = st.evalInlineScript(bad);
    assert.equal(r.status, 'fail', JSON.stringify(bad));
    assert.match(r.detail, re, JSON.stringify(bad));
  }
});

test('withProbeFile: PNG im Temp-Ordner ohne schwaerzen-, danach gelöscht – auch bei Fehler', async (t) => {
  const root = tmpDir(t);
  let seen = null;
  const r = await st.withProbeFile(root, async (file) => {
    seen = file;
    assert.equal(path.dirname(file), root);
    assert.match(path.basename(file), /^selbsttest-probe-\d+-[0-9a-f]{12}\.png$/);
    assert.ok(!path.basename(file).startsWith('schwaerzen-'));
    assert.deepEqual(fs.readFileSync(file), st.PROBE_PNG);
    assert.ok(pathToFileURL(file).href.startsWith('file:///'));
    return 'fertig';
  });
  assert.equal(r, 'fertig');
  assert.equal(fs.existsSync(seen), false);
  await assert.rejects(st.withProbeFile(root, async () => { throw new Error('kaputt'); }), /kaputt/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('leftoverDirs: nur schwaerzen-*-Verzeichnisse, keine Dateien mit dem Präfix', (t) => {
  const root = tmpDir(t);
  for (const d of ['schwaerzen-b1', 'schwaerzen-app', 'schwaerzen-a2', 'anderes', 'Schwaerzen-gross']) fs.mkdirSync(path.join(root, d));
  // z. B. das Test-PNG eines früheren Build-Schritts (früher scripts/test-ocr-windows.ps1)
  for (const f of ['schwaerzen-test.png', 'schwaerzen-datei']) fs.writeFileSync(path.join(root, f), 'x');
  assert.deepEqual(st.leftoverDirs(root), ['schwaerzen-a2', 'schwaerzen-app', 'schwaerzen-b1']);
  assert.deepEqual(st.leftoverDirs(tmpDir(t)), []);
});

// ---------- Code für die App-Seite (executeJavaScript), im vm-Kontext gegen Attrappen ----------
// Ergebnisse aus dem vm-Kontext haben dessen Prototypen, daher über JSON vergleichen.
const plain = (v) => JSON.parse(JSON.stringify(v));
// Canvas-Attrappe: zeichnet fillText auf, toBlob liefert PNG-Bytes, getImageData `dark` dunkle Pixel.
function fakeDocument({ dark = 0 } = {}) {
  const canvases = [];
  const document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const text = [];
      const c = {
        width: 0, height: 0, text, blobType: null,
        getContext: () => ({
          fillRect() {}, fillText: (t, x, y) => text.push([t, x, y]),
          getImageData: (_x, _y, w, h) => {
            const data = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let i = 0; i < dark; i++) data[i * 4] = 0;
            return { data };
          },
        }),
        toBlob(cb, type) { c.blobType = type; cb({ arrayBuffer: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer }); },
      };
      canvases.push(c);
      return c;
    },
  };
  return { document, canvases };
}

test('pageTool: Werkzeuge über claude.use("desktop").tools wie die App, Fehler als { error }', async () => {
  const calls = [];
  const tools = {
    ocr: async (b) => { calls.push(['ocr', [...b]]); return { lines: st.OCR_LINES.map((t) => ({ t, w: [], b: [0, 0, 1, 1] })) }; },
    ner: async (t) => { calls.push(['ner', t]); return { ents: [[19, 31, 'PersonalName']] }; },
    heicToJpeg: async (b) => { calls.push(['heic', b.constructor.name, b.length]); throw new Error('Keine HEIC-Datei'); },
  };
  const { document, canvases } = fakeDocument();
  const window = { claude: { use: async (n) => (n === 'desktop' ? { tools } : null) } };
  const run = (...args) => vm.runInNewContext(st.inPage(st.pageTool, ...args), { window, document });

  assert.deepEqual(plain(await run('ocr', st.OCR_LINES)), { lines: st.OCR_LINES });
  assert.equal(canvases.length, 1);
  assert.equal(canvases[0].blobType, 'image/png');
  assert.deepEqual(canvases[0].text.map((t) => t[0]), st.OCR_LINES, 'drei Zeilen ins Canvas');
  assert.deepEqual(calls[0], ['ocr', [0x89, 0x50, 0x4e, 0x47]]);

  assert.deepEqual(plain(await run('ner', st.NER_TEXT)), { ents: [[19, 31, 'PersonalName']] });
  assert.deepEqual(calls[1], ['ner', st.NER_TEXT]);

  assert.deepEqual(plain(await run('heic', [0xff, 0xd8, 0xff])), { error: 'Keine HEIC-Datei' });
  assert.deepEqual(calls[2], ['heic', 'Uint8Array', 3]);

  // ohne Brücke (claude fehlt) und mit unerwarteter Antwort: { error }, keine Exception
  const none = await vm.runInNewContext(st.inPage(st.pageTool, 'ocr', st.OCR_LINES), { window: {}, document });
  assert.match(none.error, /reading 'use'/);
  tools.ocr = async () => ({});
  assert.match((await run('ocr', st.OCR_LINES)).error, /map/);
});

test('pagePdf: eigener PDFWorker, Text, Rendern, Web Worker erkannt; Worker immer beendet', async () => {
  class Worker {}
  const made = [];
  const pdfjsLib = (port, fail) => ({
    PDFWorker: class { constructor() { this.port = port; this.destroyed = false; made.push(this); } destroy() { this.destroyed = true; } },
    getDocument(o) {
      made.at(-1).params = o;
      if (fail) return { promise: Promise.reject(new Error(fail)) };
      const page = {
        getTextContent: async () => ({ items: [{ str: 'Petra' }, { str: 'Mueller' }] }),
        getViewport: ({ scale }) => ({ width: 595.3 * scale, height: 841.9 * scale }),
        render: () => ({ promise: Promise.resolve() }),
      };
      return { promise: Promise.resolve({ numPages: 1, getPage: async (n) => (n === 1 ? page : null), destroy: async () => {} }) };
    },
  });
  const pdf = st.onePagePdf();
  const run = (lib, dark = 0) => {
    const { document, canvases } = fakeDocument({ dark });
    const r = vm.runInNewContext(st.inPage(st.pagePdf, pdf), { window: { pdfjsLib: lib }, document, Worker, TextEncoder });
    return Promise.resolve(r).then((v) => ({ r: plain(v), canvases }));
  };

  let { r, canvases } = await run(pdfjsLib(new Worker()), 42);
  assert.deepEqual(r, { pages: 1, text: 'Petra Mueller', dark: 42, webWorker: true });
  assert.deepEqual([canvases[0].width, canvases[0].height], [595, 842]);
  const w = made.at(-1);
  assert.equal(w.destroyed, true);
  assert.equal(w.params.worker, w, 'getDocument mit dem eigenen Worker');
  assert.equal(w.params.isEvalSupported, false);
  assert.equal(Buffer.from(w.params.data).toString('latin1'), pdf);

  // Ersatz im Hauptthread (LoopbackPort statt Worker) → webWorker false
  ({ r } = await run(pdfjsLib({ postMessage() {} })));
  assert.equal(r.webWorker, false);
  assert.equal(r.dark, 0);

  ({ r } = await run(pdfjsLib(new Worker(), 'Invalid PDF structure.')));
  assert.deepEqual(r, { error: 'Invalid PDF structure.' });
  assert.equal(made.at(-1).destroyed, true);

  ({ r } = await run(undefined));
  assert.match(r.error, /PDFWorker/);
});

test('pagePermissions: navigator.permissions.query je Name, Fehler als Text', async () => {
  const asked = [];
  const navigator = { permissions: { query: async (d) => { asked.push(d); if (d.name === 'kaputt') throw new TypeError('unbekannt'); return { state: 'denied' }; } } };
  const r = await vm.runInNewContext(st.inPage(st.pagePermissions, [...st.PERMISSIONS, 'kaputt']), { navigator });
  assert.deepEqual(plain(r), { ...DENIED, kaputt: 'Fehler: unbekannt' });
  assert.deepEqual(plain(asked), [{ name: 'geolocation' }, { name: 'notifications' }, { name: 'kaputt' }]);
  // ohne navigator.permissions: Fehler je Name, keine Exception
  assert.match((await vm.runInNewContext(st.inPage(st.pagePermissions, ['geolocation']), { navigator: {} })).geolocation, /^Fehler: /);
});

test('pagePopup: eigene Seite und about:blank, null bleibt null, ein Fenster wird geschlossen', () => {
  const opened = [];
  const closed = [];
  const run = (open) => plain(vm.runInNewContext(st.inPage(st.pagePopup), { location: { href: APP_URL }, window: { open } }));
  assert.deepEqual(run((url, target) => { opened.push([url, target]); return null; }), ['null', 'null']);
  assert.deepEqual(opened, [[APP_URL, '_blank'], ['about:blank', '_blank']]);
  assert.deepEqual(run((url) => ({ close: () => closed.push(url) })), ['window', 'window']);
  assert.deepEqual(closed, [APP_URL, 'about:blank']);
  assert.deepEqual(run(() => { throw new Error('verboten'); }), ['Fehler: verboten', 'Fehler: verboten']);
});

test('pageImages: Bild ohne Einfügen ins Dokument, load/error/timeout je URL', async () => {
  class Image {
    set src(url) {
      this.url = url;
      // Mikrotask: kommt sicher vor jedem Timer, auch auf einem ausgelasteten Runner
      if (url.startsWith('data:')) queueMicrotask(() => this.onload());
      else if (url.startsWith('file:')) queueMicrotask(() => this.onerror());
    }
  }
  const r = await vm.runInNewContext(st.inPage(st.pageImages, ['file:///tmp/x.png', 'data:image/png;base64,AA==', 'blob:haengt'], 20),
    { Image, setTimeout, clearTimeout });
  assert.deepEqual(plain(r), ['error', 'load', 'timeout']);
  assert.doesNotMatch(st.pageImages.toString(), /appendChild|document\./);
});

test('pageDocument und pageNavigate: URL und timeOrigin des Dokuments, Navigation per location.href', () => {
  const location = { href: APP_URL };
  const ctx = { location, performance: { timeOrigin: 1234.5 } };
  assert.deepEqual(plain(vm.runInNewContext(st.inPage(st.pageDocument), ctx)), { url: APP_URL, timeOrigin: 1234.5 });
  assert.equal(vm.runInNewContext(st.inPage(st.pageNavigate, 'file:///tmp/x.png'), ctx), true);
  assert.equal(location.href, 'file:///tmp/x.png');
});

// DOM-Attrappe für pageInlineScript, wie Chromium: Ein eingefügtes Inline-<script> läuft beim Einfügen, ein Bild aus
// innerHTML (auch in einem nicht eingefügten div) löst danach error aus – erst das onerror-Attribut, dann die Listener.
// Mit `csp` läuft keins von beiden und die Verletzung kommt danach als securitypolicyviolation; ohne läuft der
// eingeschleuste Code wirklich (vm), so zeigt der Test, dass die Probe eine Ausführung bemerkt. Ereignisse per Mikrotask,
// Timer als Attrappe (feuert nur auf Aufruf): kein Test hängt an einer Wartezeit.
function inlineDom({ csp = true, errorEvent = true, head = true } = {}) {
  const listeners = new Set();
  const inHead = [];
  const timers = [];
  const cleared = [];
  const window = {};
  // Kontext der Seite; document kommt unten dazu
  const ctx = vm.createContext({ window, setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout: (id) => cleared.push(id) });
  const report = (directive) => queueMicrotask(() => {
    for (const l of [...listeners]) l({ effectiveDirective: directive, blockedURI: 'inline', disposition: 'enforce', sample: '' });
  });
  const script = (src) => ({ getAttribute: (n) => (n === 'src' ? src : null) });
  const document = {
    head: head ? {
      appendChild(el) {
        inHead.push(el);
        if (csp) report('script-src-elem');
        else vm.runInContext(el.textContent, ctx);
        return el;
      },
    } : undefined,
    get scripts() { return [...PAGE_SCRIPTS.map(script), ...inHead]; },
    getElementById: (id) => (id === 'ver' ? { textContent: 'App-Version 12' } : null),
    addEventListener(type, l) { assert.equal(type, 'securitypolicyviolation'); listeners.add(l); },
    removeEventListener(type, l) { assert.equal(type, 'securitypolicyviolation'); listeners.delete(l); },
    createElement(tag) {
      if (tag === 'script') {
        const el = { textContent: '', getAttribute: () => null, remove() { inHead.splice(inHead.indexOf(el), 1); } };
        return el;
      }
      assert.equal(tag, 'div');
      const div = {};
      Object.defineProperty(div, 'innerHTML', {
        set(html) {
          const m = html.match(/^<img src="(data:[^"]*)" onerror="([^"]*)">$/);
          assert.ok(m, html);
          const img = { src: m[1], onerror: m[2], listeners: [], addEventListener(type, l) { assert.equal(type, 'error'); img.listeners.push(l); } };
          div.firstChild = img;
          if (errorEvent) {
            queueMicrotask(() => {
              if (csp) report('script-src-attr');
              else vm.runInContext(img.onerror, ctx);
              img.listeners.forEach((l) => l({ type: 'error' }));
            });
          }
        },
      });
      return div;
    },
  };
  ctx.document = document;
  const run = (wait) => vm.runInContext(st.inPage(st.pageInlineScript, Object.keys(st.INLINE_DIRECTIVES), wait), ctx);
  return { run, window, listeners, inHead, timers, cleared };
}
const flush = () => new Promise((r) => setImmediate(r));

test('pageInlineScript: mit CSP nichts ausgeführt, beide Meldungen, ohne Warten fertig; Probe, Markierung und Listener entfernt', async () => {
  const d = inlineDom();
  const r = plain(await d.run(60000));
  assert.deepEqual(r, { ...INLINE_OK, violations: [{ ...V_ELEM }, { ...V_ATTR }] });
  assert.equal(st.evalInlineScript(r).status, 'ok');
  // fertig, sobald beide Meldungen und das error-Ereignis da sind: Timer gestellt, nicht gefeuert, wieder gelöscht
  assert.deepEqual(d.timers.map((x) => x.ms), [60000]);
  assert.deepEqual(d.cleared, [1]);
  assert.deepEqual(d.inHead, [], 'Inline-<script> wieder entfernt');
  assert.equal(d.listeners.size, 0);
  assert.ok(!('__selbsttestInline' in d.window));
  // die Oberfläche bleibt unverändert: nur das Probe-Skript kurz im head, das Bild nie im Dokument
  assert.doesNotMatch(st.pageInlineScript.toString(), /body|appendChild\((?!s\))|insertAdjacent|\.append\(/);
});

test('pageInlineScript: ohne CSP bemerkt die Probe die Ausführung (Code läuft wirklich), Ende nach der Wartezeit', async () => {
  const d = inlineDom({ csp: false });
  const pending = d.run(20);
  await flush();
  assert.equal(d.timers.length, 1);
  d.timers[0].f();
  const r = plain(await pending);
  assert.deepEqual(r, { script: 'ran', attr: 'ran', violations: [], scripts: PAGE_SCRIPTS, ver: 'App-Version 12' });
  assert.equal(st.evalInlineScript(r).status, 'fail');
  assert.deepEqual(d.inHead, []);
  assert.equal(d.listeners.size, 0);
  assert.ok(!('__selbsttestInline' in d.window));
});

test('pageInlineScript: ohne error-Ereignis nicht geprüft, Fehler im Seitencode als { error }', async () => {
  let d = inlineDom({ errorEvent: false });
  const pending = d.run(20);
  await flush();
  d.timers[0].f();
  const r = plain(await pending);
  assert.deepEqual(r, { ...INLINE_OK, attr: 'no-error-event', violations: [{ ...V_ELEM }] });
  assert.match(st.evalInlineScript(r).detail, /kein error-Ereignis am Testbild/);

  d = inlineDom({ head: false });
  const e = plain(await d.run(20));
  assert.match(e.error, /appendChild/);
  assert.equal(st.evalInlineScript(e).status, 'fail');
  assert.deepEqual(d.cleared, [1]);
  assert.equal(d.listeners.size, 0);
  assert.ok(!('__selbsttestInline' in d.window));
});

// ---------- Ablauf mit Attrappen ----------
// Die Seite antwortet je nach Prüfung (Funktionsname im Code für executeJavaScript); jeder Code muss sich kompilieren
// lassen, pageBridge läuft wirklich (vm) gegen eine Attrappe von window.__native.
// webPreferences: was webContents.getLastWebPreferences() des App-Fensters liefert; leftovers: Verzeichnisse, files:
// Dateien im Temp-Ordner. guard: der will-navigate-Handler aus main.js (verhindert jede Navigation); navigates: ob
// pageNavigate will-navigate auslöst wie Electron bei location.href.
const DOC = { url: APP_URL, timeOrigin: 1700000000000.25 };
function harness(t, { platform = 'darwin', page = {}, metrics, sandboxed = true, enableSandbox = true, webPreferences = { sandbox: true },
  loadError = BLOCKED, leftovers = [], files = [], nl = { os: OS, de: ALL, en: ALL }, guard = true, navigates = true, ...opts } = {}) {
  const dir = tmpDir(t);
  const tmpRoot = path.join(dir, 'tmp');
  fs.mkdirSync(tmpRoot);
  for (const n of leftovers) fs.mkdirSync(path.join(tmpRoot, n));
  for (const n of files) fs.writeFileSync(path.join(tmpRoot, n), 'x');
  const file = path.join(dir, 'ergebnis.json');
  const calls = [];
  const gestures = [];
  const navigations = [];
  const native = Object.fromEntries(st.BRIDGE_KEYS.map((k) => [k, () => platform]));
  const wc = new EventEmitter();
  // Electrons Event für will-navigate: url, preventDefault(), defaultPrevented
  const navigate = (url) => {
    const e = { url, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    navigations.push(e);
    wc.emit('will-navigate', e);
  };
  const answers = {
    ocr: { lines: ['Sehr geehrte Frau Petra Müller,', 'Ihre Kundennummer 4471-208-93.', 'Thomas Krüger, Stadtwerke Köln GmbH'] },
    ner: { ents: [[19, 31, 'PersonalName']] },
    heic: { error: 'Keine HEIC-Datei' },
    pagePdf: { pages: 1, text: 'Petra Mueller', dark: 500, webWorker: true },
    pagePermissions: { ...DENIED },
    pagePopup: ['null', 'null'],
    pageImages: ['error', 'load'],
    pageDocument: DOC,
    pageNavigate: async (url) => { if (navigates) navigate(url); return true; },
    pageInlineScript: INLINE_OK,
    ...page,
  };
  wc.getOSProcessId = () => 4242;
  wc.getLastWebPreferences = () => webPreferences;
  wc.executeJavaScript = (code, userGesture) => {
    new vm.Script(code); // wirft bei Syntaxfehlern
    const name = code.match(/^\((?:async )?function (\w+)/)[1];
    const args = JSON.parse(`[${code.slice(code.lastIndexOf('})(') + 3, -1)}]`);
    calls.push([name, ...args]);
    if (userGesture) gestures.push(name);
    if (name === 'pageBridge') return Promise.resolve(vm.runInNewContext(code, { window: { __native: page.native === undefined ? native : page.native } }));
    const a = answers[name === 'pageTool' ? args[0] : name];
    return typeof a === 'function' ? Promise.resolve().then(() => a(...args)) : Promise.resolve(a);
  };
  if (guard) wc.on('will-navigate', (e) => e.preventDefault());
  const win = { webContents: wc, isDestroyed: () => false };
  const windows = new Set([win]);
  const probes = [];
  class BrowserWindow {
    constructor(o) { this.options = o; this.destroyed = false; probes.push(this); windows.add(this); }
    loadURL(url) { this.url = url; return loadError ? Promise.reject(loadError) : Promise.resolve(); }
    destroy() { this.destroyed = true; windows.delete(this); }
    isDestroyed() { return this.destroyed; }
    static getAllWindows() { return [...windows]; }
  }
  const app = {
    exits: [],
    getVersion: () => '9.9.9',
    getAppMetrics: () => metrics || [{ pid: 1, type: 'Browser', sandboxed: false }, { pid: 4242, type: 'Tab', sandboxed }],
    commandLine: { hasSwitch: (s) => s === 'enable-sandbox' && enableSandbox },
    exit(code) { this.exits.push(code); },
  };
  const tools = { disposed: 0, dispose() { this.disposed++; } };
  const run = st.runSelftest({ app, BrowserWindow, win, tools, file, platform, tmpRoot, querySchemes: async () => nl,
    imageWait: 20, navigationWait: 30, cspWait: 40, settle: 1, ...opts });
  return { run, wc, app, tools, file, calls, gestures, navigations, probes, windows, BrowserWindow, tmpRoot };
}
const statuses = (report) => Object.fromEntries(report.checks.map((c) => [c.name, c.status]));

test('runSelftest: alle Prüfungen ok (macOS) – Ergebnisdatei, Exit-Code 0, Werkzeuge beendet', async (t) => {
  const h = harness(t);
  assert.equal(h.calls.length, 0, 'erst nach did-finish-load');
  h.wc.emit('did-finish-load');
  const { code, report } = await h.run;
  assert.equal(code, 0);
  assert.deepEqual(h.app.exits, [0]);
  assert.equal(h.tools.disposed, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(h.file, 'utf8')), report);
  assert.equal(report.ok, true);
  assert.equal(report.app, '9.9.9');
  assert.equal(report.platform, 'darwin');
  assert.deepEqual(report.checks.map((c) => c.name), st.CHECKS);
  assert.deepEqual(Object.values(statuses(report)), Array(st.CHECKS.length).fill('ok'), JSON.stringify(report.checks));
  for (const c of report.checks) assert.ok(typeof c.detail === 'string' && c.detail, c.name);
  assert.match(report.checks.find((c) => c.name === 'ner').detail, /^1 Treffer – macOS Version 27\.2/);
  // Texterkennung mit den drei Zeilen, Namenserkennung mit dem Testsatz, HEIC mit einem umbenannten JPEG, pdf.js mit dem PDF
  assert.deepEqual(h.calls.map((c) => (c[0] === 'pageTool' ? c[1] : c[0])), ['pageBridge', 'ocr', 'ner', 'heic', 'pagePdf',
    'pagePermissions', 'pagePopup', 'pageImages', 'pageDocument', 'pageNavigate', 'pageDocument', 'pageInlineScript']);
  assert.deepEqual(h.calls[1][2], st.OCR_LINES);
  assert.equal(h.calls[2][2], st.NER_TEXT);
  assert.deepEqual(h.calls[3][2].slice(0, 3), [0xff, 0xd8, 0xff]);
  assert.equal(h.calls[4][1], st.onePagePdf());
  // Netzwerk: verstecktes Fenster ohne Preload, danach zerstört
  assert.equal(h.probes.length, 1);
  assert.equal(h.probes[0].url, st.BLOCKED_URL);
  assert.equal(h.probes[0].options.show, false);
  assert.equal(h.probes[0].options.webPreferences.preload, undefined);
  assert.equal(h.probes[0].destroyed, true);
  // Berechtigungen: geolocation und notifications; window.open mit Nutzergeste (sonst könnte der Popup-Blocker der
  // Grund für null sein), nur dort
  assert.deepEqual(h.calls[5][1], st.PERMISSIONS);
  assert.deepEqual(h.gestures, ['pagePopup']);
  // Bild: das Testbild aus dem Temp-Ordner als file:-URL, dieselben Bytes als data:-URL
  const [images, wait] = h.calls[7].slice(1);
  assert.equal(wait, 20);
  assert.match(images[0], /^file:\/\/\/.*\/selbsttest-probe-\d+-[0-9a-f]{12}\.png$/);
  assert.equal(images[0], pathToFileURL(path.join(h.tmpRoot, decodeURIComponent(images[0].split('/').pop()))).href);
  assert.equal(images[1], `data:image/png;base64,${st.PROBE_PNG.toString('base64')}`);
  // Navigation: auf ein eigenes Testbild (fremde file:-URL), will-navigate vom Handler verhindert
  const target = h.calls[9][1];
  assert.match(target, /^file:\/\/\/.*\/selbsttest-probe-\d+-[0-9a-f]{12}\.png$/);
  assert.notEqual(target, images[0], 'je Prüfung ein eigenes Testbild');
  assert.deepEqual(h.navigations.map((e) => [e.url, e.defaultPrevented]), [[target, true]]);
  assert.match(report.checks.find((c) => c.name === 'navigation').detail, /will-navigate verhindert, App-Seite unverändert$/);
  // Inline-Skript: die erwarteten Direktiven und die Wartezeit an die Seite
  assert.deepEqual(h.calls[11].slice(1), [['script-src-elem', 'script-src-attr'], 40]);
  assert.match(report.checks.find((c) => c.name === 'inlinescript').detail, /^Inline-<script> und onerror-Attribut nicht ausgeführt/);
  // Testbilder gelöscht, Listener entfernt, keine Fenster dazugekommen
  assert.deepEqual(fs.readdirSync(h.tmpRoot), []);
  assert.equal(h.wc.listenerCount('will-navigate'), 1, 'nur noch der Handler aus main.js');
  assert.equal(h.wc.listenerCount('did-create-window'), 0);
  assert.equal(h.windows.size, 1);
});

test('runSelftest: Windows – Namenserkennung und HEIC skip, Texterkennung ohne Sprachpaket skip', async (t) => {
  const h = harness(t, { platform: 'win32', page: { ocr: { error: 'Keine Windows-Texterkennung installiert (Einstellungen > …)' } } });
  h.wc.emit('did-finish-load');
  const { code, report } = await h.run;
  assert.equal(code, 0);
  assert.deepEqual(statuses(report), { bridge: 'ok', sandbox: 'ok', ocr: 'skip', ner: 'skip', heic: 'skip', pdfjs: 'ok', network: 'ok',
    permissions: 'ok', popup: 'ok', localfile: 'ok', navigation: 'ok', inlinescript: 'ok', temp: 'ok' });
  assert.equal(report.checks.find((c) => c.name === 'ner').detail, 'nur unter macOS');
  assert.deepEqual(h.calls.map((c) => (c[0] === 'pageTool' ? c[1] : c[0])), ['pageBridge', 'ocr', 'pagePdf', 'pagePermissions', 'pagePopup',
    'pageImages', 'pageDocument', 'pageNavigate', 'pageDocument', 'pageInlineScript']);
});

test('runSelftest: Namenserkennung ohne Treffer – skip nur ohne deutsches NameType, Diagnose im Ergebnis', async (t) => {
  let h = harness(t, { page: { ner: { ents: [] } }, nl: { os: OS, de: BASIC, en: ALL } });
  h.wc.emit('did-finish-load');
  let { code, report } = await h.run;
  assert.equal(code, 0);
  const ner = report.checks.find((c) => c.name === 'ner');
  assert.equal(ner.status, 'skip');
  assert.match(ner.detail, /NameType nicht verfügbar\) – macOS Version 27\.2 .*de: Language, Script, TokenType; en: .*NameType/);
  h = harness(t, { page: { ner: { ents: [] } } });
  h.wc.emit('did-finish-load');
  ({ code, report } = await h.run);
  assert.equal(code, 1);
  assert.equal(statuses(report).ner, 'fail');
  h = harness(t, { page: { ner: { error: 'Nicht erlaubt' } }, nl: { os: OS, de: BASIC, en: ALL } });
  h.wc.emit('did-finish-load');
  ({ code, report } = await h.run);
  assert.equal(code, 1);
  assert.match(report.checks.find((c) => c.name === 'ner').detail, /^Nicht erlaubt – macOS /);
});

test('runSelftest: ein fail ergibt Exit-Code 1, die übrigen Prüfungen laufen weiter', async (t) => {
  const cases = [
    [{ sandboxed: false }, 'sandbox'],
    // sandbox: false im Fenster (getLastWebPreferences), auch wenn app.enableSandbox() den Renderer trotzdem sandboxed
    [{ webPreferences: { sandbox: false } }, 'sandbox'],
    [{ webPreferences: { contextIsolation: true } }, 'sandbox'],
    [{ webPreferences: null }, 'sandbox'],
    [{ enableSandbox: false }, 'sandbox'],
    [{ page: { native: null } }, 'bridge'],
    [{ page: { ocr: { error: 'osascript: /x/helpers/ocr-mac.js: No such file or directory' } } }, 'ocr'],
    [{ page: { heic: { accepted: true, size: 10 } } }, 'heic'],
    [{ page: { pagePdf: { pages: 1, text: 'Petra Mueller', dark: 500, webWorker: false } } }, 'pdfjs'],
    [{ loadError: NOT_RESOLVED }, 'network'],
    [{ loadError: null }, 'network'],
    [{ leftovers: ['schwaerzen-x1'] }, 'temp'],
    [{ page: { ocr: () => Promise.reject(new Error('Script failed to execute')) } }, 'ocr'],
    // ohne setPermissionCheckHandler meldet Electron granted
    [{ page: { pagePermissions: { geolocation: 'granted', notifications: 'granted' } } }, 'permissions'],
    [{ page: { pagePermissions: { geolocation: 'denied', notifications: 'granted' } } }, 'permissions'],
    [{ page: { pagePopup: ['window', 'null'] } }, 'popup'],
    [{ page: { pageImages: ['load', 'load'] } }, 'localfile'],
    [{ page: { pageImages: ['error', 'error'] } }, 'localfile'],
    // kein will-navigate-Handler in main.js: der Selbsttest verhindert selbst, meldet aber fail
    [{ guard: false }, 'navigation'],
    [{ navigates: false }, 'navigation'],
    // CSP mit 'unsafe-inline': beide laufen, keine Meldung
    [{ page: { pageInlineScript: { ...INLINE_OK, script: 'ran', attr: 'ran', violations: [] } } }, 'inlinescript'],
    [{ page: { pageInlineScript: { ...INLINE_OK, violations: [V_ELEM] } } }, 'inlinescript'],
    [{ page: { pageInlineScript: { ...INLINE_OK, scripts: [...PAGE_SCRIPTS, null] } } }, 'inlinescript'],
  ];
  for (const [opts, failing] of cases) {
    const h = harness(t, opts);
    h.wc.emit('did-finish-load');
    const { code, report } = await h.run;
    assert.equal(code, 1, failing);
    assert.deepEqual(h.app.exits, [1]);
    assert.equal(report.ok, false);
    const s = statuses(report);
    assert.equal(s[failing], 'fail', `${failing}: ${JSON.stringify(report.checks)}`);
    assert.deepEqual(Object.keys(s).filter((k) => s[k] !== 'ok'), [failing], JSON.stringify(report.checks));
    assert.deepEqual(JSON.parse(fs.readFileSync(h.file, 'utf8')), report);
  }
});

test('runSelftest: window.open öffnet trotzdem ein Fenster – fail, das Fenster wird wieder zerstört', async (t) => {
  const h = harness(t, { page: { pagePopup: () => {
    const w = new h.BrowserWindow({});
    h.wc.emit('did-create-window', w, { url: APP_URL });
    return ['window', 'null'];
  } } });
  h.wc.emit('did-finish-load');
  const { code, report } = await h.run;
  assert.equal(code, 1);
  assert.deepEqual(report.checks.find((c) => c.name === 'popup'),
    { name: 'popup', status: 'fail', detail: 'window.open lieferte ["window","null"], erwartet null; 1× did-create-window; 1 zusätzliche Fenster' });
  assert.equal(h.probes.at(-1).destroyed, true);
  assert.equal(h.windows.size, 1, 'nur noch das App-Fenster');
  assert.equal(statuses(report).navigation, 'ok', 'die übrigen Prüfungen laufen');
});

test('runSelftest: Navigation – ohne Handler verhindert der Selbsttest selbst (fail), ersetzte Seite und ausbleibendes will-navigate fail', async (t) => {
  let h = harness(t, { guard: false });
  h.wc.emit('did-finish-load');
  let { code, report } = await h.run;
  assert.equal(code, 1);
  const target = h.calls.find((c) => c[0] === 'pageNavigate')[1];
  assert.deepEqual(report.checks.find((c) => c.name === 'navigation'), { name: 'navigation', status: 'fail', detail: `will-navigate nicht verhindert (${target})` });
  assert.deepEqual(h.navigations.map((e) => e.defaultPrevented), [true], 'vom Selbsttest verhindert, die App-Seite bleibt');
  assert.equal(h.wc.listenerCount('will-navigate'), 0);

  let n = 0;
  h = harness(t, { page: { pageDocument: () => ({ ...DOC, timeOrigin: DOC.timeOrigin + n++ }) } });
  h.wc.emit('did-finish-load');
  ({ code, report } = await h.run);
  assert.equal(code, 1);
  assert.match(report.checks.find((c) => c.name === 'navigation').detail, /^App-Seite ersetzt \(vorher \{"url":"file:\/\/\/Applications\/.*"timeOrigin":1700000000000\.25\}, nachher .*1700000000001\.25\}\)$/);

  h = harness(t, { navigates: false });
  h.wc.emit('did-finish-load');
  ({ code, report } = await h.run);
  assert.equal(code, 1);
  assert.deepEqual(report.checks.find((c) => c.name === 'navigation'), { name: 'navigation', status: 'fail', detail: 'will-navigate kam nicht' });
  assert.deepEqual(fs.readdirSync(h.tmpRoot), [], 'Testbild auch bei fail gelöscht');
});

test('runSelftest: Temp-Prüfung – Dateien mit dem Präfix (andere Build-Schritte) sind ok, Verzeichnisse fail', async (t) => {
  let h = harness(t, { platform: 'win32', files: ['schwaerzen-test.png'], leftovers: ['anderes'] });
  h.wc.emit('did-finish-load');
  let { code, report } = await h.run;
  assert.equal(code, 0);
  assert.deepEqual(report.checks.find((c) => c.name === 'temp'), { name: 'temp', status: 'ok', detail: `kein schwaerzen-*-Verzeichnis in ${h.tmpRoot}` });
  h = harness(t, { platform: 'win32', files: ['schwaerzen-test.png'], leftovers: ['schwaerzen-Ab12', 'schwaerzen-app'] });
  h.wc.emit('did-finish-load');
  ({ code, report } = await h.run);
  assert.equal(code, 1);
  assert.deepEqual(report.checks.find((c) => c.name === 'temp'),
    { name: 'temp', status: 'fail', detail: `übrig in ${h.tmpRoot}: schwaerzen-Ab12, schwaerzen-app` });
});

test('runSelftest: Zeitüberschreitung einer Prüfung ist fail, die nächste läuft', async (t) => {
  const h = harness(t, { page: { ocr: () => new Promise(() => {}) }, checkTimeout: 50 });
  h.wc.emit('did-finish-load');
  const { code, report } = await h.run;
  assert.equal(code, 1);
  assert.deepEqual(report.checks.find((c) => c.name === 'ocr'), { name: 'ocr', status: 'fail', detail: 'Zeitüberschreitung nach 0 s' });
  assert.equal(statuses(report).network, 'ok');
});

test('runSelftest: ohne did-finish-load, bei did-fail-load oder Renderer-Absturz abgebrochen, Ergebnis trotzdem geschrieben', async (t) => {
  let h = harness(t, { timeout: 50 });
  let { code, report } = await h.run;
  assert.equal(code, 1);
  assert.deepEqual(h.app.exits, [1]);
  assert.equal(h.tools.disposed, 1);
  assert.deepEqual(report.checks.map((c) => c.status), Array(st.CHECKS.length + 1).fill('fail'));
  assert.deepEqual(report.checks.at(-1), { name: 'selftest', status: 'fail', detail: 'Zeitüberschreitung nach 0 s' });
  assert.equal(report.checks[0].detail, 'nicht ausgeführt – Zeitüberschreitung nach 0 s');
  assert.deepEqual(JSON.parse(fs.readFileSync(h.file, 'utf8')), report);

  h = harness(t);
  h.wc.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'file:///x/sub.html', false); // Unterframe: kein Abbruch
  h.wc.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///x/app/index.html', true);
  ({ code, report } = await h.run);
  assert.equal(code, 1);
  assert.equal(report.checks.at(-1).detail, 'App-Seite nicht geladen: file:///x/app/index.html: ERR_FILE_NOT_FOUND (-6)');

  h = harness(t, { page: { ocr: () => new Promise(() => {}) } });
  h.wc.emit('did-finish-load');
  await new Promise((r) => setImmediate(r));
  h.wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: -1073741819 });
  ({ code, report } = await h.run);
  assert.equal(code, 1);
  assert.deepEqual(h.app.exits, [1], 'nur einmal beendet');
  assert.equal(report.checks.at(-1).detail, 'Renderer beendet (crashed, Exit-Code -1073741819)');
  assert.equal(statuses(report).bridge, 'ok');
});

test('runSelftest: Ergebnisdatei nicht schreibbar – Exit-Code 1', async (t) => {
  const h = harness(t);
  fs.mkdirSync(h.file); // ein Verzeichnis statt einer Datei
  const error = console.error;
  const logged = [];
  console.error = (m) => logged.push(m);
  t.after(() => { console.error = error; });
  h.wc.emit('did-finish-load');
  const { code, report } = await h.run;
  assert.equal(report.ok, true);
  assert.equal(code, 1);
  assert.deepEqual(h.app.exits, [1]);
  assert.match(logged[0], /Ergebnisdatei .* nicht schreibbar/);
});

test('main.js startet den Selbsttest nur mit --selftest; selftest.js im Paket, ohne electron', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.match(main, /const SELFTEST = resultFile\(process\.argv\);/);
  assert.match(main, /if \(SELFTEST\) runSelftest\(\{ app, BrowserWindow, win, tools, file: SELFTEST \}\);/);
  const src = fs.readFileSync(path.join(ROOT, 'selftest.js'), 'utf8');
  assert.doesNotMatch(src, /require\(\s*['"]electron['"]\s*\)/);
  assert.ok(require(path.join(ROOT, 'package.json')).build.files.includes('selftest.js'));
});
