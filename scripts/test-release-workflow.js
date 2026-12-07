// Prüft den Job `release` in .github/workflows/release.yml, lokal vor dem Push: node scripts/test-release-workflow.js
// (braucht ruby zum Lesen des YAML, bash, sha256sum und shasum). Rechte für die Attestation nur im Job release,
// Draft-Ablauf im Schritt v mit einem gh-Stub, alle späteren Schritte nur ohne fertiges Release, SHA256SUMS samt
// Mac-Befehl aus INSTALLATION.md, actions/attest per SHA, erst Draft mit allen Assets, dann veröffentlichen.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'release.yml');
// Gepinnter Stand von actions/attest (`git ls-remote https://github.com/actions/attest refs/tags/v4.2.2`) und die
// Eingaben laut action.yml an genau diesem Stand. Beim Aktualisieren des Pins beides neu prüfen.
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
const wf = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.load_file(ARGV[0]))', WORKFLOW],
  { encoding: 'utf8' }));
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); };
const label = (s) => s.name || s.uses || s.id;

// gh-Stub: schreibt jeden Aufruf (Argumente mit | getrennt) nach $GH_LOG; `release view` antwortet je nach $GH_STATE.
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
      *) echo "$GH_STATE" ;;
    esac ;;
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
}

const rel = wf.jobs.release;
const steps = rel.steps || [];
check(rel.concurrency && rel.concurrency['cancel-in-progress'] === false, 'Job release: concurrency ohne cancel-in-progress fehlt');
const iv = steps.findIndex((s) => s.id === 'v');
check(iv >= 0, 'Job release: Schritt mit `id: v` fehlt');
for (const s of steps.slice(iv + 1)) check(s.if === IF_NEW, `Schritt „${label(s)}“: \`if: ${IF_NEW}\` fehlt`);
for (const s of steps) check(!/\$\{\{/.test(s.run || ''), `Schritt „${label(s)}“: keine \${{ }} im run-Skript, Werte über env`);

// Schritt v: kein Release, Draft aus abgebrochenem Lauf, veröffentlichtes Release, unerwartete Antwort.
if (iv >= 0) {
  const v = steps[iv].run;
  const view = ['release', 'view', TAG, '--json', 'isDraft', '-q', '.isDraft'];
  const isDelete = (c) => c[0] === 'release' && c[1] === 'delete';
  let r = runStep(v, ROOT, { GH_STATE: 'none' });
  check(r.status === 0 && r.outputs.tag === TAG && r.outputs.exists === 'false', `v ohne Release: erwartet tag=${TAG}, exists=false (${JSON.stringify(r.outputs)} ${r.stderr})`);
  check(JSON.stringify(r.calls) === JSON.stringify([view]), `v ohne Release: nur gh ${view.join(' ')} (${JSON.stringify(r.calls)})`);
  r = runStep(v, ROOT, { GH_STATE: 'draft' });
  check(r.status === 0 && r.outputs.exists === 'false', `v mit Draft: erwartet exists=false (${JSON.stringify(r.outputs)} ${r.stderr})`);
  check(r.calls.some((c) => JSON.stringify(c) === JSON.stringify(['release', 'delete', TAG, '--yes'])), `v mit Draft: gh release delete ${TAG} --yes fehlt`);
  check(/::notice::.*Draft/.test(r.stdout) && !/gibt es schon/.test(r.stdout), 'v mit Draft: Hinweis ins Log, nicht „gibt es schon“');
  r = runStep(v, ROOT, { GH_STATE: 'published' });
  check(r.status === 0 && r.outputs.tag === TAG && r.outputs.exists === 'true', `v mit Release: erwartet exists=true (${JSON.stringify(r.outputs)})`);
  check(r.stdout.includes(`Release ${TAG} gibt es schon`), 'v mit Release: Meldung „gibt es schon“ fehlt');
  check(!r.calls.some(isDelete), 'v mit Release: ein veröffentlichtes Release darf nicht gelöscht werden');
  r = runStep(v, ROOT, { GH_STATE: 'unsinn' });
  check(r.status !== 0 && !r.calls.some(isDelete), 'v mit unerwarteter Antwort: Schritt muss scheitern, ohne zu löschen');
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

fs.rmSync(tmp, { recursive: true, force: true });
if (errors.length) {
  console.error('release.yml nicht in Ordnung:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log(`release.yml OK (Job release mit ${steps.length} Schritten, Draft-Ablauf für ${TAG} simuliert)`);
