// Tests für native-tools.js: `npm test` (node --test). Mit einer Spawn-Attrappe: Eingabeprüfung, Argument-Arrays,
// Temp-Verzeichnisse bei Erfolg/Fehler/Zeitüberschreitung, Warteschlange, sweep, dispose, isAppFrame.
// Mit SCHWAERZEN_NATIVE_TESTS=1 zusätzlich die echten Systemwerkzeuge: macOS Vision/NaturalLanguage/sips,
// Windows Windows.Media.Ocr (fehlt die Windows-Texterkennung, gilt der Test als übersprungen). Die Namenserkennung gilt
// ohne Treffer nur dann als übersprungen, wenn macOS NameType für Deutsch nicht als verfügbar meldet.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const url = require('url');
const { EventEmitter } = require('events');
const { execFileSync } = require('child_process');
const { createTools, isAppFrame } = require('../native-tools');

const ROOT = path.join(__dirname, '..');
const SCRIPTS = path.join(ROOT, 'scripts');
const FIXTURE = path.join(__dirname, 'fixtures', 'ocr-sample.png');
const NATIVE = process.env.SCHWAERZEN_NATIVE_TESTS === '1';
const POSIX = process.platform !== 'win32';
const MB = 1024 * 1024;
// Feste Helper-Verzeichnisse für die Attrappe (unabhängig vom Rechner, auf dem der Test läuft)
const MAC_HELPERS = '/Applications/Schwärzen.app/Contents/Resources/helpers';
const WIN_HELPERS = 'C:\\Programme\\Schwärzen\\resources\\helpers';
const POWERSHELL = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest des bildes')]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);
// Box ftyp: Größe, „ftyp“, Major-Brand, Minor-Version, Compatible-Brands
const ftyp = (major, ...compat) => {
  const b = Buffer.alloc(16 + 4 * compat.length + 8);
  b.writeUInt32BE(16 + 4 * compat.length, 0);
  b.write('ftyp', 4, 'latin1');
  b.write(major, 8, 'latin1');
  compat.forEach((c, i) => b.write(c, 16 + 4 * i, 'latin1'));
  return b;
};
const HEIC = ftyp('heic', 'mif1', 'heic');

// Eigenes tmpRoot je Test: parallel laufende Tests (z. B. scripts/test-release-workflow.js) legen eigene
// schwaerzen-*-Verzeichnisse im System-Temp an.
function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-tools-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const leftovers = (root) => fs.readdirSync(root).filter((n) => n.startsWith('schwaerzen-'));
const mode = (p) => fs.statSync(p).mode & 0o777;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, what) {
  for (let i = 0; i < 400; i++) { if (cond()) return; await tick(); }
  assert.fail(`Zeitüberschreitung beim Warten auf ${what}`);
}

// Spawn-Attrappe: zeichnet jeden Aufruf auf (Programm, Argumente, Optionen, Inhalt und Modi der Eingabedatei beim
// Start); `behave(call)` spielt den Prozess (Ausgabe, Exit-Code, Hängen). kill() beendet ihn wie ein Signal.
function fakeSpawn(behave) {
  const calls = [];
  const spawn = (file, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.signals = [];
    let closed = false;
    child.exit = (code, signal = null) => {
      if (closed) return;
      closed = true;
      setImmediate(() => child.emit('close', code, signal));
    };
    child.out = (s) => child.stdout.emit('data', Buffer.from(s));
    child.err = (s) => child.stderr.emit('data', Buffer.from(s));
    child.kill = (sig) => { child.signals.push(sig); child.exit(null, sig || 'SIGTERM'); return true; };
    const call = { file, args: [...args], opts, child };
    const input = args.find((a) => /[\\/]in\.(png|txt|heic)$/.test(a));
    if (input) {
      call.input = fs.readFileSync(input);
      call.dir = path.dirname(input);
      if (POSIX) call.modes = { dir: mode(call.dir), ...Object.fromEntries(fs.readdirSync(call.dir).map((f) => [f, mode(path.join(call.dir, f))])) };
    }
    calls.push(call);
    setImmediate(() => behave(call));
    return child;
  };
  spawn.calls = calls;
  return spawn;
}
const answer = (obj) => ({ child }) => { child.out(JSON.stringify(obj)); child.exit(0); };
const hang = () => {};
const OCR_OK = { lines: [{ t: 'Petra', w: [[0, 5, 0.1, 0.1, 0.2, 0.05]], b: [0.1, 0.1, 0.2, 0.05] }] };
const NER_OK = { ents: [[0, 5, 'PersonalName']] };
// Antwortet je nach Befehl (Argument nach dem Helper-Pfad) wie der Helper
const helperOk = (call) => answer(call.args.includes('ner') ? NER_OK : OCR_OK)(call);
// Wie sips: schreibt die JPEG-Daten in die Ausgabedatei (Argument nach --out)
const sips = (bytes) => ({ args, child }) => { fs.writeFileSync(args[args.indexOf('--out') + 1], bytes); child.out(`${args[3]}\n  ${args[5]}\n`); child.exit(0); };

function setup(t, behave, opts = {}) {
  const root = tmpRoot(t);
  const spawn = fakeSpawn(behave);
  const platform = opts.platform || 'darwin';
  const tools = createTools({ platform, helperDir: platform === 'win32' ? WIN_HELPERS : MAC_HELPERS, tmpRoot: root, spawn, ...opts });
  t.after(() => tools.dispose());
  return { root, spawn, tools };
}

test('native-tools.js lädt kein electron', () => {
  const src = fs.readFileSync(path.join(ROOT, 'native-tools.js'), 'utf8');
  assert.doesNotMatch(src, /require\(\s*['"]electron['"]\s*\)/);
});

test('scripts/ocr-mac.js und ocr-windows.ps1 entsprechen den in app/index.html eingebetteten Helpern', () => {
  const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  // Der Windows-Runner checkt Textdateien mit CRLF aus (core.autocrlf); die eingebetteten Helper haben LF.
  const lf = (b) => b.toString('utf8').replace(/\r\n/g, '\n');
  for (const [name, file] of [['HELPER', 'ocr-mac.js'], ['PS_HELPER', 'ocr-windows.ps1']]) {
    const m = html.match(new RegExp(`const ${name}=new TextDecoder\\(\\)\\.decode\\(Uint8Array\\.from\\(atob\\('([A-Za-z0-9+/=]+)'\\)`));
    if (!m) continue; // nicht mehr eingebettet (Renderer nutzt dann nur noch den Main-Prozess)
    assert.equal(lf(fs.readFileSync(path.join(SCRIPTS, file))), lf(Buffer.from(m[1], 'base64')), `${file} weicht von ${name} ab`);
  }
});

test('package.json: Helper unter helpers/, native-tools.js im Paket, npm test ohne Argument', () => {
  const pkg = require(path.join(ROOT, 'package.json'));
  assert.equal(pkg.scripts.test, 'node --test');
  assert.ok(pkg.build.files.includes('native-tools.js'));
  assert.deepEqual(pkg.build.extraResources, [
    { from: 'scripts/ocr-mac.js', to: 'helpers/ocr-mac.js' },
    { from: 'scripts/ocr-windows.ps1', to: 'helpers/ocr-windows.ps1' },
  ]);
});

test('Eingabeprüfung: Verstöße werden ohne Prozessstart und ohne Temp-Verzeichnis abgelehnt', async (t) => {
  const mac = setup(t, helperOk);
  const win = setup(t, helperOk, { platform: 'win32' });
  const linux = setup(t, helperOk, { platform: 'linux' });
  const bigPng = Buffer.alloc(64 * MB + 1);
  PNG.copy(bigPng);
  const bigHeic = Buffer.alloc(100 * MB + 1);
  HEIC.copy(bigHeic);
  const cases = [
    [mac.tools.ocr(JPEG), /nur PNG/],
    [mac.tools.ocr(Buffer.from('89504e470d0a1a0a')), /nur PNG/],
    [mac.tools.ocr(PNG.subarray(0, 7)), /nur PNG/],
    [mac.tools.ocr('/etc/passwd'), /Bild fehlt/],
    [mac.tools.ocr([...PNG]), /Bild fehlt/],
    [mac.tools.ocr(bigPng), /zu groß/],
    [linux.tools.ocr(PNG), /nur auf dem Mac und unter Windows/],
    [win.tools.ner('Petra Müller'), /nur auf dem Mac/],
    [linux.tools.ner('Petra Müller'), /nur auf dem Mac/],
    [mac.tools.ner(Buffer.from('Petra')), /Text fehlt/],
    [mac.tools.ner('ä'.repeat(MB + 1)), /zu lang/], // 2 MB + 2 Bytes in UTF-8
    [mac.tools.heicToJpeg(JPEG), /Keine HEIC/], // umbenanntes JPEG
    [mac.tools.heicToJpeg(ftyp('isom', 'mp41')), /Keine HEIC/],
    [mac.tools.heicToJpeg(ftyp('avif')), /Keine HEIC/],
    [mac.tools.heicToJpeg(Buffer.concat([Buffer.from([0, 0, 1, 0]), HEIC.subarray(4)])), /Keine HEIC/], // Box länger als Datei
    [mac.tools.heicToJpeg(HEIC.subarray(0, 12)), /Keine HEIC/],
    [mac.tools.heicToJpeg('/tmp/bild.heic'), /Datei fehlt/],
    [mac.tools.heicToJpeg(bigHeic), /zu groß/],
    [win.tools.heicToJpeg(HEIC), /nur auf dem Mac/],
  ];
  for (const [p, re] of cases) await assert.rejects(p, re);
  // Grenzwerte sind erlaubt
  await mac.tools.ner('ä'.repeat(MB));
  const maxPng = Buffer.alloc(64 * MB);
  PNG.copy(maxPng);
  await mac.tools.ocr(maxPng);
  assert.equal(mac.spawn.calls.length, 2);
  assert.equal(win.spawn.calls.length + linux.spawn.calls.length, 0);
  for (const s of [mac, win, linux]) assert.deepEqual(leftovers(s.root), []);
});

test('HEIC: Major- oder Compatible-Brand aus der Liste genügt', async (t) => {
  const { spawn, tools } = setup(t, sips(JPEG));
  for (const brand of ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']) {
    await tools.heicToJpeg(ftyp(brand));
    await tools.heicToJpeg(ftyp('isom', 'mp41', brand));
  }
  assert.equal(spawn.calls.length, 20);
});

test('Mac: osascript mit festen Argumenten, nur der selbst erzeugte Pfad kommt dazu', async (t) => {
  const { root, spawn, tools } = setup(t, helperOk);
  const text = 'Petra"; rm -rf ~; --out /etc/passwd $(id) `id` %TEMP%';
  assert.deepEqual(await tools.ocr(PNG), OCR_OK);
  assert.deepEqual(await tools.ner(text), NER_OK);
  const [o, n] = spawn.calls;
  for (const [call, cmd, name, input] of [[o, 'ocr', 'in.png', PNG], [n, 'ner', 'in.txt', Buffer.from(text)]]) {
    const file = call.args[4];
    assert.equal(call.file, '/usr/bin/osascript');
    assert.deepEqual(call.args, ['-l', 'JavaScript', path.posix.join(MAC_HELPERS, 'ocr-mac.js'), cmd, file]);
    assert.equal(path.basename(file), name);
    assert.equal(path.dirname(path.dirname(file)), root);
    assert.match(path.basename(path.dirname(file)), /^schwaerzen-/);
    assert.equal(call.opts.shell, false);
    assert.equal(call.opts.windowsHide, true);
    assert.ok(call.input.equals(input), 'Eingabe steht unverändert in der Datei');
  }
  assert.notEqual(o.dir, n.dir, 'eigenes Verzeichnis je Aufruf');
  assert.deepEqual(leftovers(root), []);
});

test('Windows: powershell.exe mit festen Argumenten', async (t) => {
  const { root, spawn, tools } = setup(t, answer(OCR_OK), { platform: 'win32' });
  assert.deepEqual(await tools.ocr(PNG), OCR_OK);
  const [call] = spawn.calls;
  assert.equal(call.file, POWERSHELL);
  assert.match(call.file, /\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
  assert.deepEqual(call.args, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.win32.join(WIN_HELPERS, 'ocr-windows.ps1'), 'ocr', path.join(call.dir, 'in.png')]);
  assert.equal(call.opts.shell, false);
  assert.equal(call.opts.windowsHide, true);
  assert.deepEqual(leftovers(root), []);
});

test('HEIC: sips mit festen Argumenten, Ergebnis ist das JPEG', async (t) => {
  const { root, spawn, tools } = setup(t, sips(JPEG));
  const out = await tools.heicToJpeg(HEIC);
  assert.ok(Buffer.from(out).equals(JPEG));
  const [call] = spawn.calls;
  assert.equal(call.file, '/usr/bin/sips');
  assert.deepEqual(call.args, ['-s', 'format', 'jpeg', path.join(call.dir, 'in.heic'), '--out', path.join(call.dir, 'out.jpg')]);
  assert.ok(call.input.equals(HEIC));
  assert.equal(call.opts.shell, false);
  assert.equal(call.opts.windowsHide, true);
  assert.deepEqual(leftovers(root), []);
});

test('Temp-Verzeichnis 0700, Dateien 0600 (POSIX)', { skip: !POSIX && 'keine POSIX-Modi unter Windows' }, async (t) => {
  const { spawn, tools } = setup(t, (call) => (call.file === '/usr/bin/sips' ? sips(JPEG)(call) : helperOk(call)));
  await tools.ocr(PNG);
  await tools.ner('Petra');
  await tools.heicToJpeg(HEIC);
  assert.deepEqual(spawn.calls.map((c) => c.modes), [
    { dir: 0o700, 'in.png': 0o600 },
    { dir: 0o700, 'in.txt': 0o600 },
    { dir: 0o700, 'in.heic': 0o600, 'out.jpg': 0o600 },
  ]);
});

test('Fehler werden abgelehnt, das Temp-Verzeichnis ist danach weg', async (t) => {
  const cases = [
    ['{error} vom Helper', answer({ error: 'Vision-Fehler' }), /^Error: Vision-Fehler$/],
    ['Exit-Code ungleich 0', ({ child }) => { child.err('execution error: kaputt (-2700)\n'); child.exit(1); }, /kaputt/],
    ['Exit-Code ohne stderr', ({ child }) => child.exit(3), /Fehlercode 3/],
    ['kein JSON', ({ child }) => { child.out('Hallo'); child.exit(0); }, /Unerwartete Antwort/],
    ['JSON ohne lines', answer({ ents: [] }), /Unerwartete Antwort/],
    ['JSON-Array', answer([1, 2]), /Unerwartete Antwort/],
    ['Programm fehlt', ({ child }) => child.emit('error', Object.assign(new Error('spawn /usr/bin/osascript ENOENT'), { code: 'ENOENT' })), /ENOENT/],
  ];
  for (const [name, behave, re] of cases) {
    const { root, tools } = setup(t, behave);
    await assert.rejects(tools.ocr(PNG), re, name);
    assert.deepEqual(leftovers(root), [], name);
  }
  // spawn wirft selbst
  const root = tmpRoot(t);
  const tools = createTools({ platform: 'darwin', helperDir: MAC_HELPERS, tmpRoot: root, spawn: () => { throw new Error('EAGAIN'); } });
  await assert.rejects(tools.ocr(PNG), /EAGAIN/);
  assert.deepEqual(leftovers(root), []);
  // NER ohne ents, HEIC ohne JPEG-Ergebnis oder mit Fehler von sips
  const ner = setup(t, answer({ lines: [] }));
  await assert.rejects(ner.tools.ner('Petra'), /Unerwartete Antwort/);
  for (const behave of [sips(PNG), sips(Buffer.alloc(0)), ({ child }) => { child.err('Error: Cannot do that'); child.exit(13); }]) {
    const h = setup(t, behave);
    await assert.rejects(h.tools.heicToJpeg(HEIC), /HEIC konnte nicht umgewandelt werden|Cannot do that/);
    assert.deepEqual(leftovers(h.root), []);
  }
  assert.deepEqual(leftovers(ner.root), []);
});

test('Antwort mit BOM und Zeilenumbruch wird gelesen (Windows PowerShell, osascript)', async (t) => {
  const { tools } = setup(t, ({ child }) => { child.out('\uFEFF' + JSON.stringify(OCR_OK).slice(0, 10)); child.out(JSON.stringify(OCR_OK).slice(10) + '\r\n'); child.exit(0); });
  assert.deepEqual(await tools.ocr(PNG), OCR_OK);
});

test('Zeitüberschreitung: Prozess wird beendet, Temp-Verzeichnis gelöscht', async (t) => {
  const { root, spawn, tools } = setup(t, hang, { timeout: 50 });
  await assert.rejects(tools.ocr(PNG), /Zeitüberschreitung/);
  assert.deepEqual(spawn.calls[0].child.signals, ['SIGKILL']);
  assert.deepEqual(leftovers(root), []);
});

test('Zu große Ausgabe: Prozess wird beendet, Aufruf abgelehnt', async (t) => {
  const { root, spawn, tools } = setup(t, ({ child }) => { child.out(Buffer.alloc(8 * MB, 0x20)); child.out(Buffer.alloc(8 * MB + 1, 0x20)); });
  await assert.rejects(tools.ocr(PNG), /zu groß/);
  assert.deepEqual(spawn.calls[0].child.signals, ['SIGKILL']);
  assert.deepEqual(leftovers(root), []);
});

test('Höchstens zwei Aufrufe gleichzeitig, der Rest wartet', async (t) => {
  const { root, spawn, tools } = setup(t, hang);
  const all = [tools.ocr(PNG), tools.ner('Petra'), tools.ocr(PNG), tools.ocr(PNG)];
  await waitFor(() => spawn.calls.length === 2, 'zwei Prozesse');
  await tick(30);
  assert.equal(spawn.calls.length, 2);
  helperOk(spawn.calls[0]);
  await waitFor(() => spawn.calls.length === 3, 'dritten Prozess');
  await tick(30);
  assert.equal(spawn.calls.length, 3);
  helperOk(spawn.calls[1]);
  helperOk(spawn.calls[2]);
  await waitFor(() => spawn.calls.length === 4, 'vierten Prozess');
  helperOk(spawn.calls[3]);
  assert.deepEqual(await Promise.all(all), [OCR_OK, NER_OK, OCR_OK, OCR_OK]);
  assert.deepEqual(leftovers(root), []);
});

test('dispose() während laufender Aufrufe: Prozesse beendet, kein schwaerzen-* bleibt, alles abgelehnt', async (t) => {
  const { root, spawn, tools } = setup(t, hang);
  const all = [tools.ocr(PNG), tools.heicToJpeg(HEIC), tools.ner('Petra')].map((p) => p.then(() => 'ok', (e) => e.message));
  await waitFor(() => spawn.calls.length === 2, 'zwei Prozesse');
  assert.equal(leftovers(root).length, 2);
  tools.dispose();
  // sofort (synchron) gelöscht, nicht erst nach dem Ende der Prozesse
  assert.deepEqual(leftovers(root), []);
  assert.deepEqual(spawn.calls.map((c) => c.child.signals), [['SIGKILL'], ['SIGKILL']]);
  assert.deepEqual(await Promise.all(all), Array(3).fill('Schwärzen wird beendet'));
  assert.equal(spawn.calls.length, 2, 'der wartende Aufruf startet keinen Prozess mehr');
  await assert.rejects(tools.ocr(PNG), /beendet/);
  assert.equal(spawn.calls.length, 2);
  assert.deepEqual(leftovers(root), []);
});

test('sweep() löscht den Altordner und alte schwaerzen-*-Verzeichnisse, frische bleiben', (t) => {
  const root = tmpRoot(t);
  const tools = createTools({ platform: 'darwin', helperDir: MAC_HELPERS, tmpRoot: root, spawn: fakeSpawn(hang) });
  const old = Date.now() / 1000 - 11 * 60;
  const dir = (name, age) => {
    const p = path.join(root, name);
    fs.mkdirSync(p);
    fs.writeFileSync(path.join(p, 'in.png'), PNG);
    if (age) fs.utimesSync(p, age, age);
    return p;
  };
  dir('schwaerzen-app'); // Altordner, auch wenn frisch
  dir('schwaerzen-alt', old);
  dir('schwaerzen-frisch');
  dir('schwaerzen-9min', Date.now() / 1000 - 9 * 60);
  dir('anderes-alt', old);
  fs.writeFileSync(path.join(root, 'schwaerzen-datei'), 'x');
  fs.utimesSync(path.join(root, 'schwaerzen-datei'), old, old);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'native-tools-ziel-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'bleibt'), 'x');
  if (POSIX) {
    fs.symlinkSync(outside, path.join(root, 'schwaerzen-link'));
    fs.lutimesSync(path.join(root, 'schwaerzen-link'), old, old);
  }
  assert.deepEqual(tools.sweep().sort(), ['schwaerzen-alt', 'schwaerzen-app']);
  const expected = ['anderes-alt', 'schwaerzen-9min', 'schwaerzen-datei', 'schwaerzen-frisch'];
  if (POSIX) expected.push('schwaerzen-link');
  assert.deepEqual(fs.readdirSync(root).sort(), expected);
  assert.ok(fs.existsSync(path.join(outside, 'bleibt')), 'Ziel eines Links bleibt unberührt');
  // fehlendes tmpRoot: kein Fehler
  assert.deepEqual(createTools({ platform: 'darwin', helperDir: MAC_HELPERS, tmpRoot: path.join(root, 'fehlt') }).sweep(), []);
});

test('isAppFrame: nur der Hauptframe des App-Fensters mit app/index.html', () => {
  // Wie Electrons loadFile: URL per url.format, Chromium normalisiert sie (hier: WHATWG-URL wie in Node)
  const loadFileUrl = (p, extra = '') => new URL(url.format({ protocol: 'file', slashes: true, pathname: p }) + extra).href;
  const event = (page, { frameUrl = loadFileUrl(page), sub = false, noFrame = false } = {}) => {
    const mainFrame = { url: frameUrl };
    const sender = { mainFrame };
    const senderFrame = noFrame ? null : sub ? { url: frameUrl } : mainFrame;
    return { e: { sender, senderFrame }, webContents: sender };
  };
  const accept = (page, platform, opts) => { const { e, webContents } = event(page, opts); return isAppFrame(e, webContents, page, platform); };

  const posix = [
    '/Applications/Schwärzen.app/Contents/Resources/app.asar/app/index.html',
    '/Users/Petra Müller/Programme/Schwärzen 100% sicher/app/index.html',
    '/Users/x/50%/a^b|c d/%%/app/index.html',
    '/Users/x/Öl & Gas #1 ?/app/index.html',
  ];
  for (const page of posix) {
    assert.equal(accept(page, 'darwin'), true, page);
    assert.equal(accept(page, 'darwin', { frameUrl: loadFileUrl(page, '?x=1#top') }), true, `${page} mit Query/Hash`);
    // Normalisierungen, die Chromium vornehmen könnte (^ und | kodiert)
    assert.equal(accept(page, 'darwin', { frameUrl: loadFileUrl(page).replace(/\^/g, '%5E').replace(/\|/g, '%7C') }), true, `${page} kodiert`);
  }
  const page = posix[1];
  const reject = [
    ['fremder Pfad', { frameUrl: loadFileUrl('/tmp/evil/app/index.html') }],
    ['anderer Pfad im App-Ordner', { frameUrl: loadFileUrl(page.replace('index.html', 'vendor/x.html')) }],
    ['Groß-/Kleinschreibung auf POSIX', { frameUrl: loadFileUrl(page.toLowerCase()) }],
    ['http', { frameUrl: 'https://example.com/app/index.html' }],
    ['data', { frameUrl: 'data:text/html,<p>x' }],
    ['fremder Host', { frameUrl: 'file://server' + new URL(loadFileUrl(page)).pathname }],
    ['kaputte URL', { frameUrl: 'nicht eine url' }],
    ['Unterframe', { sub: true }],
    ['senderFrame fehlt', { noFrame: true }],
  ];
  for (const [name, opts] of reject) assert.equal(accept(page, 'darwin', opts), false, name);
  // anderes Fenster, kein Fenster, kaputtes Event
  const { e, webContents } = event(page);
  assert.equal(isAppFrame(e, { mainFrame: e.sender.mainFrame }, page, 'darwin'), false);
  assert.equal(isAppFrame(e, null, page, 'darwin'), false);
  assert.equal(isAppFrame({ sender: webContents }, webContents, page, 'darwin'), false);
  assert.equal(isAppFrame(undefined, webContents, page, 'darwin'), false);
  const throwing = { sender: webContents, get senderFrame() { throw new Error('Object has been destroyed'); } };
  assert.equal(isAppFrame(throwing, webContents, page, 'darwin'), false);

  // Windows: Laufwerk und Pfad ohne Groß-/Kleinschreibung, Rückstriche wie bei path.resolve
  const winPage = 'C:\\Users\\Petra Müller\\AppData\\Local\\Programs\\Schwärzen 100% ^\\resources\\app.asar\\app\\index.html';
  assert.equal(accept(winPage, 'win32'), true);
  assert.equal(accept(winPage, 'win32', { frameUrl: loadFileUrl(winPage.replace('C:', 'c:').replace('Users', 'USERS')) }), true);
  assert.equal(accept(winPage, 'win32', { frameUrl: loadFileUrl(winPage, '#x') }), true);
  assert.equal(accept(winPage, 'win32', { frameUrl: loadFileUrl('C:\\Temp\\app\\index.html') }), false);
  assert.equal(accept(winPage, 'win32', { frameUrl: loadFileUrl('D' + winPage.slice(1)) }), false);
  assert.equal(accept(winPage, 'win32', { frameUrl: 'file://server/share/app/index.html' }), false);
  assert.equal(accept(winPage, 'win32', { sub: true }), false);
});

// ---------- Integration mit den echten Systemwerkzeugen (SCHWAERZEN_NATIVE_TESTS=1) ----------
const skipNative = (platform) => (!NATIVE ? 'nur mit SCHWAERZEN_NATIVE_TESTS=1' : process.platform !== platform && `nur auf ${platform}`);
const assertOcr = (r) => {
  assert.ok(r.lines.length >= 3, `erwartet mindestens 3 Zeilen, erkannt: ${JSON.stringify(r.lines.map((l) => l.t))}`);
  assert.ok(r.lines.some((l) => l.t.includes('Petra')), `Petra nicht erkannt: ${JSON.stringify(r.lines.map((l) => l.t))}`);
  assert.ok(r.lines[0].w.length >= 2 && r.lines[0].w[0].length === 6, 'Wortkästen fehlen');
};

// Welche Tag-Schemes meldet NaturalLanguage auf diesem Mac für Wörter auf Deutsch und Englisch
// (NLTagger.availableTagSchemesForUnit:language:)? Fehlen die Assets eines Modells, fehlt sein Scheme in der Liste.
// Nur Abfrage: Einen Asset-Status ohne Laden gibt es nicht (requestAssetsForLanguage lädt nach) – weder App noch Test
// laden Assets herunter.
const NL_SCHEMES_JXA = "ObjC.import('Foundation');ObjC.import('NaturalLanguage');function run(){"
  + 'const s=(l)=>ObjC.deepUnwrap($.NLTagger.availableTagSchemesForUnitLanguage($.NLTokenUnitWord,l))||[];'
  + 'return JSON.stringify({os:ObjC.unwrap($.NSProcessInfo.processInfo.operatingSystemVersionString),de:s($.NLLanguageGerman),en:s($.NLLanguageEnglish)})}';
function macNlSchemes() {
  try {
    return JSON.parse(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', NL_SCHEMES_JXA],
      { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (e) {
    // Die Ursache steht im stderr von osascript; e.message beginnt nur mit der Kommandozeile.
    const stderr = String((e && e.stderr) || '').split('\n').map((l) => l.trim()).find(Boolean);
    return { os: `Darwin ${os.release()}`, error: stderr || String((e && e.message) || e).split('\n')[0] };
  }
}
const describeNl = (nl) => `macOS ${nl.os}; Tag-Schemes für Wörter – `
  + (nl.error ? `Abfrage gescheitert: ${nl.error}` : ['de', 'en'].map((l) => `${l}: ${(nl[l] || []).join(', ') || '(keine)'}`).join('; '));

// NER mit den echten Werkzeugen: Diagnose (macOS-Version, Schemes für de/en) steht immer im Test-Log. Treffer → bestanden.
// Ohne Treffer gilt der Test nur dann als übersprungen, wenn macOS für Deutsch Schemes meldet (TokenType), NameType aber
// nicht (wie „Keine Windows-Texterkennung“). Meldet es NameType, liefert die Abfrage gar nichts (z. B. Konstante nicht
// gebrückt) oder scheitert sie, bleibt er rot.
// `querySchemes` ist austauschbar, damit sich die Entscheidung ohne echte Abfrage prüfen lässt.
async function nerIntegration(t, tools, querySchemes) {
  const nl = querySchemes();
  const info = describeNl(nl);
  t.diagnostic(info);
  const r = await tools.ner('Sehr geehrte Frau Petra Müller, Thomas Krüger von der Stadtwerke Köln GmbH hat angerufen.');
  t.diagnostic(`Treffer: ${JSON.stringify(r.ents)}`);
  if (r.ents.length >= 1) return;
  if (!nl.error && Array.isArray(nl.de) && nl.de.includes('TokenType') && !nl.de.includes('NameType')) {
    t.skip(`Keine Namenserkennung für Deutsch auf diesem Mac (NameType nicht verfügbar) – ${info}`);
    return;
  }
  assert.fail(`keine Treffer – ${info}`);
}

test('NER-Integration: übersprungen nur, wenn macOS NameType für Deutsch nicht meldet', async (t) => {
  const OS = 'Version 26.1 (Build 25B78)';
  const ALL = ['Language', 'Script', 'TokenType', 'NameType', 'LexicalClass', 'NameTypeOrLexicalClass', 'Lemma'];
  const BASIC = ['Language', 'Script', 'TokenType'];
  // Attrappe für den Testkontext: zeichnet Diagnose und Überspringen auf
  const check = async (behave, nl) => {
    const { tools } = setup(t, behave);
    const ctx = { log: [], skipped: null, diagnostic(m) { this.log.push(m); }, skip(m) { this.skipped = m; } };
    await nerIntegration(ctx, tools, () => nl);
    return ctx;
  };
  const hits = answer(NER_OK);
  const none = answer({ ents: [] });

  // Treffer: bestanden, Diagnose mit macOS-Version und Schemes für de und en
  let ctx = await check(hits, { os: OS, de: ALL, en: ALL });
  assert.equal(ctx.skipped, null);
  assert.equal(ctx.log[0], `macOS ${OS}; Tag-Schemes für Wörter – de: ${ALL.join(', ')}; en: ${ALL.join(', ')}`);
  assert.equal(ctx.log[1], `Treffer: ${JSON.stringify(NER_OK.ents)}`);
  // Treffer zählen auch, wenn NameType nicht gemeldet wird
  assert.equal((await check(hits, { os: OS, de: [], en: [] })).skipped, null);

  // Deutsch mit Schemes, aber ohne NameType, keine Treffer: übersprungen mit Version und Schemes
  ctx = await check(none, { os: OS, de: BASIC, en: ALL });
  assert.equal(ctx.skipped, `Keine Namenserkennung für Deutsch auf diesem Mac (NameType nicht verfügbar) – macOS ${OS}; Tag-Schemes für Wörter – de: ${BASIC.join(', ')}; en: ${ALL.join(', ')}`);
  assert.deepEqual(ctx.log, [`macOS ${OS}; Tag-Schemes für Wörter – de: ${BASIC.join(', ')}; en: ${ALL.join(', ')}`, 'Treffer: []']);

  // Abfrage liefert gar keine Schemes (z. B. Sprachkonstante nicht gebrückt): kein Nachweis für ein fehlendes Modell, also rot
  await assert.rejects(check(none, { os: OS, de: [], en: [] }), /keine Treffer – macOS Version 26\.1 .*de: \(keine\)/);

  // NameType für Deutsch gemeldet und trotzdem keine Treffer: rot
  await assert.rejects(check(none, { os: OS, de: ALL, en: BASIC }), /keine Treffer – macOS Version 26\.1 .*de: .*NameType/);
  // Abfrage gescheitert: kein Nachweis, also rot
  await assert.rejects(check(none, { os: 'Darwin 25.1.0', error: 'execution error: kaputt (-2700)' }), /keine Treffer – macOS Darwin 25\.1\.0; .*Abfrage gescheitert: execution error/);
  // Fehler vom Helper: rot, auch ohne NameType
  await assert.rejects(check(answer({ error: 'NaturalLanguage-Fehler' }), { os: OS, de: [], en: [] }), /NaturalLanguage-Fehler/);
});

test('Integration macOS: Texterkennung, Namenserkennung, HEIC', { skip: skipNative('darwin') }, async (t) => {
  const root = tmpRoot(t);
  const tools = createTools({ platform: 'darwin', helperDir: SCRIPTS, tmpRoot: root });
  t.after(() => tools.dispose());

  await t.test('ocr mit Fixture', async () => {
    assertOcr(await tools.ocr(fs.readFileSync(FIXTURE)));
  });
  await t.test('ner', (st) => nerIntegration(st, tools, macNlSchemes));
  await t.test('heicToJpeg mit per sips erzeugtem HEIC', async (st) => {
    const work = tmpRoot(st);
    const heic = path.join(work, 'probe.heic');
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', FIXTURE, '--out', heic], { stdio: 'ignore' });
    const jpg = await tools.heicToJpeg(fs.readFileSync(heic));
    assert.deepEqual([...jpg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    // das Ergebnis (ein JPEG) wird nicht als HEIC angenommen
    await assert.rejects(tools.heicToJpeg(jpg), /Keine HEIC/);
  });
  assert.deepEqual(leftovers(root), []);
});

test('Integration Windows: Texterkennung', { skip: skipNative('win32') }, async (t) => {
  const root = tmpRoot(t);
  const tools = createTools({ platform: 'win32', helperDir: SCRIPTS, tmpRoot: root });
  t.after(() => tools.dispose());
  let r;
  try {
    r = await tools.ocr(fs.readFileSync(FIXTURE));
  } catch (e) {
    // wie scripts/test-ocr-windows.ps1: ohne installierte Windows-Texterkennung übersprungen
    if (!/Keine Windows-Texterkennung/.test(e.message)) throw e;
    t.skip(e.message);
  }
  if (r) assertOcr(r);
  assert.deepEqual(leftovers(root), []);
});
