// Tests für den Renderer ohne Datei- und Prozesszugriff: `npm test` (node --test). preload.js und app/shim.js laufen in
// einem vm-Kontext mit Attrappen für electron bzw. window.__native; app/app.js und main.js werden auf die
// Umstellung geprüft (keine generische Brücke, Systemwerkzeuge über DK.tools, sandbox: true und app.enableSandbox()),
// app/index.html auf die CSP (Skripte nur aus Dateien, kein Inline-Skript). Ob Sandbox und CSP im echten Electron
// greifen, prüft der Selbsttest der gepackten App (selftest.js, Prüfungen sandbox und inlinescript).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
// Der Windows-Runner checkt Textdateien mit CRLF aus (core.autocrlf, kein .gitattributes im Repo). Quelltexte daher
// immer über reader() lesen, das die Zeilenenden auf LF bringt; der letzte Test prüft das mit einer CRLF-Fassung.
const fromDisk = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const reader = (raw) => (f) => raw(f).replace(/\r\n/g, '\n');
const read = reader(fromDisk);
const BRIDGE_KEYS = ['platform', 'ocr', 'ner', 'heicToJpeg', 'save', 'menu', 'onMenu'];
// Objekte aus dem vm-Kontext haben dessen Prototypen: für deepEqual über JSON vergleichen
const plainOf = (v) => JSON.parse(JSON.stringify(v));

// preload.js wie in der Sandbox: require kennt nur 'electron', es gibt kein Buffer; zeichnet invoke/on auf.
function loadPreload() {
  const calls = [];
  const listeners = {};
  let exposed = null;
  const electron = {
    contextBridge: { exposeInMainWorld: (name, api) => { assert.equal(name, '__native'); exposed = api; } },
    ipcRenderer: {
      invoke: async (channel, ...args) => { calls.push([channel, ...args]); return { ok: true, result: channel }; },
      on: (channel, f) => { listeners[channel] = f; },
    },
  };
  const required = [];
  const sandbox = {
    require: (m) => { required.push(m); if (m !== 'electron') throw new Error(`module not found: ${m}`); return electron; },
    process: { platform: 'darwin' },
  };
  vm.runInNewContext(read('preload.js'), sandbox, { filename: 'preload.js' });
  return { exposed, calls, listeners, required };
}

// app/shim.js mit einer Attrappe für window.__native (Antworten wie main.js: { ok: true, result } bzw. { error })
function loadShim(answers = {}) {
  const calls = [];
  const N = { platform: () => 'darwin', menu: async () => {}, onMenu: () => {} };
  N.save = async (name, bytes) => { calls.push(['save', name, bytes]); return 'save' in answers ? answers.save : { ok: true, path: `/Downloads/${name}` }; };
  for (const k of ['ocr', 'ner', 'heicToJpeg']) N[k] = async (input) => { calls.push([k, input]); return answers[k]; };
  const window = { __native: N };
  vm.runInNewContext(read('app/shim.js'), { window, Blob, TextEncoder, Uint8Array }, { filename: 'shim.js' });
  return { claude: window.claude, calls };
}

// Prüfungen am Quelltext; read liefert den Text einer Datei (relativ zum Repo) mit LF.
function checkPreloadSource(read) {
  const src = read('preload.js');
  // Akzeptanzkriterium: grep -nE "require\('(fs|child_process|os|path)'\)|Buffer" preload.js ist leer
  assert.doesNotMatch(src, /require\('(fs|child_process|os|path)'\)|Buffer/);
  assert.deepEqual([...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]), ['electron']);
}

function checkIndexAndShim(read) {
  const html = read('app/index.html');
  const app = read('app/app.js');
  const shim = read('app/shim.js');
  // Akzeptanzkriterium: grep -nE 'DK\.(fs|childProcess)|DK\.os\.tmpdir|spawnP|macRun|HELPER' app/index.html app/app.js app/shim.js ist leer
  for (const src of [html, app, shim]) assert.doesNotMatch(src, /DK\.(fs|childProcess)|DK\.os\.tmpdir|spawnP|macRun|HELPER/);
  for (const src of [html, app]) assert.doesNotMatch(src, /MAC\.(dir|helper)|\bb64\b/);
  for (const call of ['DK.tools.ocr(await pngBytes(c))', 'DK.tools.ocr(png)', 'DK.tools.ner(p.chars)', 'DK.tools.heicToJpeg(']) assert.ok(app.includes(call), call);
  assert.match(app, /const pngBytes=c=>new Promise\(.*toBlob\(.*'image\/png'\)\)/);
  assert.match(app, /async function initMac\(\)\{\n {2}if\(MAC\)return;\n {2}if\(!DK\|\|!DK\.tools\)throw new Error\('Systemwerkzeuge nicht verfügbar'\);\n {2}MAC=\{\};\n\}/);
}

// CSP aus app/index.html (Direktive → Quellen): Skripte nur aus Dateien unter app/ ('self'), kein 'unsafe-inline' außer
// für Styles, kein Hash/Nonce; object-src, base-uri, form-action und frame-src 'none'.
const CSP = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'worker-src': ["'self'", 'blob:'],
  'connect-src': ["'self'", 'data:', 'blob:'],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
  'frame-src': ["'none'"],
};
// die Skripte der Seite in dieser Reihenfolge: app.js nach shim.js (nutzt window.claude) und den vendor-Bibliotheken
const PAGE_SCRIPTS = ['vendor/pdf.min.js', 'vendor/jspdf.umd.min.js', 'shim.js', 'app.js'];
// Inline-Event-Handler in einem HTML-Tag (auch in einer Vorlage in app.js): <tag attr="…" … on…=
const INLINE_HANDLER = /<[a-z][a-z0-9-]*(?:\s+[^\s<>=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s<>"'=]+))?)*\s+on[a-z]+\s*=/i;

function checkCsp(read) {
  const html = read('app/index.html');
  const metas = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/gi)];
  assert.equal(metas.length, 1, 'genau eine CSP');
  const [tag, content] = metas[0];
  const directives = content.split(';').map((d) => d.trim().split(/\s+/));
  const policy = Object.fromEntries(directives.map(([name, ...sources]) => [name, sources]));
  assert.equal(Object.keys(policy).length, directives.length, 'jede Direktive nur einmal');
  assert.deepEqual(policy, CSP);
  // Akzeptanzkriterium: grep -n "unsafe-inline" app/index.html trifft nur style-src
  assert.deepEqual(html.split('\n').filter((l) => l.includes('unsafe-inline')), [tag]);
  assert.deepEqual(Object.keys(policy).filter((d) => policy[d].includes("'unsafe-inline'")), ['style-src']);
  // Akzeptanzkriterium: kein <script> ohne src; die CSP steht vor dem ersten Skript
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  assert.equal(scripts.length, html.match(/<script\b/gi).length, 'jedes <script> mit </script>');
  assert.deepEqual(scripts.map((s) => [s[1], s[2]]), PAGE_SCRIPTS.map((src) => [` src="${src}"`, '']));
  assert.ok(html.indexOf(tag) < html.indexOf('<script'), 'CSP vor dem ersten Skript');
  // Was die CSP blockiert, nutzt die App nicht: Inline-Event-Handler, javascript:-URLs, on…-Attribute per setAttribute
  for (const f of ['app/index.html', 'app/app.js', 'app/shim.js']) {
    const src = read(f);
    assert.doesNotMatch(src, INLINE_HANDLER, f);
    assert.doesNotMatch(src, /javascript:/i, f);
    assert.doesNotMatch(src, /setAttribute\(\s*['"`]on/i, f);
  }
}

function checkMain(read) {
  const src = read('main.js');
  assert.match(src, /\bsandbox: true\b/);
  assert.doesNotMatch(src, /sandbox: false/);
  assert.match(src, /contextIsolation: true/);
  assert.match(src, /nodeIntegration: false/);
  const enable = src.indexOf('app.enableSandbox();');
  assert.ok(enable > 0, 'app.enableSandbox() fehlt');
  assert.ok(enable < src.indexOf('app.whenReady()'), 'app.enableSandbox() muss vor app.whenReady() stehen');
}

test('preload.js: nur electron, kein Node-Modul, kein Buffer', () => {
  checkPreloadSource(read);
  assert.deepEqual(loadPreload().required, ['electron']);
});

test('preload.js: window.__native hat genau platform, ocr, ner, heicToJpeg, save, menu, onMenu', async () => {
  const { exposed, calls, listeners } = loadPreload();
  assert.deepEqual(Object.keys(exposed), BRIDGE_KEYS);
  assert.equal(exposed.platform(), 'darwin');
  const png = new Uint8Array([0x89, 0x50]);
  const heic = new Uint8Array([0, 0, 0, 16]);
  assert.deepEqual(await exposed.ocr(png), { ok: true, result: 'tools:ocr' });
  assert.deepEqual(await exposed.ner('Petra'), { ok: true, result: 'tools:ner' });
  assert.deepEqual(await exposed.heicToJpeg(heic), { ok: true, result: 'tools:heic' });
  await exposed.save('a.pdf', png);
  await exposed.menu(null);
  assert.deepEqual(calls, [['tools:ocr', png], ['tools:ner', 'Petra'], ['tools:heic', heic], ['save', 'a.pdf', png], ['menu', null]]);
  const ids = [];
  exposed.onMenu((id) => ids.push(id));
  listeners['menu-click']({}, 'm1');
  assert.deepEqual(ids, ['m1']);
});

test('app/shim.js: desktop.tools liefert result, { error } wird zur Exception mit der Meldung', async () => {
  const lines = { lines: [{ t: 'Petra', w: [], b: [0, 0, 1, 1] }] };
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff]);
  const { claude, calls } = loadShim({ ocr: { ok: true, result: lines }, ner: { error: 'Namenserkennung gibt es nur auf dem Mac' }, heicToJpeg: { ok: true, result: jpeg } });
  const dk = await claude.use('desktop');
  assert.deepEqual(Object.keys(dk.tools), ['ocr', 'ner', 'heicToJpeg']);
  const png = new Uint8Array([0x89]);
  assert.equal(await dk.tools.ocr(png), lines);
  // Error aus dem vm-Kontext: anderes Error als hier, daher name statt instanceof
  await assert.rejects(dk.tools.ner('Petra'), (e) => e.name === 'Error' && e.message === 'Namenserkennung gibt es nur auf dem Mac');
  assert.equal(await dk.tools.heicToJpeg(jpeg), jpeg);
  assert.deepEqual(calls, [['ocr', png], ['ner', 'Petra'], ['heicToJpeg', jpeg]]);
  // keine oder unvollständige Antwort: ebenfalls Exception
  for (const answer of [undefined, null, {}, { result: lines }, { ok: false }]) {
    const s = loadShim({ ocr: answer });
    await assert.rejects((await s.claude.use('desktop')).tools.ocr(png), /Keine Antwort vom Systemwerkzeug/);
  }
});

test('app/shim.js: downloads.save – Bytes an den Main-Prozess, Abbruch als declined, { error } als Exception', async () => {
  const { claude, calls } = loadShim();
  const dl = await claude.use('downloads');
  assert.deepEqual(plainOf(await dl.save({ filename: 'Akte.pdf', data: 'abc' })), { status: 'saved' });
  assert.equal(calls[0][1], 'Akte.pdf');
  assert.equal(calls[0][2].constructor.name, 'Uint8Array');
  assert.deepEqual([...calls[0][2]], [97, 98, 99]);
  await assert.rejects(loadShim({ save: { canceled: true } }).claude.use('downloads').then((d) => d.save({ filename: 'a.pdf', data: 'x' })),
    (e) => e.code === 'declined');
  for (const [answer, msg] of [[{ error: 'Datei zu groß zum Speichern (höchstens 512 MB)' }, 'Datei zu groß zum Speichern (höchstens 512 MB)'],
    [{ error: 'Nicht erlaubt' }, 'Nicht erlaubt'], [undefined, 'Keine Antwort beim Speichern'], [null, 'Keine Antwort beim Speichern'],
    [{}, 'Keine Antwort beim Speichern'], [{ ok: false }, 'Keine Antwort beim Speichern']]) {
    const d = await loadShim({ save: answer }).claude.use('downloads');
    await assert.rejects(d.save({ filename: 'a.pdf', data: 'x' }), (e) => e.name === 'Error' && e.message === msg, JSON.stringify(answer));
  }
});

test('app/shim.js: kein fs, kein childProcess, kein os.tmpdir', async () => {
  const dk = await loadShim().claude.use('desktop');
  assert.equal(dk.fs, undefined);
  assert.equal(dk.childProcess, undefined);
  assert.deepEqual(Object.keys(dk.os), ['platform']);
  assert.equal(await dk.os.platform(), 'darwin');
});

test('app/index.html, app/app.js und app/shim.js: keine generische Brücke mehr, Systemwerkzeuge über DK.tools', () => {
  checkIndexAndShim(read);
});

test('app/index.html: CSP ohne unsafe-inline für Skripte, nur Skripte mit src (app.js nach shim.js), keine Inline-Handler', () => {
  checkCsp(read);
  // app.js liegt unter app/: im Paket (build.files app/**) und vom Netzwerkfilter erlaubt (test/main-guards.test.js)
  assert.ok(require(path.join(ROOT, 'package.json')).build.files.includes('app/**'));
  // der Regex für Inline-Event-Handler trifft Tags, aber keinen Vergleich mit < im Code
  for (const tag of ['<img src=x onerror=alert(1)>', '<button class="b" type=button onclick="go()">', "<a href='#' onmouseover = 'x'>",
    '<div ${attrs} onload=x>', '<svg\nonload=alert(1)>']) assert.match(tag, INLINE_HANDLER, tag);
  for (const code of ['if(i<n) online=1', 'a<b&&x.onload=f', 'const t=`<b>${n}</b>`;img.onerror=e=>{}', '<span class="on">on=']) {
    assert.doesNotMatch(code, INLINE_HANDLER, code);
  }
});

test('main.js: Renderer in der Sandbox (sandbox: true, app.enableSandbox() vor whenReady)', () => {
  checkMain(read);
});

test('Quelltextprüfungen bestehen auch mit CRLF (Checkout auf dem Windows-Runner)', () => {
  const asCrlf = (f) => fromDisk(f).replace(/\r?\n/g, '\r\n');
  assert.ok(asCrlf('app/app.js').includes('async function initMac(){\r\n'));
  // ohne Normalisierung scheitert die Prüfung über mehrere Zeilen: so fällt ein Regex auf rohem CRLF-Text lokal auf
  assert.throws(() => checkIndexAndShim(asCrlf), /initMac/);
  const readCrlf = reader(asCrlf);
  checkPreloadSource(readCrlf);
  checkIndexAndShim(readCrlf);
  checkCsp(readCrlf);
  checkMain(readCrlf);
});
