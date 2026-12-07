// Prüft package-lock.json vor `npm ci` (läuft im GitHub-Build auf Mac und Windows).
// Version wie in package.json; jedes Paket kommt aus der npm-Registry und hat einen Integritäts-Hash;
// Install-Skripte nur bei bewerteten Paketen.
const path = require('path');
const pkg = require(path.join(__dirname, '..', 'package.json'));
const lock = require(path.join(__dirname, '..', 'package-lock.json'));

// Lockfile-Schlüssel (voller Pfad) der Pakete mit Install-Skript, die bewertet sind. electron lädt im postinstall
// sein Binary (lokal für `npm start`); in CI läuft es nicht (`npm ci --ignore-scripts`), electron-builder lädt
// Electron beim Bauen selbst. Ein verschachteltes `node_modules/<x>/node_modules/electron` ist nicht bewertet.
const INSTALL_SCRIPTS_OK = ['node_modules/electron'];
const REGISTRY = 'https://registry.npmjs.org/';

const errors = [];
if (lock.lockfileVersion !== 3) errors.push(`lockfileVersion ist ${lock.lockfileVersion}, erwartet 3`);
const root = (lock.packages || {})[''] || {};
if (lock.version !== pkg.version || root.version !== pkg.version) {
  errors.push(`Version im Lockfile (${lock.version} / ${root.version}) ungleich package.json (${pkg.version}); ` +
    'Version mit `npm version <x.y.z> --no-git-tag-version` ändern');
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
