// Prüft package-lock.json vor `npm ci` (läuft im GitHub-Build auf Mac und Windows).
// Jedes Paket kommt aus der npm-Registry und hat einen Integritäts-Hash; Install-Skripte nur bei geprüften Paketen.
const path = require('path');
const lock = require(path.join(__dirname, '..', 'package-lock.json'));

// Pakete mit Install-Skript, die bewertet sind. electron lädt im postinstall sein Binary (lokal für `npm start`);
// in CI läuft es nicht (`npm ci --ignore-scripts`), electron-builder lädt Electron beim Bauen selbst.
const INSTALL_SCRIPTS_OK = ['electron'];
const REGISTRY = 'https://registry.npmjs.org/';

const errors = [];
if (lock.lockfileVersion !== 3) errors.push(`lockfileVersion ist ${lock.lockfileVersion}, erwartet 3`);
const entries = Object.entries(lock.packages || {}).filter(([key]) => key !== '');
if (!entries.length) errors.push('keine Pakete im Lockfile');
for (const [key, p] of entries) {
  const name = key.split('node_modules/').pop();
  if (!p.resolved || !p.resolved.startsWith(REGISTRY)) errors.push(`${key}: resolved nicht unter ${REGISTRY} (${p.resolved})`);
  if (!/^sha512-/.test(p.integrity || '')) errors.push(`${key}: kein sha512-Integritäts-Hash`);
  if (p.hasInstallScript && !INSTALL_SCRIPTS_OK.includes(name)) errors.push(`${key}@${p.version}: Install-Skript nicht bewertet`);
}
if (errors.length) {
  console.error('package-lock.json nicht in Ordnung:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log(`package-lock.json OK (${entries.length} Pakete)`);
