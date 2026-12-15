// Comprobaciones del lanzador de Windows («Abrir PDFMaster.bat»).
//
//   node scripts/launch-check.mjs node     → sale con 0 si la versión de Node vale (>= 20.19)
//   node scripts/launch-check.mjs install  → sale con 0 si hay que ejecutar `npm install`
//   node scripts/launch-check.mjs build    → sale con 0 si hay que ejecutar `npm run build`
//
// Se usa el código de salida porque es lo único que el .bat lee con comodidad.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const YES = 0;
const NO = 1;

function mtime(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

/** Fecha de modificación más reciente dentro de una carpeta (recursivo). */
function newestIn(dir) {
  let newest = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestIn(path) : mtime(path));
  }
  return newest;
}

function nodeIsRecentEnough() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return major > 20 || (major === 20 && minor >= 19);
}

// npm guarda en node_modules/.package-lock.json lo que instaló; si el package-lock.json
// del proyecto es más nuevo (por ejemplo, tras un `git pull`), hay que reinstalar.
function needsInstall() {
  const installed = join(root, 'node_modules', '.package-lock.json');
  if (!existsSync(installed)) return true;
  return mtime(join(root, 'package-lock.json')) > mtime(installed);
}

// La app construida (dist/) se queda vieja si cambia el código, la carpeta public/
// (por ejemplo, al descargar el modelo NER) o la configuración.
function needsBuild() {
  const built = mtime(join(root, 'dist', 'index.html'));
  if (!built) return true;
  const sources = Math.max(
    newestIn(join(root, 'src')),
    newestIn(join(root, 'public')),
    mtime(join(root, 'index.html')),
    mtime(join(root, 'package-lock.json')),
    mtime(join(root, 'vite.config.ts')),
  );
  return sources > built;
}

const checks = { node: nodeIsRecentEnough, install: needsInstall, build: needsBuild };
const check = checks[process.argv[2]];
if (!check) {
  console.error('Uso: node scripts/launch-check.mjs node|install|build');
  process.exit(2);
}
process.exit(check() ? YES : NO);
