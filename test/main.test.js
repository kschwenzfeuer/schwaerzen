// Tests für main.js ohne Electron: `npm test` (node --test). main.js läuft in einem vm-Kontext mit Attrappen für
// electron, native-tools.js (createTools; isAppFrame echt) und selftest.js; main-guards.js ist echt. Geprüft:
// Netzwerksperre (onBeforeRequest mit ausdrücklichem <all_urls>, nur file: unterhalb von app/, data:, blob:, devtools:
// nur ungepackt), Fenster (kein window.open, keine Navigation, keine <webview>, keine Rechtschreibprüfung, kein
// shell.openExternal), IPC nur aus dem Hauptframe des App-Fensters (nachgebaute Events), Speichern (Name, Bytes,
// Obergrenze), Menü (sanitizeMenu) und Berechtigungen (Anfragen und Prüfungen der Standard-Session werden abgelehnt,
// die Handler stehen, bevor das erste Fenster entsteht). Ob das im echten Electron greift, prüft der Selbsttest der
// gepackten App (selftest.js, Prüfungen network, permissions, popup, localfile, navigation).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');
const { isAppFrame } = require('../native-tools');
const guards = require('../main-guards');

const ROOT = path.join(__dirname, '..');
const APP_PAGE = path.join(ROOT, 'app', 'index.html');
const DOWNLOADS = path.join(path.parse(ROOT).root, 'Users', 'petra', 'Downloads');
// Auswahl aus den Berechtigungen, die Electron 45 an setPermissionRequestHandler/-CheckHandler meldet, dazu unknown
const PERMISSIONS = ['media', 'display-capture', 'notifications', 'geolocation', 'clipboard-read', 'clipboard-sanitized-write',
  'deprecated-sync-clipboard-read', 'fullscreen', 'fileSystem', 'openExternal', 'local-fonts', 'hid', 'serial', 'usb',
  'local-network-access', 'storage-access', 'unknown'];
const CHANNELS = ['save', 'menu', 'tools:ocr', 'tools:ner', 'tools:heic'];

// webContents-Attrappe: Hauptframe mit der URL der App-Seite, send() zeichnet auf
function fakeContents(url = pathToFileURL(APP_PAGE).href) {
  const sent = [];
  return { mainFrame: { url }, sent, send: (...args) => sent.push(args), isDestroyed: () => false };
}

// Lädt main.js wie beim Start; `ready()` löst app.whenReady() auf. `log` hält die Reihenfolge der Aufrufe fest,
// `handlers` die IPC-Handler, `windows` die Fenster, `dialogs`/`writes`/`menus`/`toolCalls` die Folgen eines Aufrufs.
function loadMain({ isPackaged = false, saveAnswer = { canceled: false, filePath: path.join(DOWNLOADS, 'gewählt.pdf') } } = {}) {
  const log = [];
  const appEvents = {};
  const handlers = {};
  const windows = [];
  const dialogs = [];
  const writes = [];
  const menus = [];
  const toolCalls = [];
  let resolveReady;
  const defaultSession = {
    setPermissionRequestHandler(h) { log.push('setPermissionRequestHandler'); this.request = h; },
    setPermissionCheckHandler(h) { log.push('setPermissionCheckHandler'); this.check = h; },
  };
  class BrowserWindow {
    constructor(options) {
      log.push('BrowserWindow');
      this.options = options;
      this.webContents = fakeContents();
      windows.push(this);
    }
    loadFile(file) { log.push(`loadFile ${path.relative(ROOT, file)}`); }
    isDestroyed() { return false; }
    static getAllWindows() { return []; }
  }
  const tool = (name) => async (input) => { toolCalls.push([name, input]); return { name }; };
  const electron = {
    app: {
      isPackaged,
      enableSandbox: () => log.push('enableSandbox'),
      whenReady: () => new Promise((r) => { resolveReady = r; }),
      on: (name, f) => { appEvents[name] = f; },
      getPath: (name) => { assert.equal(name, 'downloads'); return DOWNLOADS; },
    },
    BrowserWindow,
    ipcMain: { handle: (channel, f) => { assert.ok(!(channel in handlers), `${channel} doppelt`); handlers[channel] = f; } },
    dialog: {
      showSaveDialog: async (w, options) => {
        dialogs.push([w, options]);
        if (saveAnswer instanceof Error) throw saveAnswer;
        return saveAnswer;
      },
    },
    Menu: { buildFromTemplate: (template) => ({ template }), setApplicationMenu: (m) => menus.push(m) },
    shell: { openExternal: () => assert.fail('shell.openExternal') },
    nativeTheme: { shouldUseDarkColors: false },
    session: { defaultSession },
  };
  const modules = {
    electron,
    path,
    fs: { promises: { writeFile: async (file, data) => { writes.push([file, data]); } } },
    './native-tools': {
      createTools: () => ({ sweep: () => log.push('sweep'), dispose: () => {}, ocr: tool('ocr'), ner: tool('ner'), heicToJpeg: tool('heic') }),
      isAppFrame,
    },
    './main-guards': guards,
    './selftest': { resultFile: () => null, runSelftest: () => log.push('runSelftest') },
  };
  const require = (m) => {
    if (!(m in modules)) throw new Error(`main.js lädt unerwartet ${m}`);
    return modules[m];
  };
  const src = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  // Uint8Array aus diesem Kontext: IPC liefert Bytes als Uint8Array des Main-Prozesses
  const process = { platform: 'darwin', argv: ['electron', '.'], resourcesPath: path.join(ROOT, 'dist', 'Resources') };
  vm.runInNewContext(src, { require, process, __dirname: ROOT, Uint8Array },
    { filename: 'main.js' });
  const ready = async () => {
    resolveReady();
    await new Promise((r) => setImmediate(r));
  };
  return { log, appEvents, defaultSession, ready, handlers, windows, dialogs, writes, menus, toolCalls };
}

// Ruft für ein neues webContents den Handler web-contents-created auf und liefert, was main.js dort registriert.
function created(appEvents) {
  const requests = [];
  const listeners = {};
  const openHandlers = [];
  const wc = {
    session: { webRequest: { onBeforeRequest: (...args) => requests.push(args) } },
    setWindowOpenHandler: (h) => openHandlers.push(h),
    on: (name, f) => { (listeners[name] = listeners[name] || []).push(f); },
  };
  appEvents['web-contents-created']({}, wc);
  assert.equal(requests.length, 1, 'genau ein onBeforeRequest je webContents');
  const [filter, listener] = requests[0];
  return { filter, listener, args: requests[0].length, listeners, openHandlers };
}
const decide = (listener, url) => {
  const answers = [];
  listener({ id: 1, url, method: 'GET', resourceType: 'mainFrame' }, (r) => answers.push(r));
  assert.equal(answers.length, 1, `${url}: Callback genau einmal`);
  // Objekt aus dem vm-Kontext: Vergleich als JSON
  return JSON.stringify(answers[0]);
};
const json = (v) => JSON.parse(JSON.stringify(v));

test('main.js: Netzwerksperre mit ausdrücklichem <all_urls>, nur file: unterhalb von app/, data:, blob:, devtools: nur ungepackt', () => {
  const app = (f) => pathToFileURL(path.join(ROOT, 'app', f)).href;
  for (const isPackaged of [false, true]) {
    const { appEvents } = loadMain({ isPackaged });
    const { filter, listener, args } = created(appEvents);
    assert.equal(args, 2, 'onBeforeRequest(filter, listener)');
    assert.equal(JSON.stringify(filter), '{"urls":["<all_urls>"]}');
    assert.equal(typeof listener, 'function');
    for (const url of ['http://example.invalid/', 'https://example.com/a.js', 'HTTPS://EXAMPLE.COM/', 'ws://localhost:8080/',
      'wss://example.com/s', 'ftp://example.com/x', 'chrome://gpu', 'filesystem:http://example.com/x', 'chrome-extension://abc/x.js',
      'file:///etc/passwd', 'file://server/share/x', pathToFileURL(path.join(ROOT, 'main.js')).href,
      pathToFileURL(path.join(ROOT, 'scripts', 'ocr-mac.js')).href, `${app('vendor')}/../../package.json`]) {
      assert.equal(decide(listener, url), '{"cancel":true}', url);
    }
    for (const url of [app('index.html'), app('shim.js'), app('app.js'), app('vendor/pdf.min.js'), app('vendor/pdf.worker.min.js'),
      `${app('index.html')}?x=1#top`, 'data:image/png;base64,AA==', 'blob:file:///0b4e1a3c-1111-2222-3333-444455556666']) {
      assert.equal(decide(listener, url), '{"cancel":false}', url);
    }
    assert.equal(decide(listener, 'devtools://devtools/bundled/devtools_app.html'), `{"cancel":${isPackaged}}`, `devtools, isPackaged ${isPackaged}`);
  }
});

test('main.js: kein window.open, keine Navigation, keine <webview> – für jedes webContents; ohne Rechtschreibprüfung und shell', async () => {
  const { appEvents, ready, windows } = loadMain();
  const { listeners, openHandlers } = created(appEvents);
  assert.equal(openHandlers.length, 1);
  for (const url of ['https://example.com/', 'file:///etc/passwd', pathToFileURL(APP_PAGE).href, 'about:blank']) {
    assert.deepEqual(json(openHandlers[0]({ url, frameName: '', features: '', disposition: 'new-window' })), { action: 'deny' }, url);
  }
  const event = (details = {}) => ({ ...details, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
  assert.equal(listeners['will-navigate'].length, 1);
  // immer verhindert, auch für die eigene Seite; die URL steht nur im Event (das positionale Argument ist veraltet)
  for (const url of ['https://example.com/', 'file:///etc/passwd', pathToFileURL(APP_PAGE).href]) {
    const e = event({ url, isMainFrame: true });
    listeners['will-navigate'][0](e);
    assert.equal(e.defaultPrevented, true, url);
  }
  assert.equal(listeners['will-navigate'][0].length, 1, 'nur das Event, kein veraltetes url-Argument');
  assert.equal(listeners['will-attach-webview'].length, 1);
  const attach = event();
  listeners['will-attach-webview'][0](attach, { preload: '/tmp/x.js' }, { src: 'https://example.com/' });
  assert.equal(attach.defaultPrevented, true);

  await ready();
  const prefs = windows[0].options.webPreferences;
  assert.equal(prefs.spellcheck, false);
  assert.equal(prefs.sandbox, true);
  // Akzeptanzkriterium: grep -n 'openExternal\|shell' main.js ist leer
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8'), /openExternal|shell/);
});

test('main.js: IPC aus einem fremden Frame wird abgelehnt (save, menu, tools:*) – ohne Folgen', async () => {
  const m = loadMain();
  assert.deepEqual(Object.keys(m.handlers).sort(), [...CHANNELS].sort());
  // vor dem ersten Fenster: kein App-Fenster, alles abgelehnt
  for (const channel of CHANNELS) {
    assert.deepEqual(json(await m.handlers[channel]({ sender: fakeContents() }, 'x')), { error: 'Nicht erlaubt' }, `${channel} ohne Fenster`);
  }
  await m.ready();
  const wc = m.windows[0].webContents;
  const other = fakeContents();
  const foreign = [
    ['Unterframe', { sender: wc, senderFrame: { url: wc.mainFrame.url } }],
    ['anderes webContents mit derselben Seite', { sender: other, senderFrame: other.mainFrame }],
    ['senderFrame fehlt', { sender: wc, senderFrame: null }],
    ['kein Event', null],
  ];
  const args = { save: ['a.pdf', new Uint8Array([1, 2, 3])], menu: [[{ label: 'A', id: 'm1' }]], 'tools:ocr': [new Uint8Array([0x89])],
    'tools:ner': ['Petra'], 'tools:heic': [new Uint8Array([0])] };
  for (const channel of CHANNELS) {
    for (const [name, e] of foreign) {
      assert.deepEqual(json(await m.handlers[channel](e, ...args[channel])), { error: 'Nicht erlaubt' }, `${channel}: ${name}`);
    }
    // Hauptframe des App-Fensters, aber eine fremde Seite darin
    for (const url of ['file:///tmp/evil/app/index.html', 'https://example.com/app/index.html', 'data:text/html,<p>x']) {
      const frame = { url };
      const e = { sender: { ...wc, mainFrame: frame }, senderFrame: frame };
      assert.deepEqual(json(await m.handlers[channel](e, ...args[channel])), { error: 'Nicht erlaubt' }, `${channel}: ${url}`);
    }
  }
  const saved = wc.mainFrame;
  wc.mainFrame = { url: pathToFileURL(path.join(ROOT, 'app', 'vendor', 'x.html')).href };
  for (const channel of CHANNELS) {
    assert.deepEqual(json(await m.handlers[channel]({ sender: wc, senderFrame: wc.mainFrame }, ...args[channel])), { error: 'Nicht erlaubt' }, `${channel}: andere Seite in app/`);
  }
  wc.mainFrame = saved;
  assert.deepEqual([m.dialogs, m.writes, m.menus, m.toolCalls], [[], [], [], []]);

  // derselbe Aufruf aus dem Hauptframe des App-Fensters kommt durch
  const fromApp = { sender: wc, senderFrame: wc.mainFrame };
  assert.deepEqual(json(await m.handlers['tools:ner'](fromApp, 'Petra')), { ok: true, result: { name: 'ner' } });
  assert.deepEqual(json(await m.handlers['tools:ocr'](fromApp, args['tools:ocr'][0])), { ok: true, result: { name: 'ocr' } });
  assert.deepEqual(json(await m.handlers.menu(fromApp, null)), { ok: true });
  assert.deepEqual(json(await m.handlers.save(fromApp, 'a.pdf', args.save[1])), { ok: true, path: path.join(DOWNLOADS, 'gewählt.pdf') });
  assert.equal(m.toolCalls.length, 2);
  assert.equal(m.menus.length, 1);
  assert.equal(m.dialogs.length, 1);
});

test('main.js: Speichern – Name über sanitizeName, nur Bytes bis 512 MB, Abbruch und Fehler als Antwort', async () => {
  const m = loadMain();
  await m.ready();
  const wc = m.windows[0].webContents;
  const e = { sender: wc, senderFrame: wc.mainFrame };
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  assert.deepEqual(json(await m.handlers.save(e, '../../Akte Müller: Entwurf?.pdf', bytes)), { ok: true, path: path.join(DOWNLOADS, 'gewählt.pdf') });
  assert.equal(m.dialogs[0][0], m.windows[0], 'Dialog am App-Fenster');
  assert.equal(m.dialogs[0][1].defaultPath, path.join(DOWNLOADS, 'Akte Müller_ Entwurf_.pdf'));
  assert.deepEqual(m.writes, [[path.join(DOWNLOADS, 'gewählt.pdf'), bytes]]);
  assert.equal(m.writes[0][1], bytes, 'die Bytes selbst, keine Kopie');
  await m.handlers.save(e, '', bytes);
  assert.equal(m.dialogs[1][1].defaultPath, path.join(DOWNLOADS, guards.DEFAULT_NAME));

  // keine Bytes oder zu groß: kein Dialog
  const huge = Object.create(Uint8Array.prototype, { byteLength: { value: 512 * 1024 * 1024 + 1 } });
  for (const [data, error] of [['Text', 'Speichern: keine Daten'], [[1, 2], 'Speichern: keine Daten'], [new ArrayBuffer(4), 'Speichern: keine Daten'],
    [null, 'Speichern: keine Daten'], [undefined, 'Speichern: keine Daten'], [huge, 'Datei zu groß zum Speichern (höchstens 512 MB)']]) {
    assert.deepEqual(json(await m.handlers.save(e, 'a.pdf', data)), { error }, Object.prototype.toString.call(data));
  }
  assert.equal(m.dialogs.length, 2);
  assert.equal(m.writes.length, 2);
  // genau 512 MB gehen noch
  const limit = Object.create(Uint8Array.prototype, { byteLength: { value: 512 * 1024 * 1024 } });
  assert.deepEqual(json(await m.handlers.save(e, 'a.pdf', limit)), { ok: true, path: path.join(DOWNLOADS, 'gewählt.pdf') });

  for (const [answer, expected] of [[{ canceled: true }, { canceled: true }], [{ canceled: false, filePath: '' }, { canceled: true }],
    [new Error('Dialog kaputt'), { error: 'Dialog kaputt' }]]) {
    const c = loadMain({ saveAnswer: answer });
    await c.ready();
    const cw = c.windows[0].webContents;
    assert.deepEqual(json(await c.handlers.save({ sender: cw, senderFrame: cw.mainFrame }, 'a.pdf', bytes)), expected);
    assert.equal(c.writes.length, 0);
  }
});

test('main.js: Menü nur über sanitizeMenu, Klick meldet die id an die Seite', async () => {
  const m = loadMain();
  await m.ready();
  const wc = m.windows[0].webContents;
  const e = { sender: wc, senderFrame: wc.mainFrame };
  const tpl = [
    { label: 'Ablage', submenu: [{ label: 'Öffnen …', accelerator: 'CmdOrCtrl+O', id: 'm1' }, { type: 'separator' }, { role: 'toggleDevTools' }] },
    { label: 'Bearbeiten', submenu: [{ role: 'copy' }, { role: 'reload', label: 'Neu laden' }, { label: 'X', id: 'm2', click: 'x', icon: '/etc/passwd' }] },
  ];
  assert.deepEqual(json(await m.handlers.menu(e, tpl)), { ok: true });
  const built = m.menus[0].template;
  assert.deepEqual(json(built), [
    { role: 'appMenu' },
    { label: 'Ablage', submenu: [{ label: 'Öffnen …', accelerator: 'CmdOrCtrl+O', id: 'm1' }, { type: 'separator' }] },
    { label: 'Bearbeiten', submenu: [{ role: 'copy' }, { label: 'X', id: 'm2' }] },
    { role: 'windowMenu' },
  ]);
  assert.equal(typeof built[1].submenu[0].click, 'function');
  assert.equal(built[1].submenu[1].click, undefined);
  built[1].submenu[0].click();
  built[2].submenu[1].click();
  assert.deepEqual(wc.sent, [['menu-click', 'm1'], ['menu-click', 'm2']]);
  // kein Template oder Unsinn: nur die festen Menüs aus main.js
  for (const bad of [null, undefined, 'Menü', { label: 'x' }, [[{ label: 'x' }]]]) {
    await m.handlers.menu(e, bad);
    assert.deepEqual(json(m.menus.at(-1).template), [{ role: 'appMenu' }, { role: 'windowMenu' }], JSON.stringify(bad));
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
