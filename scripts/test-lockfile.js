// Prüft package-lock.json vor `npm ci` (läuft im GitHub-Build auf Mac und Windows).
// Version wie in package.json; Abhängigkeiten exakt gepinnt und im Lockfile genau in dieser Version; jedes Paket kommt
// aus der npm-Registry und hat einen Integritäts-Hash; Install-Skripte nur bei bewerteten Paketen.
const path = require('path');
const pkg = require(path.join(__dirname, '..', 'package.json'));
const lock = require(path.join(__dirname, '..', 'package-lock.json'));

// Lockfile-Schlüssel (voller Pfad) der Pakete mit Install-Skript, die bewertet sind. Ein verschachteltes
// `node_modules/<x>/node_modules/<paket>` ist nicht bewertet. electron hat seit Electron 42 kein Install-Skript mehr
// (lädt sein Binary beim ersten `npm start`) und steht deshalb nicht hier.
// - electron-winstaller (Abhängigkeit von electron-builder-squirrel-windows, einem Peer von app-builder-lib; kommt mit electron-builder): `install` wählt das
//   7-Zip-Binary für Squirrel.Windows. Läuft nie (`npm ci --ignore-scripts`) und wird nicht gebraucht: Der Build
//   erzeugt nur NSIS.
const INSTALL_SCRIPTS_OK = ['node_modules/electron-winstaller'];
const REGISTRY = 'https://registry.npmjs.org/';

const errors = [];
if (lock.lockfileVersion !== 3) errors.push(`lockfileVersion ist ${lock.lockfileVersion}, erwartet 3`);
const root = (lock.packages || {})[''] || {};
if (lock.version !== pkg.version || root.version !== pkg.version) {
  errors.push(`Version im Lockfile (${lock.version} / ${root.version}) ungleich package.json (${pkg.version}); ` +
    'Version mit `npm version <x.y.z> --no-git-tag-version` ändern');
}
// Pins: jede Abhängigkeit aus package.json exakt (x.y.z, kein Bereich) und im Lockfile genau in dieser Version.
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
for (const [name, version] of Object.entries(deps)) {
  const locked = ((lock.packages || {})[`node_modules/${name}`] || {}).version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) errors.push(`${name}: in package.json ${version}, erwartet eine exakte Version (x.y.z)`);
  else if (locked !== version) errors.push(`${name}: im Lockfile ${locked}, in package.json ${version}`);
  const declared = { ...root.dependencies, ...root.devDependencies }[name];
  if (declared !== version) errors.push(`${name}: im Lockfile (packages[""]) ${declared}, in package.json ${version}`);
}
const entries = Object.entries(lock.packages || {}).filter(([key]) => key !== '');
if (!entries.length) errors.push('keine Pakete im Lockfile');
for (const [key, p] of entries) {
  if (!p.resolved || !p.resolved.startsWith(REGISTRY)) errors.push(`${key}: resolved nicht unter ${REGISTRY} (${p.resolved})`);
  if (!/^sha512-/.test(p.integrity || '')) errors.push(`${key}: kein sha512-Integritäts-Hash`);
  if (p.hasInstallScript && !INSTALL_SCRIPTS_OK.includes(key)) errors.push(`${key}@${p.version}: Install-Skript nicht bewertet`);
}
if (errors.length) {
  console.error('package-lock.json nicht in Ordnung:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log(`package-lock.json OK (${entries.length} Pakete)`);
