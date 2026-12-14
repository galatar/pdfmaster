/**
 * Copia los recursos locales del OCR (worker, núcleo WASM y modelo en español)
 * desde node_modules a public/ocr para que el OCR funcione 100% offline en el navegador
 * sin descargar nada de CDNs externos.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'ocr');
const langPkg = join(root, 'node_modules', '@tesseract.js-data', 'spa');
const coreDir = join(root, 'node_modules', 'tesseract.js-core');
const workerSrc = join(root, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js');

if (!existsSync(workerSrc) || !existsSync(coreDir) || !existsSync(langPkg)) {
  console.warn('[setup-ocr] tesseract.js no está instalado; ejecuta npm install para activar el OCR local.');
  process.exit(0);
}

/**
 * Carpeta del modelo `best_int` (rápido y preciso) de la versión más alta instalada.
 * Así, al actualizar @tesseract.js-data, no hace falta tocar este script.
 */
function bestIntModelDir() {
  const dirs = readdirSync(langPkg)
    .filter((d) => /_best_int$/.test(d) && existsSync(join(langPkg, d, 'spa.traineddata.gz')))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!dirs.length) throw new Error(`[setup-ocr] No hay modelo spa *_best_int en ${langPkg}`);
  return join(langPkg, dirs[dirs.length - 1]);
}

/**
 * Copia solo si falta o si ha cambiado. Tras actualizar tesseract.js, el worker y el núcleo
 * de public/ocr tienen que ser los de la versión nueva: mezclar versiones rompe el OCR.
 */
function syncFile(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to) && statSync(to).size === statSync(from).size && readFileSync(to).equals(readFileSync(from))) {
    return;
  }
  copyFileSync(from, to);
  console.log(`[setup-ocr] Copiado ${to.replace(root + '/', '')}`);
}

syncFile(workerSrc, join(outDir, 'worker.min.js'));
syncFile(join(bestIntModelDir(), 'spa.traineddata.gz'), join(outDir, 'lang', 'spa.traineddata.gz'));

for (const file of readdirSync(coreDir)) {
  if (/^tesseract-core(-relaxedsimd|-simd)?-lstm(\.wasm)?(\.js)?$/.test(file)) {
    syncFile(join(coreDir, file), join(outDir, 'core', file));
  }
}

console.log('[setup-ocr] OCR local en español listo (public/ocr).');
