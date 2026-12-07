// Tests für den Renderer ohne Datei- und Prozesszugriff: `npm test` (node --test). preload.js und app/shim.js laufen in
// einem vm-Kontext mit Attrappen für electron bzw. window.__native; app/index.html und main.js werden auf die
// Umstellung geprüft (keine generische Brücke, Systemwerkzeuge über DK.tools, sandbox: true und app.enableSandbox()).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BRIDGE_KEYS = ['platform', 'ocr', 'ner', 'heicToJpeg', 'save', 'menu', 'onMenu'];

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
  const N = { platform: () => 'darwin', save: async () => ({ ok: true }), menu: async () => {}, onMenu: () => {} };
  for (const k of ['ocr', 'ner', 'heicToJpeg']) N[k] = async (input) => { calls.push([k, input]); return answers[k]; };
  const window = { __native: N };
  vm.runInNewContext(read('app/shim.js'), { window, Blob, TextEncoder, Uint8Array }, { filename: 'shim.js' });
  return { claude: window.claude, calls };
}

test('preload.js: nur electron, kein Node-Modul, kein Buffer', () => {
  const src = read('preload.js');
  // Akzeptanzkriterium: grep -nE "require\('(fs|child_process|os|path)'\)|Buffer" preload.js ist leer
  assert.doesNotMatch(src, /require\('(fs|child_process|os|path)'\)|Buffer/);
  assert.deepEqual([...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]), ['electron']);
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

test('app/shim.js: kein fs, kein childProcess, kein os.tmpdir', async () => {
  const dk = await loadShim().claude.use('desktop');
  assert.equal(dk.fs, undefined);
  assert.equal(dk.childProcess, undefined);
  assert.deepEqual(Object.keys(dk.os), ['platform']);
  assert.equal(await dk.os.platform(), 'darwin');
});

test('app/index.html und app/shim.js: keine generische Brücke mehr, Systemwerkzeuge über DK.tools', () => {
  const html = read('app/index.html');
  const shim = read('app/shim.js');
  // Akzeptanzkriterium: grep -nE 'DK\.(fs|childProcess)|DK\.os\.tmpdir|spawnP|macRun|HELPER' app/index.html app/shim.js ist leer
  for (const src of [html, shim]) assert.doesNotMatch(src, /DK\.(fs|childProcess)|DK\.os\.tmpdir|spawnP|macRun|HELPER/);
  assert.doesNotMatch(html, /MAC\.(dir|helper)|\bb64\b/);
  for (const call of ['DK.tools.ocr(await pngBytes(c))', 'DK.tools.ocr(png)', 'DK.tools.ner(p.chars)', 'DK.tools.heicToJpeg(']) assert.ok(html.includes(call), call);
  assert.match(html, /const pngBytes=c=>new Promise\(.*toBlob\(.*'image\/png'\)\)/);
  assert.match(html, /async function initMac\(\)\{\n {2}if\(MAC\)return;\n {2}if\(!DK\|\|!DK\.tools\)throw new Error\('Systemwerkzeuge nicht verfügbar'\);\n {2}MAC=\{\};\n\}/);
});

test('main.js: Renderer in der Sandbox (sandbox: true, app.enableSandbox() vor whenReady)', () => {
  const src = read('main.js');
  assert.match(src, /\bsandbox: true\b/);
  assert.doesNotMatch(src, /sandbox: false/);
  assert.match(src, /contextIsolation: true/);
  assert.match(src, /nodeIntegration: false/);
  const enable = src.indexOf('app.enableSandbox();');
  assert.ok(enable > 0, 'app.enableSandbox() fehlt');
  assert.ok(enable < src.indexOf('app.whenReady()'), 'app.enableSandbox() muss vor app.whenReady() stehen');
});
