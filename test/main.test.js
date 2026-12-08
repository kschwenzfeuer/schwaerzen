// Tests für main.js ohne Electron: `npm test` (node --test). main.js läuft in einem vm-Kontext mit Attrappen für
// electron, native-tools.js und selftest.js. Geprüft: Netzwerksperre (onBeforeRequest mit ausdrücklichem <all_urls>,
// erlaubt nur lokale Schemes) und Berechtigungen (Anfragen und Prüfungen der Standard-Session werden abgelehnt, die
// Handler stehen, bevor das erste Fenster entsteht). Die Netzwerksperre im echten Electron prüft der Selbsttest der
// gepackten App (selftest.js, Prüfung network).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
// Auswahl aus den Berechtigungen, die Electron 45 an setPermissionRequestHandler/-CheckHandler meldet, dazu unknown
const PERMISSIONS = ['media', 'display-capture', 'notifications', 'geolocation', 'clipboard-read', 'clipboard-sanitized-write',
  'deprecated-sync-clipboard-read', 'fullscreen', 'fileSystem', 'openExternal', 'local-fonts', 'hid', 'serial', 'usb',
  'local-network-access', 'storage-access', 'unknown'];

// Lädt main.js wie beim Start; `ready()` löst app.whenReady() auf. `log` hält die Reihenfolge der Aufrufe fest.
function loadMain() {
  const log = [];
  const appEvents = {};
  let resolveReady;
  const defaultSession = {
    setPermissionRequestHandler(h) { log.push('setPermissionRequestHandler'); this.request = h; },
    setPermissionCheckHandler(h) { log.push('setPermissionCheckHandler'); this.check = h; },
  };
  class BrowserWindow {
    constructor(options) {
      log.push('BrowserWindow');
      this.options = options;
      this.webContents = { setWindowOpenHandler() {}, on() {} };
    }
    loadFile(file) { log.push(`loadFile ${path.relative(ROOT, file)}`); }
    isDestroyed() { return false; }
    static getAllWindows() { return []; }
  }
  const electron = {
    app: {
      isPackaged: false,
      enableSandbox: () => log.push('enableSandbox'),
      whenReady: () => new Promise((r) => { resolveReady = r; }),
      on: (name, f) => { appEvents[name] = f; },
    },
    BrowserWindow,
    ipcMain: { handle: () => {} },
    dialog: {},
    Menu: {},
    shell: { openExternal: () => assert.fail('shell.openExternal beim Laden') },
    nativeTheme: { shouldUseDarkColors: false },
    session: { defaultSession },
  };
  const modules = {
    electron,
    path,
    fs: {},
    './native-tools': { createTools: () => ({ sweep: () => log.push('sweep'), dispose: () => {} }), isAppFrame: () => false },
    './selftest': { resultFile: () => null, runSelftest: () => log.push('runSelftest') },
  };
  const require = (m) => {
    if (!(m in modules)) throw new Error(`main.js lädt unerwartet ${m}`);
    return modules[m];
  };
  const src = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  vm.runInNewContext(src, { require, process: { platform: 'darwin', argv: ['electron', '.'] }, __dirname: ROOT }, { filename: 'main.js' });
  const ready = async () => {
    resolveReady();
    await new Promise((r) => setImmediate(r));
  };
  return { log, appEvents, defaultSession, ready };
}

// Registriert die Netzwerksperre für ein neues webContents und liefert Filter und Listener.
function blocker(appEvents) {
  const calls = [];
  const wc = { session: { webRequest: { onBeforeRequest: (...args) => calls.push(args) } } };
  appEvents['web-contents-created']({}, wc);
  assert.equal(calls.length, 1, 'genau ein onBeforeRequest je webContents');
  const [filter, listener] = calls[0];
  return { filter, listener, args: calls[0].length };
}
const decide = (listener, url) => {
  const answers = [];
  listener({ id: 1, url, method: 'GET', resourceType: 'mainFrame' }, (r) => answers.push(r));
  assert.equal(answers.length, 1, `${url}: Callback genau einmal`);
  // Objekt aus dem vm-Kontext: Vergleich als JSON
  return JSON.stringify(answers[0]);
};

test('main.js: Netzwerksperre mit ausdrücklichem <all_urls>, nur file, data, blob, devtools, chrome-extension erlaubt', () => {
  const { appEvents } = loadMain();
  const { filter, listener, args } = blocker(appEvents);
  assert.equal(args, 2, 'onBeforeRequest(filter, listener)');
  assert.equal(JSON.stringify(filter), '{"urls":["<all_urls>"]}');
  assert.equal(typeof listener, 'function');
  for (const url of ['http://example.invalid/', 'https://example.com/a.js', 'HTTPS://EXAMPLE.COM/', 'ws://localhost:8080/',
    'wss://example.com/s', 'ftp://example.com/x', 'chrome://gpu', 'filesystem:http://example.com/x']) {
    assert.equal(decide(listener, url), '{"cancel":true}', url);
  }
  for (const url of ['file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app/index.html', 'data:image/png;base64,AA==',
    'blob:file:///0b4e1a3c-1111-2222-3333-444455556666', 'devtools://devtools/bundled/devtools_app.html', 'chrome-extension://abc/x.js']) {
    assert.equal(decide(listener, url), '{"cancel":false}', url);
  }
});

test('main.js: Berechtigungen der Standard-Session – Anfragen und Prüfungen abgelehnt, vor dem ersten Fenster', async () => {
  const { log, defaultSession, ready } = loadMain();
  assert.equal(defaultSession.request, undefined, 'Handler erst nach app.whenReady()');
  assert.ok(!log.includes('BrowserWindow'));
  await ready();
  const first = log.indexOf('BrowserWindow');
  assert.ok(first > 0, `Fenster nach whenReady erwartet (${log.join(', ')})`);
  for (const name of ['setPermissionRequestHandler', 'setPermissionCheckHandler']) {
    assert.ok(log.includes(name) && log.indexOf(name) < first, `${name} vor dem ersten Fenster (${log.join(', ')})`);
  }
  assert.ok(log.includes(`loadFile ${path.join('app', 'index.html')}`), log.join(', '));
  const wc = { getURL: () => 'file:///x/app/index.html' };
  for (const permission of PERMISSIONS) {
    const answers = [];
    defaultSession.request(wc, permission, (granted) => answers.push(granted), { requestingUrl: 'file:///x/app/index.html', isMainFrame: true });
    assert.deepEqual(answers, [false], `Anfrage ${permission}`);
    for (const contents of [wc, null]) {
      assert.equal(defaultSession.check(contents, permission, 'file://', { requestingUrl: 'file:///x/app/index.html', isMainFrame: true }), false, `Prüfung ${permission}`);
    }
  }
});
