// Tests für main-guards.js (Prüfungen für main.js ohne Electron): `npm test` (node --test). Netzwerkfilter
// (isAllowedRequest) mit Pfaden wie im Paket unter macOS und Windows und im Projektordner, Menü aus dem Renderer
// (sanitizeMenu, dazu das echte Menü aus app/index.html über app/shim.js) und Dateiname beim Speichern (sanitizeName).
// Dass main.js sie nutzt, prüft test/main.test.js; ob der Filter im echten Electron greift, der Selbsttest der gepackten
// App (selftest.js, Prüfungen network, localfile, pdfjs).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const url = require('url');
const vm = require('vm');
const { isAllowedRequest, fileUrlPath, isInside, sanitizeMenu, sanitizeName, DEFAULT_NAME, MAX_NAME } = require('../main-guards');

const ROOT = path.join(__dirname, '..');
// Wie Electrons loadFile: URL per url.format, von Chromium normalisiert (hier: WHATWG-URL wie in Node)
const loadFileUrl = (p, extra = '') => new URL(url.format({ protocol: 'file', slashes: true, pathname: p }) + extra).href;
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

// ---------- isAllowedRequest ----------
const MAC_APP = '/Applications/Schwaerzen.app/Contents/Resources/app.asar/app';
const MAC_ODD = '/Users/Petra Müller/Programme/Schwärzen 100% sicher/a^b|c #1/app';
const WIN_APP = 'C:\\Users\\Petra Müller\\AppData\\Local\\Programs\\Schwärzen\\resources\\app.asar\\app';
// wie im Build: win-unpacked in einem Ordner mit Umlaut und Leerzeichen (release.yml)
const WIN_CI = 'D:\\a\\_temp\\Schwärzen Selbsttest\\resources\\app.asar\\app';
const PAGE_FILES = ['index.html', 'shim.js', 'vendor/pdf.min.js', 'vendor/jspdf.umd.min.js', 'vendor/pdf.worker.min.js'];

test('isAllowedRequest: eigene Seite und vendor/ (pdf.js-Worker) im Paket unter macOS, auch mit Sonderzeichen im Pfad', () => {
  for (const dir of [MAC_APP, MAC_ODD]) {
    for (const f of PAGE_FILES) {
      const file = path.posix.join(dir, f);
      for (const href of [loadFileUrl(file), url.pathToFileURL(file, { windows: false }).href, loadFileUrl(file, '?v=1#x')]) {
        for (const isPackaged of [true, false]) assert.equal(isAllowedRequest(href, dir, isPackaged, 'darwin'), true, href);
      }
    }
  }
  // ein „%“ ohne Hex-Ziffern bleibt in der URL von loadFile stehen
  assert.equal(isAllowedRequest('file:///Users/x/50%/app/index.html', '/Users/x/50%/app', true, 'darwin'), true);
});

test('isAllowedRequest: eigene Seite und vendor/ unter Windows – Laufwerksbuchstaben, Groß-/Kleinschreibung, asar', () => {
  for (const dir of [WIN_APP, WIN_CI]) {
    for (const f of PAGE_FILES) {
      const file = path.win32.join(dir, f);
      const href = url.pathToFileURL(file, { windows: true }).href;
      assert.match(href, /^file:\/\/\/[CD]:\//);
      assert.equal(isAllowedRequest(href, dir, true, 'win32'), true, href);
      // Chromium schreibt das Laufwerk groß, Pfade können anders geschrieben ankommen
      assert.equal(isAllowedRequest(href.replace('file:///C:', 'file:///c:').replace('file:///D:', 'file:///d:'), dir, true, 'win32'), true);
      assert.equal(isAllowedRequest(href.toUpperCase().replace('FILE:', 'file:'), dir, true, 'win32'), true, 'Groß-/Kleinschreibung');
      assert.equal(isAllowedRequest(href, dir.replace(/^[CD]:/, (d) => d.toLowerCase()), true, 'win32'), true, 'appDir mit kleinem Laufwerk');
      assert.equal(isAllowedRequest(loadFileUrl(file), dir, true, 'win32'), true, `${file} wie loadFile`);
    }
  }
});

test('isAllowedRequest: data: und blob: erlaubt, devtools: nur ungepackt', () => {
  for (const platform of ['darwin', 'win32']) {
    for (const isPackaged of [true, false]) {
      for (const href of ['data:image/png;base64,AA==', 'data:,x', 'blob:file:///0b4e1a3c-1111-2222-3333-444455556666', 'blob:null/abc']) {
        assert.equal(isAllowedRequest(href, MAC_APP, isPackaged, platform), true, href);
      }
      assert.equal(isAllowedRequest('devtools://devtools/bundled/devtools_app.html', MAC_APP, isPackaged, platform), !isPackaged);
    }
  }
});

test('isAllowedRequest: fremde Dateien, Netzlaufwerke und alle anderen Schemes abgelehnt', () => {
  const posix = [
    'file:///etc/passwd',
    'file://server/share/x',
    'file://server/Applications/Schwaerzen.app/Contents/Resources/app.asar/app/index.html',
    // Ordner neben app/: Helper, Paketinhalt, ein Name, der nur mit „app“ beginnt
    'file:///Applications/Schwaerzen.app/Contents/Resources/helpers/ocr-mac.js',
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/main.js',
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/application/index.html',
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app-x/index.html',
    // app/ selbst, aus app/ heraus (auch kodiert), kodierter Schrägstrich
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app',
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app/',
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app/../main.js',
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app/%2e%2e/main.js',
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/app/vendor%2F..%2F..%2Fmain.js',
    // POSIX unterscheidet Groß-/Kleinschreibung
    'file:///Applications/Schwaerzen.app/Contents/Resources/app.asar/APP/index.html',
    'file:///tmp/selbsttest-probe-1.png',
    'http://example.invalid/', 'https://example.com/a.js', 'HTTPS://EXAMPLE.COM/', 'ws://localhost:8080/', 'wss://example.com/s',
    'ftp://example.com/x', 'chrome://gpu', 'chrome-extension://abc/x.js', 'filesystem:http://example.com/x', 'about:blank',
    'javascript:alert(1)', 'nicht eine url', '', 'file:', 'file:///%E0%A4%A.html',
  ];
  for (const href of posix) {
    for (const isPackaged of [true, false]) assert.equal(isAllowedRequest(href, MAC_APP, isPackaged, 'darwin'), false, href);
  }
  const win = [
    'file:///etc/passwd',
    'file://server/share/x',
    'file://server/C:/Users/Petra%20M%C3%BCller/AppData/Local/Programs/Schw%C3%A4rzen/resources/app.asar/app/index.html',
    'file:///C:/Windows/win.ini',
    'file:///C:/Users/Petra%20M%C3%BCller/AppData/Local/Programs/Schw%C3%A4rzen/resources/helpers/ocr-windows.ps1',
    // dasselbe auf einem anderen Laufwerk
    'file:///E:/Users/Petra%20M%C3%BCller/AppData/Local/Programs/Schw%C3%A4rzen/resources/app.asar/app/index.html',
    // kodierte Rückstriche und Schrägstriche lehnt fileURLToPath ab
    'file:///C:/Users/Petra%20M%C3%BCller/AppData/Local/Programs/Schw%C3%A4rzen/resources/app.asar/app/..%5C..%5Chelpers%5Cocr-windows.ps1',
    'file:///C:/Users/Petra%20M%C3%BCller/AppData/Local/Programs/Schw%C3%A4rzen/resources/app.asar/app/vendor%2Fx.js',
    'file:///C:/Users/Petra%20M%C3%BCller/AppData/Local/Programs/Schw%C3%A4rzen/resources/app.asar/app/../main.js',
    'https://example.com/', 'chrome-extension://abc/x.js',
  ];
  for (const href of win) assert.equal(isAllowedRequest(href, WIN_APP, true, 'win32'), false, href);
  // ohne appDir nichts aus file:
  for (const dir of ['', undefined, null]) {
    assert.equal(isAllowedRequest(url.pathToFileURL(path.posix.join(MAC_APP, 'index.html'), { windows: false }).href, dir, true, 'darwin'), false);
  }
  assert.equal(isAllowedRequest(undefined, MAC_APP, true, 'darwin'), false);
  assert.equal(isAllowedRequest(42, MAC_APP, true, 'darwin'), false);
});

test('isAllowedRequest: Projektordner (npm start) auf diesem Rechner', () => {
  const appDir = path.join(ROOT, 'app');
  for (const f of PAGE_FILES) assert.equal(isAllowedRequest(url.pathToFileURL(path.join(appDir, f)).href, appDir, false), true, f);
  for (const f of ['main.js', 'package.json', path.join('scripts', 'ocr-mac.js')]) {
    assert.equal(isAllowedRequest(url.pathToFileURL(path.join(ROOT, f)).href, appDir, false), false, f);
  }
});

test('fileUrlPath und isInside', () => {
  assert.equal(fileUrlPath('file:///a/b%20c/d.html?x#y', 'darwin'), '/a/b c/d.html');
  assert.equal(fileUrlPath('file:///C:/a/b%20c/d.html', 'win32'), 'C:\\a\\b c\\d.html');
  assert.equal(fileUrlPath('file://localhost/a/b', 'darwin'), '/a/b', 'localhost ist kein Host (WHATWG)');
  for (const bad of ['file://server/a', 'https://example.com/a', 'nicht eine url', 'file:///a%2Fb']) assert.equal(fileUrlPath(bad, 'darwin'), null, bad);
  assert.equal(fileUrlPath('file:///etc/passwd', 'win32'), null, 'ohne Laufwerk unter Windows');
  assert.equal(fileUrlPath('file:///C:/a%5Cb', 'win32'), null);

  assert.equal(isInside('/a/app/x', '/a/app', 'darwin'), true);
  assert.equal(isInside('/a/app/..x', '/a/app', 'darwin'), true, 'Name, der mit .. beginnt');
  for (const f of ['/a/app', '/a/app/', '/a/apps/x', '/a/x', '/a/app/../x', '/A/app/x']) assert.equal(isInside(f, '/a/app', 'darwin'), false, f);
  assert.equal(isInside('c:\\A\\APP\\x', 'C:\\a\\app', 'win32'), true);
  for (const f of ['C:\\a\\app', 'D:\\a\\app\\x', 'C:\\a\\appx\\y', '\\\\server\\a\\app\\x']) assert.equal(isInside(f, 'C:\\a\\app', 'win32'), false, f);
});

// ---------- sanitizeMenu ----------
// Das Menü aus app/index.html (function menu, übergeben an dk.Menu.setApplicationMenu) durch app/shim.js, wie es per
// IPC (structuredClone) beim Main-Prozess ankommt.
function appMenuOverIpc(times = 1) {
  const html = read('app/index.html');
  const call = html.match(/dk\.Menu\.setApplicationMenu\((\w+)\(\)\)/);
  assert.ok(call, 'dk.Menu.setApplicationMenu(menu()) in app/index.html');
  const src = html.match(new RegExp(`\\nfunction ${call[1]}\\(\\)\\{return\\[\\n[\\s\\S]*?\\n\\]\\}\\n`));
  assert.ok(src, `function ${call[1]}() in app/index.html`);
  const acts = [];
  const menu = vm.runInNewContext(`(${src[0].trim()})`, { act: (a) => acts.push(a) });
  const sent = [];
  const window = { __native: { platform: () => 'darwin', menu: async (t) => { sent.push(structuredClone(t)); }, onMenu: () => {} } };
  vm.runInNewContext(read('app/shim.js'), { window, Blob, TextEncoder, Uint8Array }, { filename: 'shim.js' });
  return window.claude.use('desktop').then(async (dk) => {
    for (let i = 0; i < times; i++) await dk.Menu.setApplicationMenu(menu());
    return sent;
  });
}
const flat = (items) => items.flatMap((i) => [i, ...(i.submenu ? flat(i.submenu) : [])]);

test('sanitizeMenu: das Menü aus app/index.html passiert unverändert (auch CmdOrCtrl+Plus, CmdOrCtrl+-, Alt+CmdOrCtrl+S)', async () => {
  const sent = await appMenuOverIpc(3);
  assert.equal(sent.length, 3);
  for (const tpl of sent) {
    assert.deepEqual(sanitizeMenu(tpl), tpl);
    const items = flat(tpl);
    const accelerators = items.map((i) => i.accelerator).filter(Boolean);
    for (const a of ['CmdOrCtrl+Plus', 'CmdOrCtrl+-', 'Alt+CmdOrCtrl+S', 'Shift+CmdOrCtrl+Z', 'CmdOrCtrl+0']) assert.ok(accelerators.includes(a), a);
    assert.deepEqual(items.map((i) => i.role).filter(Boolean), ['cut', 'copy', 'paste', 'selectAll']);
    assert.ok(items.filter((i) => i.id).length >= 10, 'Einträge mit id statt click');
    assert.ok(items.every((i) => !('click' in i)));
  }
  // ids zählen in app/shim.js weiter (m1 … beim ersten, danach höher)
  assert.notDeepEqual(flat(sent[0]).map((i) => i.id).filter(Boolean), flat(sent[2]).map((i) => i.id).filter(Boolean));
});

test('sanitizeMenu: role toggleDevTools und unbekannte Felder werden entfernt', () => {
  const tpl = [
    { label: 'Ablage', submenu: [{ label: 'Öffnen …', accelerator: 'CmdOrCtrl+O', id: 'm1', click: 'x', icon: '/etc/passwd', sublabel: 'x' },
      { role: 'toggleDevTools' }, { role: 'toggleDevTools', label: 'Entwickler', id: 'm2' }, { type: 'separator' }] },
    { label: 'Darstellung', role: 'viewMenu', submenu: [] },
    { role: 'reload' }, { role: 'forceReload' }, { role: 'quit' }, { role: 'appMenu' }, { role: 'services' },
    { label: 'Bearbeiten', enabled: false, visible: true, submenu: [{ role: 'copy', registerAccelerator: false }, { role: 'paste' }] },
  ];
  assert.deepEqual(sanitizeMenu(tpl), [
    { label: 'Ablage', submenu: [{ label: 'Öffnen …', accelerator: 'CmdOrCtrl+O', id: 'm1' }, { type: 'separator' }] },
    { label: 'Bearbeiten', submenu: [{ role: 'copy' }, { role: 'paste' }] },
  ]);
});

test('sanitizeMenu: nur normal und separator, ids m<Zahl>, Texte mit Längengrenze, höchstens zwei Ebenen', () => {
  const keep = [{ label: 'A', id: 'm1' }, { type: 'normal', label: 'B' }, { type: 'separator' }, { role: 'cut' }, { role: 'selectAll', label: 'Alles' },
    { label: '' }, { label: 'x'.repeat(100), accelerator: 'Shift+Alt+CmdOrCtrl+F12' }, { id: `m${'9'.repeat(11)}`, label: 'C' }];
  assert.deepEqual(sanitizeMenu([{ label: 'Top', submenu: keep }]), [{ label: 'Top', submenu: keep }]);
  const drop = [
    { type: 'checkbox', label: 'x' }, { type: 'radio', label: 'x' }, { type: 'submenu', label: 'x' }, { type: 'palette' }, { type: 'header' },
    { label: 'x', id: 'click' }, { label: 'x', id: 'm' }, { label: 'x', id: 'm1a' }, { label: 'x', id: 7 }, { label: 'x', id: `m${'1'.repeat(12)}` },
    { label: 'x'.repeat(101) }, { label: 42 }, { label: 'a\u0000b' }, { label: 'a\nb' }, { label: '\u202eFDP.exe' },
    { label: 'x', accelerator: 'Cmd + O' }, { label: 'x', accelerator: 'Ctrl+\u00e4' }, { label: 'x', accelerator: 'A'.repeat(41) }, { label: 'x', accelerator: 1 },
    { role: 'COPY' }, { role: 'toggledevtools' }, { role: 'paste ' }, { role: ['copy'] },
    { label: 'x', submenu: [{ label: 'zu tief' }] }, { label: 'x', submenu: 'kein Array' },
    {}, { onClick: 'x' }, null, 'Text', 42, [{ label: 'x' }],
  ];
  assert.deepEqual(sanitizeMenu([{ label: 'Top', submenu: drop }]), [{ label: 'Top', submenu: [] }]);
  // undefined zählt als fehlend
  assert.deepEqual(sanitizeMenu([{ label: 'A', accelerator: undefined, id: 'm3' }]), [{ label: 'A', id: 'm3' }]);
  // Untermenü der obersten Ebene ist erlaubt, eine dritte Ebene nicht
  assert.deepEqual(sanitizeMenu([{ label: 'A', submenu: [{ label: 'B', submenu: [{ label: 'C' }] }, { label: 'D' }] }]),
    [{ label: 'A', submenu: [{ label: 'D' }] }]);
  // höchstens 50 Einträge je Ebene
  const many = Array.from({ length: 80 }, (_, i) => ({ label: `E${i}`, id: `m${i}` }));
  assert.equal(sanitizeMenu([{ label: 'A', submenu: many }])[0].submenu.length, 50);
  assert.equal(sanitizeMenu(many).length, 50);
  // kein Array → leeres Menü
  for (const bad of [null, undefined, 'Menü', 42, { label: 'A' }]) assert.deepEqual(sanitizeMenu(bad), []);
  // ohne label und role und kein Trenner: lehnt Menu.buildFromTemplate ab, fällt deshalb schon hier weg
  assert.deepEqual(sanitizeMenu([{ id: 'm1' }, { type: 'normal' }, { accelerator: 'CmdOrCtrl+K' }, {}, { type: 'separator' }, { role: 'copy' }]),
    [{ type: 'separator' }, { role: 'copy' }]);
  // Prototyp-Tricks: nur eigene Schlüssel, das Ergebnis ist ein neues Objekt
  const proto = Object.create({ role: 'toggleDevTools' });
  proto.label = 'P';
  assert.deepEqual(sanitizeMenu([proto]), [{ label: 'P' }]);
  assert.deepEqual(sanitizeMenu(JSON.parse('[{"label":"Q","__proto__":{"role":"quit"}}]')), [{ label: 'Q' }]);
});

// ---------- sanitizeName ----------
test('sanitizeName: ohne Pfadanteile und Steuerzeichen, Umlaute und übliche Sonderzeichen bleiben, leer → Standard', () => {
  assert.equal(sanitizeName('../../x.pdf'), 'x.pdf');
  for (const [input, expected] of [
    ['..\\..\\x.pdf', 'x.pdf'],
    ['/etc/passwd', 'passwd'],
    ['C:\\Windows\\System32\\x.pdf', 'x.pdf'],
    ['\\\\server\\share\\x.pdf', 'x.pdf'],
    ['a/b\\c/Akte.pdf', 'Akte.pdf'],
    ['Müller & Söhne (Entwurf) – Akte #12, 50 % [neu] {1} €ß ÄÖÜ\'s!_geschwaerzt.pdf', 'Müller & Söhne (Entwurf) – Akte #12, 50 % [neu] {1} €ß ÄÖÜ\'s!_geschwaerzt.pdf'],
    ['Straße 1; Köln = 2 + 3 @ ~home.pdf', 'Straße 1; Köln = 2 + 3 @ ~home.pdf'],
    ['a\u0000b\u0007c\n\r\td\u007f\u0085e.pdf', 'abcde.pdf'],
    // Bidi-Steuerzeichen könnten die Endung verdreht anzeigen
    ['Rechnung\u202efdp.exe', 'Rechnungfdp.exe'],
    // je ein Zeichen aus jeder Gruppe der Bidi-Steuerzeichen
    ['a\u061cb\u200ec\u200fd\u202ae\u2066f\u2069.pdf', 'abcdef.pdf'],
    ['a:b*c?d"e<f>g|h.pdf', 'a_b_c_d_e_f_g_h.pdf'],
    ['  .versteckt.pdf  ', 'versteckt.pdf'],
    ['...x.pdf', 'x.pdf'],
    ['x.pdf. . ', 'x.pdf'],
    ['CON.pdf', '_CON.pdf'],
    ['nul', '_nul'],
    ['com1.txt', '_com1.txt'],
    ['Lpt9.pdf', '_Lpt9.pdf'],
    ['Console.pdf', 'Console.pdf'],
    ['Dokument_geschwaerzt.pdf', 'Dokument_geschwaerzt.pdf'],
  ]) {
    assert.equal(sanitizeName(input), expected, JSON.stringify(input));
  }
  assert.equal(DEFAULT_NAME, 'Dokument_geschwaerzt.pdf');
  for (const empty of ['', '   ', '.', '..', '../', '../..', 'x/', '\u0000', '\u202e', ' . . ', null, undefined, 42, {}, ['a.pdf']]) {
    assert.equal(sanitizeName(empty), DEFAULT_NAME, JSON.stringify(empty));
  }
});

test('sanitizeName: höchstens 200 Zeichen, die Endung bleibt, keine halben Zeichen', () => {
  const long = sanitizeName(`${'ä'.repeat(300)}.pdf`);
  assert.equal(Array.from(long).length, MAX_NAME);
  assert.ok(long.endsWith('ä.pdf'));
  const emoji = sanitizeName(`${'😀'.repeat(250)}.pdf`);
  assert.equal(Array.from(emoji).length, MAX_NAME);
  assert.ok(emoji.endsWith('😀.pdf'));
  assert.doesNotMatch(emoji, /[\ud800-\udbff](?![\udc00-\udfff])/, 'kein halbes Surrogat');
  assert.equal(Array.from(sanitizeName('x'.repeat(500))).length, MAX_NAME);
  assert.equal(sanitizeName(`${'a'.repeat(196)}.pdf`), `${'a'.repeat(196)}.pdf`, 'genau 200 Zeichen bleiben');
  assert.equal(sanitizeName(`${'a'.repeat(199)}. .pdf`), `${'a'.repeat(196)}.pdf`);
  assert.equal(sanitizeName(`${'a'.repeat(195)}  ...${'b'.repeat(10)}.pdf`), `${'a'.repeat(195)}.pdf`);
});

test('main-guards.js: ohne electron, im Paket', () => {
  const src = read('main-guards.js');
  assert.doesNotMatch(src, /require\(\s*['"]electron['"]\s*\)/);
  assert.deepEqual([...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]), ['path', 'url']);
  assert.ok(require(path.join(ROOT, 'package.json')).build.files.includes('main-guards.js'));
});
