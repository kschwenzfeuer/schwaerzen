// Prüft den Job `release` in .github/workflows/release.yml: node scripts/test-release-workflow.js – läuft im Build
// (Job mac, vor npm ci) und lokal vor dem Push. Braucht ruby zum Lesen des YAML, bash, sha256sum und shasum (alle auf
// macOS und dem Runner macos-26 vorhanden). Rechte für die Attestation nur im Job release, Draft-Ablauf im Schritt v
// mit einem gh-Stub (nur „release not found“ samt Gegenprobe in der Release-Liste heißt „kein Release“, jeder andere
// Fehler bricht ab), alle späteren Schritte nur ohne fertiges Release, GH_TOKEN bei jedem gh-Aufruf, SHA256SUMS samt
// Mac-Befehl aus INSTALLATION.md, actions/attest per SHA, erst Draft mit allen Assets, dann veröffentlichen. Dazu der
// Selbsttest der gepackten App in den Build-Jobs (nach dem Bauen, vor dem Upload, mit Zeitlimit; Mac-Schritt mit einer
// Attrappe der App ausgeführt; PowerShell-Skripte davor im Job windows legen kein schwaerzen-* im Temp-Ordner an) und
// Node 24 in beiden Build-Jobs. Dazu Dependabot (.github/dependabot.yml): npm und github-actions wöchentlich mit
// mindestens 7 Tagen cooldown und wenigen offenen PRs, Gruppe electron-toolchain ohne ignore, Action-Majors per ignore
// ausgeschlossen; jede Action per SHA mit voller Version als Kommentar (# vX.Y.Z, nur so zieht Dependabot den Kommentar
// mit); ein Dependabot-PR (Branch dieses Repos) löst die Build-Jobs mit Leserechten und ohne Secrets aus, release nicht.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

// `npm test` (node --test) führt alle scripts/test-*.js mit aus, auch im Job windows; dort fehlen die Werkzeuge.
if (process.platform === 'win32') {
  console.log('test-release-workflow: unter Windows übersprungen (läuft im Job mac und lokal auf dem Mac)');
  process.exit(0);
}

// Fehlt ein Werkzeug, klar abbrechen statt mit Folgefehlern (nichts nachinstallieren).
const missing = ['ruby', 'bash', 'sha256sum', 'shasum'].filter((t) => spawnSync(t, ['--version'], { stdio: 'ignore' }).error);
if (missing.length) {
  console.error(`test-release-workflow: es fehlt ${missing.join(', ')} – nötig sind ruby, bash, sha256sum und shasum`);
  process.exit(1);
}

const ROOT = path.join(__dirname, '..');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'release.yml');
const DEPENDABOT = path.join(ROOT, '.github', 'dependabot.yml');
// Gepinnter Stand von actions/attest (`git ls-remote https://github.com/actions/attest refs/tags/v4.2.2`) und die
// Eingaben laut action.yml an genau diesem Stand. Beim Aktualisieren des Pins beides neu prüfen; ein Dependabot-PR für
// actions/attest scheitert hier, bis das im PR-Branch geschehen ist (gewollt).
const ATTEST = 'actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6';
const ATTEST_VERSION = 'v4.2.2';
const ATTEST_INPUTS = ['subject-path', 'subject-digest', 'subject-name', 'subject-checksums', 'subject-version',
  'sbom-path', 'predicate-type', 'predicate', 'predicate-path', 'push-to-registry', 'create-storage-record',
  'show-summary', 'github-token'];
const ATTEST_PERMISSIONS = ['id-token', 'attestations', 'artifact-metadata'];
const IF_NEW = "steps.v.outputs.exists == 'false'";
const REPO = 'kschwenzfeuer/schwaerzen';

const TAG = 'v' + require(path.join(ROOT, 'package.json')).version;
const raw = fs.readFileSync(WORKFLOW, 'utf8');
const loadYaml = (file) => JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.load_file(ARGV[0]))', file],
  { encoding: 'utf8' }));
const wf = loadYaml(WORKFLOW);
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); };
const label = (s) => s.name || s.uses || s.id;

// gh-Stub: schreibt jeden Aufruf (Argumente mit | getrennt) nach $GH_LOG; `release view` antwortet je nach $GH_STATE
// wie gh 2.105 (nicht gefunden: stderr genau „release not found“, Exit-Code 1), `api` (Release-Liste) gibt die Tags
// aus $GH_RELEASES zeilenweise aus oder scheitert bei GH_RELEASES=error.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'schwaerzen-release-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/bash
printf '%s|' "$@" >> "$GH_LOG"; echo >> "$GH_LOG"
case "$1 $2" in
  'release view')
    case "$GH_STATE" in
      none) echo 'release not found' >&2; exit 1 ;;
      draft) echo true ;;
      published) echo false ;;
      error) echo 'HTTP 502: Bad Gateway (https://api.github.com/graphql)' >&2; exit 1 ;;
      auth) echo 'To get started with GitHub CLI, please run:  gh auth login' >&2; exit 4 ;;
      *) echo "$GH_STATE" ;;
    esac ;;
  'api '*)
    if [ "$GH_RELEASES" = error ]; then echo 'gh: Server Error (HTTP 502)' >&2; exit 1; fi
    for t in $GH_RELEASES; do echo "$t"; done ;;
  'release delete'|'release create'|'release edit') exit 0 ;;
  *) echo "gh-Stub: unerwarteter Aufruf $*" >&2; exit 2 ;;
esac
`, { mode: 0o755 });

// Führt ein run-Skript aus wie GitHub Actions ohne `shell:` auf Linux (bash -e), mit dem gh-Stub vorne im PATH.
let runs = 0;
function runStep(script, cwd, env = {}) {
  const n = ++runs;
  const file = path.join(tmp, `step-${n}.sh`);
  const output = path.join(tmp, `output-${n}`);
  const log = path.join(tmp, `gh-${n}.log`);
  fs.writeFileSync(file, script);
  fs.writeFileSync(output, '');
  fs.writeFileSync(log, '');
  const r = spawnSync('bash', ['-e', file], {
    cwd, encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, GH_TOKEN: '', GITHUB_OUTPUT: output,
      GH_LOG: log, GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567', ...env },
  });
  const outputs = Object.fromEntries(fs.readFileSync(output, 'utf8').split('\n').filter(Boolean)
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => l.split('|').slice(0, -1));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, outputs, calls };
}

// Rechte: oben nur Lesen; id-token, attestations, artifact-metadata nur im Job release; keine Attestation in Build-Jobs.
check(JSON.stringify(wf.permissions) === '{"contents":"read"}', 'oben darf nur `permissions: contents: read` stehen');
for (const [name, job] of Object.entries(wf.jobs)) {
  const perms = job.permissions || {};
  for (const p of ATTEST_PERMISSIONS) {
    if (name === 'release') check(perms[p] === 'write', `Job release: \`${p}: write\` fehlt`);
    else check(!(p in perms), `Job ${name}: \`${p}\` gehört nur in den Job release`);
  }
  if (name !== 'release') {
    check(perms.contents === 'read', `Job ${name}: nur \`contents: read\``);
    check(!(job.steps || []).some((s) => /^actions\/attest/.test(s.uses || '')), `Job ${name}: keine Attestation in Build-Jobs`);
  }
  // Jeder Schritt, der gh aufruft, bekommt das Token über env (gh liest GH_TOKEN, sonst scheitert er auf dem Runner).
  for (const s of job.steps || []) {
    if (/(^|[\s;&|(!])gh\s/m.test(s.run || '')) {
      check(s.env && s.env.GH_TOKEN === '${{ github.token }}', `Job ${name}, Schritt „${label(s)}“: ruft gh auf, \`env: GH_TOKEN: \${{ github.token }}\` fehlt`);
    }
  }
}

// Node in den Build-Jobs: genau ein actions/setup-node mit node-version 24 (Electron 45 verlangt Node ≥ 22.12).
for (const job of ['mac', 'windows']) {
  const setup = ((wf.jobs[job] && wf.jobs[job].steps) || []).filter((s) => /^actions\/setup-node@/.test(s.uses || ''));
  const versions = setup.map((s) => String((s.with || {})['node-version']));
  check(versions.length === 1 && versions[0] === '24', `Job ${job}: actions/setup-node mit node-version: 24 erwartet (${versions.join(', ') || 'fehlt'})`);
}

// Dieser Test läuft im Build-Job mac vor npm ci, damit jede Änderung an release.yml im PR auffällt.
const macSteps = (wf.jobs.mac && wf.jobs.mac.steps) || [];
const itest = macSteps.findIndex((s) => (s.run || '').trim() === 'node scripts/test-release-workflow.js');
const inpm = macSteps.findIndex((s) => /^npm ci\b/.test((s.run || '').trim()));
check(itest >= 0 && inpm > itest, 'Job mac: Schritt `node scripts/test-release-workflow.js` vor `npm ci` fehlt');

// Selbsttest der gepackten App (selftest.js) in beiden Build-Jobs: nach dem Bauen, vor actions/upload-artifact, mit
// Zeitlimit, nicht abschaltbar; der Upload läuft nur nach einem bestandenen Selbsttest (kein `if:`).
function selftestStep(job, build) {
  const st = (wf.jobs[job] && wf.jobs[job].steps) || [];
  const ib = st.findIndex((s) => (s.run || '').trim() === build);
  const is = st.findIndex((s) => /--selftest=/.test(s.run || ''));
  const iu = st.findIndex((s) => /^actions\/upload-artifact@/.test(s.uses || ''));
  check(ib >= 0 && is > ib && iu > is, `Job ${job}: Selbsttest-Schritt (--selftest=) nach \`${build}\` und vor actions/upload-artifact fehlt`);
  const step = st[is] || {};
  const minutes = step['timeout-minutes'];
  check(Number.isInteger(minutes) && minutes > 5 && minutes <= 10, `Job ${job}: Selbsttest braucht timeout-minutes über 5 (selftest.js: 300 s) und höchstens 10 (${minutes})`);
  check(!('if' in step) && !step['continue-on-error'], `Job ${job}: Selbsttest ohne if und ohne continue-on-error`);
  check(iu < 0 || !('if' in st[iu]), `Job ${job}: actions/upload-artifact ohne if (nur nach bestandenem Selbsttest)`);
  return step;
}

// Mac: der Schritt mit einer Attrappe der App unter dist/mac-universal/*.app/Contents/MacOS/, die wie selftest.js die
// Ergebnisdatei aus --selftest=<datei> schreibt (oder nicht) und mit dem gewünschten Exit-Code endet.
const macSelftest = selftestStep('mac', 'npm run dist');
if (macSelftest.run) {
  let n = 0;
  const fakeRun = ({ rc, writes = true, app = true }) => {
    const dir = path.join(tmp, `selbsttest-${++n}`);
    const macos = path.join(dir, 'dist', 'mac-universal', 'Schwärzen.app', 'Contents', 'MacOS');
    fs.mkdirSync(macos, { recursive: true });
    fs.mkdirSync(path.join(dir, 'runner-temp'));
    if (app) {
      fs.writeFileSync(path.join(macos, 'Schwärzen'), `#!/bin/bash
printf '%s\n' "$@" > "$(dirname "$0")/../../../../args"
${writes ? `printf '{"ok":%s,"checks":[]}\n' ${rc === 0} > "\${1#--selftest=}"` : ''}
exit ${rc}
`, { mode: 0o755 });
    }
    const r = runStep(macSelftest.run, dir, { RUNNER_TEMP: path.join(dir, 'runner-temp') });
    const argsFile = path.join(dir, 'dist', 'args');
    r.args = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').split('\n').filter(Boolean) : [];
    r.result = path.join(dir, 'runner-temp', 'selbsttest-mac.json');
    return r;
  };
  let r = fakeRun({ rc: 0 });
  check(r.status === 0, `Job mac, Selbsttest: bestanden muss der Schritt grün sein (${r.stdout}${r.stderr})`);
  check(JSON.stringify(r.args) === JSON.stringify([`--selftest=${r.result}`]), `Job mac, Selbsttest: erwartet genau --selftest=$RUNNER_TEMP/selbsttest-mac.json (${JSON.stringify(r.args)})`);
  check(r.stdout.includes('{"ok":true,"checks":[]}'), 'Job mac, Selbsttest: Ergebnisdatei muss im Log stehen');
  r = fakeRun({ rc: 1 });
  check(r.status !== 0 && r.stdout.includes('{"ok":false,"checks":[]}') && /::error::/.test(r.stdout), `Job mac, Selbsttest: Exit-Code 1 muss den Schritt mit Ergebnis im Log und ::error:: scheitern lassen (${r.status})`);
  r = fakeRun({ rc: 0, writes: false });
  check(r.status !== 0 && /::error::/.test(r.stdout), 'Job mac, Selbsttest: ohne Ergebnisdatei muss der Schritt scheitern');
  r = fakeRun({ rc: 0, app: false });
  check(r.status !== 0, 'Job mac, Selbsttest: ohne App muss der Schritt scheitern');
}

// Windows (pwsh, läuft nur auf windows-latest): Aufbau des Schritts.
const winSelftest = selftestStep('windows', 'npm run dist:win');
check(winSelftest.shell === 'pwsh', 'Job windows, Selbsttest: shell: pwsh');
for (const [re, what] of [
  [/Copy-Item -Recurse -LiteralPath dist\/win-unpacked -Destination \$dir/, 'dist/win-unpacked in einen eigenen Ordner kopieren'],
  [/\$dir = Join-Path \$env:RUNNER_TEMP "Schw\$\(\[char\]0xE4\)rzen /, 'Ordner mit Umlaut'],
  [/Start-Process -FilePath [^\n]*"--selftest=`"\$result`"" -Wait -PassThru/, 'Start-Process … --selftest=<datei> -Wait -PassThru'],
  [/\$code = \$p\.ExitCode/, 'ExitCode prüfen'],
  [/Get-Content -LiteralPath \$result/, 'Ergebnisdatei ausgeben'],
  [/if \(\$code -ne 0\) \{[^\n]*exit 1 \}/, 'bei Exit-Code ungleich 0 abbrechen'],
]) check(re.test(winSelftest.run || ''), `Job windows, Selbsttest: ${what} fehlt`);

// Der Selbsttest meldet übrig gebliebene schwaerzen-*-Verzeichnisse im Temp-Ordner (Prüfung temp); Schritte davor
// laufen im selben Temp-Ordner. PowerShell-Skripte, die im Job windows vorher laufen, verwenden das Präfix nicht, und
// scripts/test-ocr-windows.ps1 löscht sein Test-PNG im finally.
const winSteps = wf.jobs.windows.steps || [];
const iWinSelftest = winSteps.findIndex((s) => /--selftest=/.test(s.run || ''));
const psBefore = winSteps.slice(0, Math.max(iWinSelftest, 0)).flatMap((s) => (s.run || '').match(/scripts\/[\w.-]+\.ps1/g) || []);
check(psBefore.includes('scripts/test-ocr-windows.ps1'), 'Job windows: scripts/test-ocr-windows.ps1 vor dem Selbsttest erwartet');
for (const rel of psBefore) {
  check(!/schwaerzen-/i.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')), `${rel}: läuft im Job windows vor dem Selbsttest und darf kein schwaerzen-* im Temp-Ordner anlegen`);
}
const ocrTest = fs.readFileSync(path.join(ROOT, 'scripts', 'test-ocr-windows.ps1'), 'utf8');
check(/^\$png = Join-Path \$env:TEMP '[^']+\.png'$/m.test(ocrTest) && /^try \{$[\s\S]*\$bmp\.Save\(\$png[\s\S]*^\} finally \{\n {2}Remove-Item -LiteralPath \$png -ErrorAction SilentlyContinue\n\}$/m.test(ocrTest),
  'scripts/test-ocr-windows.ps1: Test-PNG in try anlegen und im finally mit Remove-Item löschen');

const rel = wf.jobs.release;
const steps = rel.steps || [];
check(rel.concurrency && rel.concurrency['cancel-in-progress'] === false, 'Job release: concurrency ohne cancel-in-progress fehlt');
const iv = steps.findIndex((s) => s.id === 'v');
check(iv >= 0, 'Job release: Schritt mit `id: v` fehlt');
for (const s of steps.slice(iv + 1)) check(s.if === IF_NEW, `Schritt „${label(s)}“: \`if: ${IF_NEW}\` fehlt`);
for (const s of steps) check(!/\$\{\{/.test(s.run || ''), `Schritt „${label(s)}“: keine \${{ }} im run-Skript, Werte über env`);

// Schritt v: kein Release, Draft aus abgebrochenem Lauf, veröffentlichtes Release, Fehler, unerwartete Antwort.
if (iv >= 0) {
  const v = steps[iv].run;
  const view = ['release', 'view', TAG, '--json', 'isDraft', '-q', '.isDraft'];
  const list = ['api', '--paginate', 'repos/{owner}/{repo}/releases?per_page=100', '--jq', '.[].tag_name'];
  const isDelete = (c) => c[0] === 'release' && c[1] === 'delete';
  const noOutputs = (r) => Object.keys(r.outputs).length === 0;
  let r = runStep(v, ROOT, { GH_STATE: 'none', GH_RELEASES: `v0.0.1 ${TAG}-rc.1` });
  check(r.status === 0 && r.outputs.tag === TAG && r.outputs.exists === 'false', `v ohne Release: erwartet tag=${TAG}, exists=false (${JSON.stringify(r.outputs)} ${r.stderr})`);
  check(JSON.stringify(r.calls) === JSON.stringify([view, list]), `v ohne Release: nur gh ${view.join(' ')} und gh ${list.join(' ')} (${JSON.stringify(r.calls)})`);
  // „release not found“, aber der Tag steht in der Release-Liste (gh 2.105 bei einer gescheiterten Teilabfrage),
  // oder die Liste ist nicht abrufbar: abbrechen, keine Outputs, also auch keine Attestation.
  r = runStep(v, ROOT, { GH_STATE: 'none', GH_RELEASES: `v0.0.1 ${TAG}` });
  check(r.status !== 0 && noOutputs(r) && !r.calls.some(isDelete), `v: „release not found“, aber ${TAG} in der Release-Liste – Schritt muss ohne Outputs scheitern (${JSON.stringify(r.outputs)})`);
  r = runStep(v, ROOT, { GH_STATE: 'none', GH_RELEASES: 'error' });
  check(r.status !== 0 && noOutputs(r), `v: „release not found“, Release-Liste nicht abrufbar – Schritt muss ohne Outputs scheitern (${JSON.stringify(r.outputs)})`);
  // Sonstige Fehler (Netz, 5xx, Rate-Limit, Anmeldung) sind kein „nicht gefunden“: abbrechen, keine Outputs.
  for (const state of ['error', 'auth']) {
    r = runStep(v, ROOT, { GH_STATE: state });
    check(r.status !== 0 && noOutputs(r), `v bei sonstigem gh-Fehler (${state}): Schritt muss ohne Outputs scheitern (${JSON.stringify(r.outputs)})`);
    check(JSON.stringify(r.calls) === JSON.stringify([view]), `v bei sonstigem gh-Fehler (${state}): nach gh release view nichts mehr aufrufen (${JSON.stringify(r.calls)})`);
    check(/::error::/.test(r.stdout), `v bei sonstigem gh-Fehler (${state}): klare Fehlermeldung (::error::) fehlt`);
  }
  r = runStep(v, ROOT, { GH_STATE: 'draft' });
  check(r.status === 0 && r.outputs.exists === 'false', `v mit Draft: erwartet exists=false (${JSON.stringify(r.outputs)} ${r.stderr})`);
  check(r.calls.some((c) => JSON.stringify(c) === JSON.stringify(['release', 'delete', TAG, '--yes'])), `v mit Draft: gh release delete ${TAG} --yes fehlt`);
  check(/::notice::.*Draft/.test(r.stdout) && !/gibt es schon/.test(r.stdout), 'v mit Draft: Hinweis ins Log, nicht „gibt es schon“');
  r = runStep(v, ROOT, { GH_STATE: 'published' });
  check(r.status === 0 && r.outputs.tag === TAG && r.outputs.exists === 'true', `v mit Release: erwartet exists=true (${JSON.stringify(r.outputs)})`);
  check(r.stdout.includes(`Release ${TAG} gibt es schon`), 'v mit Release: Meldung „gibt es schon“ fehlt');
  check(!r.calls.some(isDelete), 'v mit Release: ein veröffentlichtes Release darf nicht gelöscht werden');
  r = runStep(v, ROOT, { GH_STATE: 'unsinn' });
  check(r.status !== 0 && noOutputs(r) && !r.calls.some(isDelete), 'v mit unerwarteter Antwort: Schritt muss ohne Outputs scheitern, ohne zu löschen');
}

// SHA256SUMS: Dateinamen ohne Pfad, prüfbar mit dem Mac-Befehl aus INSTALLATION.md; ohne DMG scheitert der Schritt.
const work = path.join(tmp, 'work');
const files = { 'mac/Schwaerzen-9.9.9.dmg': 'dmg', 'windows/Schwaerzen-Setup-9.9.9.exe': 'exe' };
for (const [f, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(work, 'out', f)), { recursive: true });
  fs.writeFileSync(path.join(work, 'out', f), content + crypto.randomBytes(16).toString('hex'));
}
const sums = steps.find((s) => /SHA256SUMS/.test(s.run || '') && !/gh release/.test(s.run || ''));
const install = fs.readFileSync(path.join(ROOT, 'INSTALLATION.md'), 'utf8');
const macCmd = (install.match(/`cd ~\/Downloads && (shasum -a 256 -c[^`]*)`/) || [])[1];
check(sums, 'Schritt für SHA256SUMS fehlt');
check(macCmd, 'INSTALLATION.md: Mac-Befehl `cd ~/Downloads && shasum -a 256 -c … SHA256SUMS` fehlt');
if (sums) {
  const r = runStep(sums.run, work);
  const expected = Object.keys(files).map((f) => crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(work, 'out', f))).digest('hex') + '  ' + path.basename(f)).join('\n') + '\n';
  const actual = fs.existsSync(path.join(work, 'out', 'SHA256SUMS')) ? fs.readFileSync(path.join(work, 'out', 'SHA256SUMS'), 'utf8') : '';
  check(r.status === 0 && actual === expected, `SHA256SUMS: erwartet\n${expected}erhalten\n${actual}${r.stderr}`);
  if (macCmd && actual) {
    const dl = path.join(tmp, 'Downloads');
    fs.mkdirSync(dl);
    fs.copyFileSync(path.join(work, 'out', 'SHA256SUMS'), path.join(dl, 'SHA256SUMS'));
    fs.copyFileSync(path.join(work, 'out', 'mac', 'Schwaerzen-9.9.9.dmg'), path.join(dl, 'Schwaerzen-9.9.9.dmg'));
    let m = spawnSync('bash', ['-c', macCmd], { cwd: dl, encoding: 'utf8' });
    check(m.status === 0 && m.stdout.includes('Schwaerzen-9.9.9.dmg: OK'), `Mac-Befehl mit nur der DMG: erwartet OK (${m.stdout}${m.stderr})`);
    fs.appendFileSync(path.join(dl, 'Schwaerzen-9.9.9.dmg'), 'verändert');
    m = spawnSync('bash', ['-c', macCmd], { cwd: dl, encoding: 'utf8' });
    check(m.status !== 0, 'Mac-Befehl: eine veränderte DMG muss scheitern');
  }
  const empty = path.join(tmp, 'leer');
  fs.mkdirSync(path.join(empty, 'out', 'mac'), { recursive: true });
  fs.mkdirSync(path.join(empty, 'out', 'windows'), { recursive: true });
  check(runStep(sums.run, empty).status !== 0, 'SHA256SUMS: ohne DMG/EXE muss der Schritt scheitern');
}

// actions/attest: per Commit-SHA gepinnt, nur bekannte Eingaben, DMG und EXE als Subjects, vor dem Release.
const ia = steps.findIndex((s) => /^actions\/attest/.test(s.uses || ''));
check(ia > iv, 'Job release: actions/attest fehlt (nach Schritt v)');
if (ia >= 0) {
  const a = steps[ia];
  check(a.uses === ATTEST, `actions/attest: erwartet ${ATTEST} (${a.uses})`);
  check(raw.includes(`${ATTEST} # ${ATTEST_VERSION}`), `actions/attest: Kommentar # ${ATTEST_VERSION} hinter dem SHA fehlt`);
  const inputs = Object.keys(a.with || {});
  check(inputs.every((k) => ATTEST_INPUTS.includes(k)), `actions/attest: unbekannte Eingabe (${inputs.join(', ')})`);
  check(JSON.stringify(String((a.with || {})['subject-path']).split('\n').filter(Boolean)) === '["out/mac/*.dmg","out/windows/*.exe"]',
    'actions/attest: subject-path muss zeilenweise out/mac/*.dmg und out/windows/*.exe sein');
}

// Release: erst Draft mit DMG, EXE und SHA256SUMS, im nächsten Schritt veröffentlichen.
const ic = steps.findIndex((s) => /gh release create/.test(s.run || ''));
const ip = steps.findIndex((s) => /gh release edit/.test(s.run || ''));
check(ic > ia && ia >= 0, 'Job release: gh release create fehlt oder steht vor der Attestation');
check(ip > ic, 'Job release: gh release edit --draft=false fehlt oder steht vor gh release create');
if (ic >= 0 && ip > ic) {
  const env = { TAG, GH_STATE: 'none' };
  const c = runStep(steps[ic].run, work, env);
  const p = runStep(steps[ip].run, work, env);
  const create = ['release', 'create', TAG, '--draft', '--target', '0123456789abcdef0123456789abcdef01234567',
    '--title', `Schwärzen ${TAG}`, '--notes-file', 'INSTALLATION.md',
    'out/mac/Schwaerzen-9.9.9.dmg', 'out/windows/Schwaerzen-Setup-9.9.9.exe', 'out/SHA256SUMS'];
  check(c.status === 0 && JSON.stringify(c.calls) === JSON.stringify([create]), `Draft anlegen: erwartet gh ${create.join(' ')} (${JSON.stringify(c.calls)})`);
  check(p.status === 0 && JSON.stringify(p.calls) === JSON.stringify([['release', 'edit', TAG, '--draft=false']]),
    `Veröffentlichen: erwartet gh release edit ${TAG} --draft=false (${JSON.stringify(p.calls)})`);
  check(steps[ic].env && steps[ic].env.TAG === '${{ steps.v.outputs.tag }}' && steps[ip].env && steps[ip].env.TAG === '${{ steps.v.outputs.tag }}',
    'Draft anlegen/Veröffentlichen: TAG aus steps.v.outputs.tag');
}

// Prüfanleitung in INSTALLATION.md: höchstens zehn Zeilen (mit Überschrift), alle drei Prüfungen, Hinweis auf Signatur.
const lines = install.split('\n');
const start = lines.findIndex((l) => l.startsWith('## Download prüfen'));
check(start >= 0, 'INSTALLATION.md: Abschnitt „## Download prüfen“ fehlt');
if (start >= 0) {
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  while (end > start && !lines[end - 1].trim()) end--;
  const section = lines.slice(start, end).join('\n');
  check(end - start <= 10, `INSTALLATION.md: „Download prüfen“ hat ${end - start} Zeilen, höchstens 10`);
  check(section.includes('Get-FileHash -Algorithm SHA256 <Datei>'), 'INSTALLATION.md: Windows-Befehl Get-FileHash fehlt');
  check(section.includes(`gh attestation verify <Datei> -R ${REPO}`), 'INSTALLATION.md: gh attestation verify fehlt');
  check(/ersetzt es nicht/.test(section) && /Signatur/.test(section), 'INSTALLATION.md: Hinweis, dass das keine Herausgeber-Signatur ersetzt, fehlt');
  check(macCmd && section.includes(macCmd), 'INSTALLATION.md: Mac-Befehl muss im Abschnitt „Download prüfen“ stehen');
}

// Dependabot (.github/dependabot.yml): je ein Eintrag für npm und github-actions, wöchentlich, Wartezeit wie beim
// Lockfile (cooldown mindestens 7 Tage, ohne Ausnahmen per include/exclude), wenige offene PRs.
const db = loadYaml(DEPENDABOT);
const updates = Array.isArray(db.updates) ? db.updates : [];
const ecosystem = (name) => updates.filter((u) => u['package-ecosystem'] === name);
// Muster wie bei Dependabot (`*` = beliebig viele Zeichen).
const matches = (pattern, name) => new RegExp('^' + String(pattern).split('*')
  .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(name);
check(db.version === 2, 'dependabot.yml: `version: 2` fehlt');
check(updates.length === 2 && ecosystem('npm').length === 1 && ecosystem('github-actions').length === 1,
  `dependabot.yml: genau je ein Eintrag für npm und github-actions erwartet (${updates.map((u) => u['package-ecosystem']).join(', ')})`);
for (const u of updates) {
  const n = `dependabot.yml, ${u['package-ecosystem']}`;
  check(u.directory === '/', `${n}: directory: "/" erwartet (${u.directory})`);
  check(u.schedule && u.schedule.interval === 'weekly', `${n}: schedule.interval: weekly erwartet`);
  const cooldown = u.cooldown || {};
  check(cooldown['default-days'] === 7, `${n}: cooldown.default-days: 7 erwartet (${cooldown['default-days']})`);
  for (const [k, v] of Object.entries(cooldown)) {
    check(/-days$/.test(k) && Number.isInteger(v) && v >= 7, `${n}: cooldown.${k} – nur Wartezeiten ab 7 Tagen, keine Ausnahmen per include/exclude`);
  }
  const limit = u['open-pull-requests-limit'];
  check(Number.isInteger(limit) && limit >= 1 && limit <= 3, `${n}: open-pull-requests-limit zwischen 1 und 3 erwartet (${limit})`);
}
// npm: electron und electron-builder in einer Gruppe, auch Majors (kein ignore); exakte Pins bleiben exakt (increase).
const npmUpdate = ecosystem('npm')[0] || {};
const TOOLCHAIN = ['electron', 'electron-builder'];
const toolchain = (npmUpdate.groups || {})['electron-toolchain'] || {};
check(JSON.stringify(toolchain.patterns) === JSON.stringify(TOOLCHAIN), `dependabot.yml, npm: Gruppe electron-toolchain mit patterns ${TOOLCHAIN.join(', ')} erwartet`);
check(npmUpdate['versioning-strategy'] === 'increase', 'dependabot.yml, npm: versioning-strategy: increase erwartet (exakte Pins, scripts/test-lockfile.js)');
for (const rule of npmUpdate.ignore || []) {
  for (const dep of TOOLCHAIN) check(!matches(rule['dependency-name'], dep), `dependabot.yml, npm: kein ignore für ${dep} (Majors kommen als PR, ein Mensch merged)`);
}
// github-actions: Majors per ignore aus (nicht freigegeben); jede Action in release.yml fällt darunter.
const actionsUpdate = ecosystem('github-actions')[0] || {};
const majorIgnored = (actionsUpdate.ignore || [])
  .filter((r) => !('versions' in r) && JSON.stringify(r['update-types']) === '["version-update:semver-major"]')
  .map((r) => r['dependency-name']);
check(majorIgnored.includes('actions/*'), 'dependabot.yml, github-actions: ignore für actions/* mit update-types [version-update:semver-major] fehlt');

// Action-Pins: volle Commit-SHA und als Kommentar die volle Version (# vX.Y.Z). Dependabot ändert den Kommentar nur,
// wenn er auf eine Version endet, deren Tag auf den alten SHA zeigt; ein Major-Tag wie v4 wandert mit und zeigt beim
// Update schon auf den neuen SHA, `# v4` bliebe also stehen. Jede Action überall gleich gepinnt.
const usesLines = raw.split('\n').filter((l) => /^\s*(-\s+)?uses:/.test(l));
const usesParsed = Object.values(wf.jobs).flatMap((j) => (j.steps || []).map((s) => s.uses).filter(Boolean));
check(usesLines.length === usesParsed.length, `release.yml: jede Action als \`uses: owner/repo@sha # vX.Y.Z\` in einer eigenen Zeile (${usesLines.length} Zeilen, ${usesParsed.length} Actions)`);
const pins = {};
for (const line of usesLines) {
  const m = line.match(/^\s*(?:-\s+)?uses: ([\w.-]+\/[\w.-]+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/);
  check(m, `release.yml: Action per voller Commit-SHA mit voller Version als Kommentar (# vX.Y.Z) erwartet: ${line.trim()}`);
  if (!m) continue;
  const [, action, sha, version] = m;
  pins[action] = pins[action] || `${sha} # ${version}`;
  check(pins[action] === `${sha} # ${version}`, `release.yml: ${action} überall mit demselben SHA und Kommentar (${pins[action]} / ${sha} # ${version})`);
  check(majorIgnored.some((p) => matches(p, action)), `dependabot.yml, github-actions: ${action} fällt unter kein ignore für Majors`);
}

// Auslöser: Dependabot-PRs kommen aus Branches dieses Repos (dependabot/…) und laufen wie PRs aus Forks mit lesendem
// GITHUB_TOKEN und ohne Actions-Secrets; `permissions` könnte das Token erweitern. Jeder PR muss bauen (pull_request
// ohne Filter), die Build-Jobs samt Selbsttest laufen nur mit Leserechten und ohne Secrets, release nie bei einem PR.
// Die if-Ausdrücke werden dazu ausgewertet: Strings in '…', Kontextwerte, ==, != (ohne Groß-/Kleinschreibung wie bei
// GitHub), !, &&, ||, Klammern; alles andere (Funktionen, unbekannte Kontexte) ist ein Fehler, nicht geraten.
function evalIf(expr, ctx) {
  const src = String(expr).trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1');
  const tokens = src.match(/'(?:[^']|'')*'|==|!=|&&|\|\||[!()]|[A-Za-z_][\w.-]*|\S/g) || [];
  let i = 0;
  const truthy = (v) => v !== false && v !== '' && v !== null && v !== 0;
  const eq = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const primary = () => {
    const t = tokens[i++];
    if (t === '(') {
      const v = or();
      if (tokens[i++] !== ')') throw new Error(`\`)\` fehlt in ${src}`);
      return v;
    }
    if (t && t[0] === "'") return t.slice(1, -1).replace(/''/g, "'");
    if (t === 'true' || t === 'false') return t === 'true';
    if (t && Object.prototype.hasOwnProperty.call(ctx, t)) return ctx[t];
    throw new Error(`nicht auswertbar: ${t} in ${src}`);
  };
  const unary = () => (tokens[i] === '!' ? (i++, !truthy(unary())) : primary());
  const cmp = () => {
    let v = unary();
    while (tokens[i] === '==' || tokens[i] === '!=') {
      const op = tokens[i++];
      const r = unary();
      v = op === '==' ? eq(v, r) : !eq(v, r);
    }
    return v;
  };
  const and = () => { let v = cmp(); while (tokens[i] === '&&') { i++; const r = cmp(); v = truthy(v) && truthy(r); } return v; };
  const or = () => { let v = and(); while (tokens[i] === '||') { i++; const r = and(); v = truthy(v) || truthy(r); } return v; };
  const v = or();
  if (i !== tokens.length) throw new Error(`nicht auswertbar: ${tokens.slice(i).join(' ')} in ${src}`);
  return truthy(v);
}
const runsFor = (job, ctx) => {
  if (!('if' in job)) return true;
  try {
    return evalIf(job.if, ctx);
  } catch (e) {
    const msg = `if „${job.if}“: ${e.message}`;
    if (!errors.includes(msg)) errors.push(msg);
    return false;
  }
};
const on = wf.on || wf.true || {}; // Ruby liest den Schlüssel `on` nach YAML 1.1 als true
check('pull_request' in on && (on.pull_request === null || Object.keys(on.pull_request).length === 0),
  'release.yml: `pull_request:` ohne Filter (branches, paths, types) erwartet – jeder PR baut, auch die von Dependabot');
// Ohne pull_request-Ereignis sind die Felder von github.event.pull_request null und github.head_ref leer.
const context = ({ event, ref, actor, headRepo = REPO, headRef = '' }) => {
  const isPr = event === 'pull_request';
  return {
    'github.event_name': event, 'github.ref': ref, 'github.repository': REPO, 'github.actor': actor,
    'github.triggering_actor': actor, 'github.head_ref': isPr ? headRef : '',
    'github.event.pull_request.head.ref': isPr ? headRef : null,
    'github.event.pull_request.head.repo.full_name': isPr ? headRepo : null,
    'github.event.pull_request.user.login': isPr ? actor : null,
  };
};
const dependabotPr = context({ event: 'pull_request', ref: 'refs/pull/7/merge', actor: 'dependabot[bot]',
  headRef: 'dependabot/npm_and_yarn/electron-toolchain-0123456789' });
const forkPr = context({ event: 'pull_request', ref: 'refs/pull/8/merge', actor: 'someone', headRepo: 'someone/schwaerzen', headRef: 'main' });
const pushMain = context({ event: 'push', ref: 'refs/heads/main', actor: 'maintainer' });
for (const job of ['mac', 'windows']) {
  const j = wf.jobs[job] || {};
  check(runsFor(j, dependabotPr), `Job ${job}: muss für einen Dependabot-PR (Branch dieses Repos) laufen`);
  check(runsFor(j, pushMain), `Job ${job}: muss beim Push auf main laufen`);
  for (const s of j.steps || []) {
    if ('if' in s) check(runsFor(s, dependabotPr), `Job ${job}, Schritt „${label(s)}“: muss für einen Dependabot-PR laufen`);
  }
}
for (const [name, job] of Object.entries(wf.jobs)) {
  if (!runsFor(job, dependabotPr)) continue;
  const perms = job.permissions || wf.permissions || {};
  const values = typeof perms === 'string' ? [perms] : Object.values(perms);
  check(values.every((v) => v === 'read' || v === 'none' || v === 'read-all'), `Job ${name}: läuft für Dependabot-PRs und darf nur lesen (${JSON.stringify(perms)})`);
  check(!/\bsecrets\b/.test(JSON.stringify(job)), `Job ${name}: läuft für Dependabot-PRs (keine Actions-Secrets) und darf keine Secrets brauchen`);
}
check(wf.jobs.release && !runsFor(wf.jobs.release, dependabotPr), 'Job release: darf für einen Dependabot-PR nicht laufen');
check(wf.jobs.release && !runsFor(wf.jobs.release, forkPr), 'Job release: darf für einen PR aus einem Fork nicht laufen');
check(wf.jobs.release && runsFor(wf.jobs.release, pushMain), 'Job release: muss beim Push auf main laufen');

fs.rmSync(tmp, { recursive: true, force: true });
if (errors.length) {
  console.error('release.yml/dependabot.yml nicht in Ordnung:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log(`release.yml OK (Job release mit ${steps.length} Schritten, Draft-Ablauf für ${TAG} simuliert), ` +
  `dependabot.yml OK (${Object.keys(pins).length} Actions per SHA, Dependabot-PR baut ohne release)`);
