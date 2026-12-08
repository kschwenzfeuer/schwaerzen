// Selbsttest der ausgelieferten App: `Schwärzen --selftest=<ergebnisdatei>` startet die App wie sonst und prüft nach dem
// Laden der Seite (did-finish-load) mit festen Prüfungen: Brücke und Sandbox, Texterkennung (unter macOS auch
// Namenserkennung und Ablehnung falscher HEIC-Bytes) mit den Helpern aus dem Paket, pdf.js mit Worker, Netzwerksperre,
// abgelehnte Berechtigungen, kein window.open, keine fremde Datei als Bild, keine Navigation, kein eingeschleustes
// Inline-Skript (CSP) und Temp-Ordner. Ergebnis als JSON (jede Prüfung ok, fail oder skip), dann app.exit(0) bzw.
// app.exit(1) bei einem fail.
// Läuft im Build an der gepackten App (release.yml, Jobs mac und windows). Kein Netzwerkzugriff außer dem absichtlich
// blockierten Versuch. Lädt electron nicht selbst (bekommt app und BrowserWindow übergeben), damit sich das Modul mit
// `node --test` prüfen lässt (test/selftest.test.js).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');

const SWITCH = '--selftest=';
const TIMEOUT = 300 * 1000;
const CHECK_TIMEOUT = 90 * 1000;
const PREFIX = 'schwaerzen-';
const BRIDGE_KEYS = ['platform', 'ocr', 'ner', 'heicToJpeg', 'save', 'menu', 'onMenu'];
const NER_TEXT = 'Sehr geehrte Frau Petra Müller, Thomas Krüger von der Stadtwerke Köln GmbH hat angerufen.';
const OCR_LINES = ['Sehr geehrte Frau Petra Müller,', 'Ihre Kundennummer 4471-208-93.', 'Thomas Krüger, Stadtwerke Köln GmbH'];
// .invalid löst nie auf: Ohne Sperre scheitert der Versuch an DNS (ERR_NAME_NOT_RESOLVED), mit Sperre vorher.
const BLOCKED_URL = 'http://example.invalid/';
const BLOCKED = 'ERR_BLOCKED_BY_CLIENT';
// Mit setPermissionCheckHandler(() => false) liefert jede Abfrage „denied“: In Electron 45 führen alle Wege der
// Berechtigungsprüfung (GetPermissionResultForCurrentDocument, …WithoutContext, …ForWorker, GetPermissionStatus in
// shell/browser/electron_permission_manager.cc) über CheckPermissionWithDetails zum Check-Handler. Ohne Handler kämen
// „granted“ zurück (geolocation unter macOS nur mit dem Schalter --disable-geolocation „denied“).
const PERMISSIONS = ['geolocation', 'notifications'];
// Testbild für localfile und navigation: im Temp-Ordner, Name ohne schwaerzen- (die Prüfung temp zählt solche
// Verzeichnisse), wird danach gelöscht. Ein gültiges PNG (1×1, weiß), damit onerror nur von der Sperre kommen kann:
// dieselben Bytes als data:-URL müssen laden.
const PROBE_PREFIX = 'selbsttest-probe-';
const PROBE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4//8/AAX+Av4zEpUUAAAAAElFTkSuQmCC', 'base64');
// Wartezeiten: Bild laden, will-navigate nach dem Navigationsversuch, CSP-Meldungen und error-Ereignis für die Prüfung
// inlinescript (endet früher, sobald alles da ist), Nachlauf (ein trotzdem geöffnetes Fenster, eine trotzdem begonnene
// Navigation)
const IMAGE_WAIT = 10 * 1000;
const NAVIGATION_WAIT = 5 * 1000;
const CSP_WAIT = 10 * 1000;
const SETTLE = 500;
// Prüfung inlinescript: Direktive, unter der Chromium die Verletzung je eingeschleustem Skript meldet (effectiveDirective;
// die CSP hat nur script-src, gemeldet wird trotzdem die genauere Direktive, blockedURI „inline“)
const INLINE_DIRECTIVES = { 'script-src-elem': 'Inline-<script>', 'script-src-attr': 'onerror-Attribut' };
const CHECKS = ['bridge', 'sandbox', 'ocr', 'ner', 'heic', 'pdfjs', 'network', 'permissions', 'popup', 'localfile', 'navigation',
  'inlinescript', 'temp'];

const ok = (detail) => ({ status: 'ok', detail });
const fail = (detail) => ({ status: 'fail', detail });
const skip = (detail) => ({ status: 'skip', detail });
const message = (e) => String((e && e.message) || e);

// Pfad der Ergebnisdatei aus `--selftest=<datei>`, sonst null (normaler Start).
function resultFile(argv) {
  const arg = [...argv].reverse().find((a) => typeof a === 'string' && a.startsWith(SWITCH));
  const file = arg ? arg.slice(SWITCH.length) : '';
  return file ? path.resolve(file) : null;
}

// Ein PDF mit einer Seite und dem Text „Petra Mueller“ (Helvetica), Querverweistabelle mit echten Offsets.
function onePagePdf() {
  const content = 'BT /F1 24 Tf 72 760 Td (Petra Mueller) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

// ---------- Namenserkennung: dieselbe Regel wie im Integrationstest (test/native-tools.test.js) ----------
// Welche Tag-Schemes meldet NaturalLanguage für Wörter auf Deutsch und Englisch (NLTagger.availableTagSchemesForUnit:
// language:)? Fehlen die Assets eines Modells, fehlt sein Scheme. Nur Abfrage, im Main-Prozess: Assets werden nie
// nachgeladen (requestAssetsForLanguage lädt herunter).
const NL_SCHEMES_JXA = "ObjC.import('Foundation');ObjC.import('NaturalLanguage');function run(){"
  + 'const s=(l)=>ObjC.deepUnwrap($.NLTagger.availableTagSchemesForUnitLanguage($.NLTokenUnitWord,l))||[];'
  + 'return JSON.stringify({os:ObjC.unwrap($.NSProcessInfo.processInfo.operatingSystemVersionString),de:s($.NLLanguageGerman),en:s($.NLLanguageEnglish)})}';
function nlSchemes() {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', NL_SCHEMES_JXA], { encoding: 'utf8', timeout: 30000, windowsHide: true },
      (err, stdout, stderr) => {
        if (!err) {
          try { return resolve(JSON.parse(stdout)); } catch (e) { err = e; }
        }
        // Die Ursache steht im stderr von osascript; err.message beginnt nur mit der Kommandozeile.
        const line = String(stderr || '').split('\n').map((l) => l.trim()).find(Boolean);
        resolve({ os: `Darwin ${os.release()}`, error: line || message(err).split('\n')[0] });
      });
  });
}
const describeNl = (nl) => `macOS ${nl.os}; Tag-Schemes für Wörter – `
  + (nl.error ? `Abfrage gescheitert: ${nl.error}` : ['de', 'en'].map((l) => `${l}: ${(nl[l] || []).join(', ') || '(keine)'}`).join('; '));

// Treffer → ok. Ohne Treffer nur dann skip, wenn macOS für Deutsch Schemes meldet (TokenType), NameType aber nicht;
// meldet es NameType, gar keine Schemes oder scheitert die Abfrage → fail. Die Diagnose steht immer in detail.
function nerVerdict(hits, nl) {
  const info = describeNl(nl);
  if (hits >= 1) return ok(`${hits} Treffer – ${info}`);
  if (!nl.error && Array.isArray(nl.de) && nl.de.includes('TokenType') && !nl.de.includes('NameType')) {
    return skip(`Keine Namenserkennung für Deutsch auf diesem Mac (NameType nicht verfügbar) – ${info}`);
  }
  return fail(`keine Treffer – ${info}`);
}

// ---------- Auswertung (ohne electron, getestet in test/selftest.test.js) ----------
function evalBridge(r, platform) {
  if (!r || !Array.isArray(r.keys)) return fail('window.__native fehlt');
  const problems = [];
  if ([...r.keys].sort().join() !== [...BRIDGE_KEYS].sort().join()) problems.push(`Schlüssel ${r.keys.join(', ')}, erwartet ${BRIDGE_KEYS.join(', ')}`);
  if (r.require !== 'undefined') problems.push(`typeof require ist ${r.require}`);
  if (r.process !== 'undefined') problems.push(`typeof process ist ${r.process}`);
  if (r.platform !== platform) problems.push(`platform() ist ${r.platform}, erwartet ${platform}`);
  return problems.length ? fail(problems.join('; ')) : ok(`Schlüssel ${r.keys.join(', ')}; require und process undefined`);
}

// Der Renderer des App-Fensters muss laut app.getAppMetrics() sandboxed sein; dazu sandbox: true in den Einstellungen,
// mit denen das Fenster wirklich erzeugt wurde (webPreferences aus webContents.getLastWebPreferences()), und
// app.enableSandbox() (das allein würde ein sandbox: false im Fenster überdecken).
function evalSandbox({ pid, metrics, webPreferences, enableSandbox }) {
  const renderer = (metrics || []).find((m) => m.pid === pid);
  const problems = [];
  if (!renderer) problems.push(`Renderer (pid ${pid}) fehlt in app.getAppMetrics()`);
  else if (renderer.sandboxed !== true) problems.push(`Renderer (pid ${pid}, ${renderer.type}) nicht sandboxed (${renderer.sandboxed})`);
  if (!webPreferences || webPreferences.sandbox !== true) problems.push(`webPreferences.sandbox ist ${webPreferences && webPreferences.sandbox}`);
  if (!enableSandbox) problems.push('app.enableSandbox() nicht aufgerufen');
  return problems.length ? fail(problems.join('; ')) : ok(`Renderer (pid ${pid}, ${renderer.type}) sandboxed; sandbox: true; app.enableSandbox()`);
}

function evalOcr(r, platform) {
  if (r && r.error) {
    // wie im Integrationstest: ohne installierte Windows-Texterkennung übersprungen
    if (platform === 'win32' && /Keine Windows-Texterkennung/.test(r.error)) return skip(r.error);
    return fail(r.error);
  }
  const lines = (r && r.lines) || [];
  if (lines.length >= OCR_LINES.length && lines.some((t) => t.includes('Petra'))) return ok(`${lines.length} von ${OCR_LINES.length} Zeilen: ${JSON.stringify(lines)}`);
  return fail(`erwartet ${OCR_LINES.length} Zeilen mit „Petra“, erkannt: ${JSON.stringify(lines)}`);
}

function evalHeic(r) {
  if (r && r.error) return /Keine HEIC/.test(r.error) ? ok(`abgelehnt: ${r.error}`) : fail(`falscher Fehler: ${r.error}`);
  return fail(`falsche HEIC-Bytes angenommen (${JSON.stringify(r)})`);
}

function evalPdf(r) {
  if (!r || r.error) return fail(r ? r.error : 'keine Antwort');
  const problems = [];
  if (r.pages !== 1) problems.push(`${r.pages} Seiten statt 1`);
  if (!/Petra/.test(r.text || '')) problems.push(`Text „Petra“ fehlt (${JSON.stringify(r.text)})`);
  if (!(r.dark > 0)) problems.push('gerenderte Seite ist leer');
  if (r.webWorker !== true) problems.push('pdf.js läuft ohne Web Worker (Ersatz im Hauptthread)');
  return problems.length ? fail(problems.join('; ')) : ok(`1 Seite, Text ${JSON.stringify(r.text)}, gerendert mit Web Worker`);
}

function evalNetwork(err) {
  if (!err) return fail(`${BLOCKED_URL} wurde geladen`);
  return err.code === BLOCKED ? ok(`${BLOCKED_URL}: ${err.code} (Sperre)`) : fail(`${BLOCKED_URL}: ${err.code || message(err)}, erwartet ${BLOCKED}`);
}

function evalPermissions(r) {
  if (!r || typeof r !== 'object') return fail('keine Antwort');
  const states = PERMISSIONS.map((n) => `${n}: ${r[n]}`).join(', ');
  return PERMISSIONS.every((n) => r[n] === 'denied') ? ok(`navigator.permissions.query – ${states}`) : fail(`erwartet überall denied – ${states}`);
}

// window.open muss null liefern (setWindowOpenHandler → deny); kein did-create-window, kein zusätzliches Fenster.
function evalPopup({ page, created, extra }) {
  const problems = [];
  if (!Array.isArray(page) || !page.length || page.some((v) => v !== 'null')) problems.push(`window.open lieferte ${JSON.stringify(page)}, erwartet null`);
  if (created) problems.push(`${created}× did-create-window`);
  if (extra) problems.push(`${extra} zusätzliche Fenster`);
  return problems.length ? fail(problems.join('; ')) : ok(`window.open ${page.length}× null, kein neues Fenster`);
}

// Das Testbild per file:-URL muss scheitern (Netzwerksperre: nur file: unterhalb von app/), dieselben Bytes als
// data:-URL müssen laden (sonst sagt onerror nichts über die Sperre).
function evalLocalFile({ url, file, data }) {
  if (data !== 'load') return fail(`Testbild als data:-URL: ${data}, erwartet load`);
  if (file !== 'error') return fail(`${url}: ${file}, erwartet error`);
  return ok(`${url}: onerror; dieselben Bytes als data:-URL geladen`);
}

// Navigation auf eine fremde file:-URL: will-navigate kam und war schon verhindert (Handler aus main.js), die App-Seite
// ist danach dasselbe Dokument (URL und performance.timeOrigin unverändert).
function evalNavigation({ target, seen, before, after }) {
  const problems = [];
  if (!seen || !seen.length) problems.push('will-navigate kam nicht');
  else if (seen.some((s) => !s.prevented)) problems.push(`will-navigate nicht verhindert (${seen.map((s) => s.url).join(', ')})`);
  if (!before || !after || before.url !== after.url || before.timeOrigin !== after.timeOrigin) {
    problems.push(`App-Seite ersetzt (vorher ${JSON.stringify(before)}, nachher ${JSON.stringify(after)})`);
  }
  return problems.length ? fail(problems.join('; ')) : ok(`${target}: will-navigate verhindert, App-Seite unverändert`);
}

// Eingeschleustes HTML führt kein Skript aus (CSP script-src 'self' ohne 'unsafe-inline'): Das per DOM eingefügte
// Inline-<script> und das onerror-Attribut liefen nicht (beim Attribut kam das error-Ereignis, sonst wäre nichts
// geprüft), und die Seite hat beide als CSP-Verletzung gemeldet – erst das belegt, dass die CSP sie verhindert hat und
// nicht etwas anderes. Gegenprobe: jedes Skript der Seite hat src (Dateien unter app/ laufen mit 'self'), app.js ist
// dabei und ist gelaufen (#ver gesetzt).
function evalInlineScript(r) {
  if (!r || typeof r !== 'object') return fail('keine Antwort');
  if (r.error) return fail(r.error);
  const problems = [];
  if (r.script !== 'blocked') problems.push(r.script === 'ran' ? 'Inline-<script> wurde ausgeführt' : `Inline-<script>: ${r.script}`);
  if (r.attr === 'ran') problems.push('onerror-Attribut wurde ausgeführt');
  else if (r.attr !== 'blocked') problems.push(`kein error-Ereignis am Testbild, onerror-Attribut nicht geprüft (${r.attr})`);
  const violations = Array.isArray(r.violations) ? r.violations : [];
  for (const [directive, what] of Object.entries(INLINE_DIRECTIVES)) {
    if (!violations.some((v) => v && v.directive === directive && v.blocked === 'inline')) {
      problems.push(`keine CSP-Meldung ${directive} für das ${what} (gemeldet: ${JSON.stringify(violations)})`);
    }
  }
  const scripts = Array.isArray(r.scripts) ? r.scripts : [];
  if (!scripts.length || scripts.some((src) => !src)) problems.push(`Skript ohne src auf der Seite (${JSON.stringify(scripts)})`);
  if (!scripts.includes('app.js') || !r.ver) {
    problems.push(`app.js nicht gelaufen (Skripte ${JSON.stringify(scripts)}, #ver ${JSON.stringify(r.ver)})`);
  }
  return problems.length ? fail(problems.join('; '))
    : ok(`Inline-<script> und onerror-Attribut nicht ausgeführt, CSP meldet ${Object.keys(INLINE_DIRECTIVES).join(' und ')}; `
      + `Skripte der Seite: ${scripts.join(', ')}; app.js gelaufen (#ver ${JSON.stringify(r.ver)})`);
}

// Temp-Verzeichnisse der App: native-tools.js legt je Aufruf ein schwaerzen-*-Verzeichnis an (mkdtemp), ältere
// Versionen den Ordner schwaerzen-app. Nur Verzeichnisse zählen: Dateien mit dem Präfix legt die App nie an, sie stammen
// von anderen Programmen im selben Temp-Ordner (z. B. frühere Schritte im Build).
const leftoverDirs = (tmpRoot) => fs.readdirSync(tmpRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith(PREFIX)).map((d) => d.name).sort();
const evalTemp = (names, tmpRoot) => (names.length ? fail(`übrig in ${tmpRoot}: ${names.join(', ')}`) : ok(`kein ${PREFIX}*-Verzeichnis in ${tmpRoot}`));

// ---------- Im Renderer (Main World der App-Seite), per executeJavaScript; ohne Zugriff auf Variablen von hier ----------
function pageBridge() {
  const n = window.__native;
  return { keys: n ? Object.keys(n) : null, require: typeof require, process: typeof process, platform: n && typeof n.platform === 'function' ? n.platform() : null };
}
// Systemwerkzeuge wie die App: claude.use('desktop').tools (app/shim.js → preload.js → IPC → native-tools.js)
async function pageTool(tool, input) {
  const toBytes = async (canvas) => new Uint8Array(await (await new Promise((r) => canvas.toBlob(r, 'image/png'))).arrayBuffer());
  try {
    const dk = await window.claude.use('desktop');
    if (tool === 'ocr') {
      const c = document.createElement('canvas');
      c.width = 1400;
      c.height = 360;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      x.fillStyle = '#000';
      x.font = '44px Helvetica, Arial, sans-serif';
      input.forEach((line, i) => x.fillText(line, 40, 90 + 80 * i));
      const r = await dk.tools.ocr(await toBytes(c));
      return { lines: r.lines.map((l) => l.t) };
    }
    if (tool === 'ner') return { ents: (await dk.tools.ner(input)).ents };
    const out = await dk.tools.heicToJpeg(new Uint8Array(input));
    return { accepted: true, size: out && out.length };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}
async function pagePdf(pdf) {
  let worker = null;
  try {
    worker = new window.pdfjsLib.PDFWorker();
    const doc = await window.pdfjsLib.getDocument({ data: new TextEncoder().encode(pdf), isEvalSupported: false, worker }).promise;
    const page = await doc.getPage(1);
    const text = (await page.getTextContent()).items.map((i) => i.str).join(' ').trim();
    const vp = page.getViewport({ scale: 1 });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: x, viewport: vp }).promise;
    const px = x.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] < 128) dark++;
    const r = { pages: doc.numPages, text, dark, webWorker: worker.port instanceof Worker };
    await doc.destroy();
    return r;
  } catch (e) {
    return { error: String((e && e.message) || e) };
  } finally {
    if (worker) worker.destroy();
  }
}
async function pagePermissions(names) {
  const out = {};
  for (const name of names) {
    try {
      out[name] = (await navigator.permissions.query({ name })).state;
    } catch (e) {
      out[name] = `Fehler: ${String((e && e.message) || e)}`;
    }
  }
  return out;
}
// mit Nutzergeste ausgeführt (kein Popup-Blocker als Grund); ein trotzdem geöffnetes Fenster wird gleich geschlossen
function pagePopup() {
  return [location.href, 'about:blank'].map((url) => {
    try {
      const w = window.open(url, '_blank');
      if (w === null) return 'null';
      try { w.close(); } catch (_) { /* schon zu */ }
      return 'window';
    } catch (e) {
      return `Fehler: ${String((e && e.message) || e)}`;
    }
  });
}
// Bilder ohne Einfügen ins Dokument laden (die Oberfläche bleibt unverändert): load, error oder timeout je URL
function pageImages(urls, wait) {
  return Promise.all(urls.map((url) => new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve('timeout'), wait);
    img.onload = () => { clearTimeout(timer); resolve('load'); };
    img.onerror = () => { clearTimeout(timer); resolve('error'); };
    img.src = url;
  })));
}
function pageDocument() {
  return { url: location.href, timeOrigin: performance.timeOrigin };
}
function pageNavigate(url) {
  location.href = url;
  return true;
}
// HTML-Einschleusung nachgestellt: ein per DOM eingefügtes Inline-<script> (gleich wieder entfernt) und ein Bild mit
// onerror-Attribut aus innerHTML eines nicht eingefügten div (lädt trotzdem; das kaputte data:-PNG löst error aus). Beide
// würden eine Markierung setzen. Gesammelt werden die securitypolicyviolation-Meldungen (kommen per Task, daher warten:
// bis zu jeder Direktive aus `directives` eine Meldung und das error-Ereignis da sind, höchstens `wait`), dazu als
// Gegenprobe die Skripte der Seite und #ver (setzt app.js beim Start). Die Oberfläche bleibt unverändert; Markierung,
// Listener und Timer werden entfernt.
function pageInlineScript(directives, wait) {
  const key = '__selbsttestInline';
  const marks = [];
  const violations = [];
  let errorEvent = false;
  let finished = false;
  let timer = null;
  let done;
  const result = new Promise((r) => { done = r; });
  const finish = (error) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    document.removeEventListener('securitypolicyviolation', onViolation);
    delete window[key];
    if (error) {
      done(error);
      return;
    }
    const ver = document.getElementById('ver');
    done({
      script: marks.includes('script') ? 'ran' : 'blocked',
      attr: marks.includes('attr') ? 'ran' : errorEvent ? 'blocked' : 'no-error-event',
      violations,
      scripts: [...document.scripts].map((s) => s.getAttribute('src')),
      ver: ver ? ver.textContent : null,
    });
  };
  const complete = () => {
    if (errorEvent && directives.every((d) => violations.some((v) => v.directive === d && v.blocked === 'inline'))) finish();
  };
  function onViolation(e) {
    violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI, disposition: e.disposition });
    complete();
  }
  window[key] = marks;
  document.addEventListener('securitypolicyviolation', onViolation);
  timer = setTimeout(() => finish(), wait);
  try {
    const s = document.createElement('script');
    s.textContent = `window.${key}.push('script')`;
    document.head.appendChild(s);
    s.remove();
    const holder = document.createElement('div');
    holder.innerHTML = `<img src="data:image/png;base64,AA==" onerror="window.${key}.push('attr')">`;
    holder.firstChild.addEventListener('error', () => { errorEvent = true; complete(); });
  } catch (e) {
    finish({ error: String((e && e.message) || e) });
  }
  return result;
}
const inPage = (fn, ...args) => `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`;

// Legt das Testbild an (wx: nie eine vorhandene Datei), führt `run(file)` aus und löscht es danach immer.
async function withProbeFile(tmpRoot, run) {
  const file = path.join(tmpRoot, `${PROBE_PREFIX}${process.pid}-${crypto.randomBytes(6).toString('hex')}.png`);
  fs.writeFileSync(file, PROBE_PNG, { flag: 'wx' });
  try {
    return await run(file);
  } finally {
    fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 100 });
  }
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
// wartet auf `promise`, höchstens `ms`
const within = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((r) => { timer = setTimeout(r, ms); })]).finally(() => clearTimeout(timer));
};

// ---------- Ablauf ----------
// Führt die Prüfungen nacheinander aus, schreibt `file` und beendet die App (Exit-Code 0 ohne fail, sonst 1). Jede
// Prüfung hat `checkTimeout` (danach fail, die nächste läuft); nach `timeout` insgesamt oder bei einem Absturz des
// Renderers: Ergebnis mit dem, was bis dahin feststeht, Rest als fail. `querySchemes` und die Wartezeiten sind für Tests
// austauschbar.
function runSelftest({ app, BrowserWindow, win, tools, file, platform = process.platform, tmpRoot = os.tmpdir(),
  timeout = TIMEOUT, checkTimeout = CHECK_TIMEOUT, querySchemes = nlSchemes, imageWait = IMAGE_WAIT,
  navigationWait = NAVIGATION_WAIT, cspWait = CSP_WAIT, settle = SETTLE }) {
  const wc = win.webContents;
  const results = new Map();
  let finished = false;
  let limit = null;
  let done;
  const result = new Promise((r) => { done = r; });

  const finish = (abort) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    clearTimeout(limit);
    const checks = CHECKS.map((name) => ({ name, ...(results.get(name) || fail(`nicht ausgeführt${abort ? ` – ${abort}` : ''}`)) }));
    if (abort) checks.push({ name: 'selftest', ...fail(abort) });
    const passed = checks.every((c) => c.status !== 'fail');
    const report = {
      ok: passed, app: app.getVersion(), electron: process.versions.electron || null, platform, arch: process.arch,
      os: `${os.type()} ${os.release()}`, checks,
    };
    let code = passed ? 0 : 1;
    try {
      fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
    } catch (e) {
      console.error(`Selbsttest: Ergebnisdatei ${file} nicht schreibbar: ${message(e)}`);
      code = 1;
    }
    try { tools.dispose(); } catch (_) { /* beendet ohnehin */ }
    done({ code, report });
    app.exit(code);
  };
  const timer = setTimeout(() => finish(`Zeitüberschreitung nach ${Math.round(timeout / 1000)} s`), timeout);
  wc.once('render-process-gone', (_e, d) => finish(`Renderer beendet (${(d && d.reason) || 'unbekannt'}${d && d.exitCode != null ? `, Exit-Code ${d.exitCode}` : ''})`));

  const check = async (name, run) => {
    if (finished) return;
    const late = new Promise((resolve) => {
      limit = setTimeout(() => resolve(fail(`Zeitüberschreitung nach ${Math.round(checkTimeout / 1000)} s`)), checkTimeout);
    });
    let r;
    try { r = await Promise.race([Promise.resolve().then(run), late]); } catch (e) { r = fail(message(e)); } finally { clearTimeout(limit); }
    if (!finished) results.set(name, r);
  };
  const js = (fn, ...args) => wc.executeJavaScript(inPage(fn, ...args));

  const loaded = new Promise((resolve, reject) => {
    wc.once('did-finish-load', resolve);
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => { if (isMainFrame) reject(new Error(`${url}: ${desc} (${code})`)); });
  });

  (async () => {
    try {
      await loaded;
    } catch (e) {
      return finish(`App-Seite nicht geladen: ${message(e)}`);
    }
    await check('bridge', async () => evalBridge(await js(pageBridge), platform));
    // getLastWebPreferences(): die Einstellungen des Fensters selbst, nicht eine Konstante aus main.js (in Electron 45
    // vorhanden und intern genutzt, aber nicht in electron.d.ts)
    await check('sandbox', async () => evalSandbox({ pid: wc.getOSProcessId(), metrics: app.getAppMetrics(),
      webPreferences: wc.getLastWebPreferences(), enableSandbox: app.commandLine.hasSwitch('enable-sandbox') }));
    await check('ocr', async () => evalOcr(await js(pageTool, 'ocr', OCR_LINES), platform));
    if (platform === 'darwin') {
      await check('ner', async () => {
        const nl = await querySchemes();
        const r = await js(pageTool, 'ner', NER_TEXT);
        return r.error ? fail(`${r.error} – ${describeNl(nl)}`) : nerVerdict(r.ents.length, nl);
      });
      // ein umbenanntes JPEG
      await check('heic', async () => evalHeic(await js(pageTool, 'heic', [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1])));
    } else {
      results.set('ner', skip('nur unter macOS'));
      results.set('heic', skip('nur unter macOS'));
    }
    await check('pdfjs', async () => evalPdf(await js(pagePdf, onePagePdf())));
    await check('network', async () => {
      const probe = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      try {
        await probe.loadURL(BLOCKED_URL);
        return evalNetwork(null);
      } catch (e) {
        return evalNetwork(e);
      } finally {
        probe.destroy();
      }
    });
    await check('permissions', async () => evalPermissions(await js(pagePermissions, PERMISSIONS)));
    await check('popup', async () => {
      const before = new Set(BrowserWindow.getAllWindows());
      let created = 0;
      const onCreate = () => { created++; };
      wc.on('did-create-window', onCreate);
      try {
        const page = await wc.executeJavaScript(inPage(pagePopup), true);
        await delay(settle);
        return evalPopup({ page, created, extra: BrowserWindow.getAllWindows().filter((w) => !before.has(w)).length });
      } finally {
        wc.removeListener('did-create-window', onCreate);
        for (const w of BrowserWindow.getAllWindows()) if (!before.has(w) && !w.isDestroyed()) w.destroy();
      }
    });
    await check('localfile', () => withProbeFile(tmpRoot, async (probe) => {
      const url = pathToFileURL(probe).href;
      const [fromFile, fromData] = await js(pageImages, [url, `data:image/png;base64,${PROBE_PNG.toString('base64')}`], imageWait);
      return evalLocalFile({ url, file: fromFile, data: fromData });
    }));
    await check('navigation', () => withProbeFile(tmpRoot, async (probe) => {
      const target = pathToFileURL(probe).href;
      const seen = [];
      let reached;
      const attempted = new Promise((r) => { reached = r; });
      // Läuft nach dem Handler aus main.js (früher registriert) und sieht, ob er verhindert hat; verhindert sonst selbst,
      // damit die App-Seite für die übrigen Prüfungen bleibt.
      const spy = (e) => {
        seen.push({ url: e.url, prevented: e.defaultPrevented === true });
        if (!e.defaultPrevented) e.preventDefault();
        reached();
      };
      wc.on('will-navigate', spy);
      try {
        const before = await js(pageDocument);
        await js(pageNavigate, target);
        await within(attempted, navigationWait);
        await delay(settle);
        return evalNavigation({ target, seen, before, after: await js(pageDocument) });
      } finally {
        wc.removeListener('will-navigate', spy);
      }
    }));
    // executeJavaScript selbst unterliegt der CSP der Seite nicht (Electron: RequestExecuteScript in der Main World, wie
    // jede Prüfung hier); das Skript und das Attribut, die der Code einschleust, prüft Chromium dagegen wie bei der Seite.
    await check('inlinescript', async () => evalInlineScript(await js(pageInlineScript, Object.keys(INLINE_DIRECTIVES), cspWait)));
    await check('temp', async () => evalTemp(leftoverDirs(tmpRoot), tmpRoot));
    finish();
  })().catch((e) => finish(`Abbruch: ${message(e)}`));

  return result;
}

module.exports = {
  resultFile, runSelftest, onePagePdf, nlSchemes, describeNl, nerVerdict,
  evalBridge, evalSandbox, evalOcr, evalHeic, evalPdf, evalNetwork, evalPermissions, evalPopup, evalLocalFile, evalNavigation,
  evalInlineScript, evalTemp, leftoverDirs, withProbeFile,
  pageBridge, pageTool, pagePdf, pagePermissions, pagePopup, pageImages, pageDocument, pageNavigate, pageInlineScript, inPage,
  BRIDGE_KEYS, CHECKS, OCR_LINES, NER_TEXT, BLOCKED_URL, PERMISSIONS, PROBE_PREFIX, PROBE_PNG, INLINE_DIRECTIVES,
};
