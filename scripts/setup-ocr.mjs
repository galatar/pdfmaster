/**
 * Copia los recursos locales del OCR (worker, núcleo WASM y modelo en español)
 * desde node_modules a public/ocr para que el OCR funcione 100% offline en el navegador
 * sin descargar nada de CDNs externos.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'ocr');

const targets = [
  {
    from: join(root, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js'),
    to: join(outDir, 'worker.min.js'),
  },
  {
    from: join(
      root,
      'node_modules',
      '@tesseract.js-data',
      'spa',
      '4.0.0_best_int',
      'spa.traineddata.gz',
    ),
    to: join(outDir, 'lang', 'spa.traineddata.gz'),
  },
];

const coreDir = join(root, 'node_modules', 'tesseract.js-core');

if (!existsSync(targets[0].from) || !existsSync(coreDir)) {
  console.warn('[setup-ocr] tesseract.js no está instalado; ejecuta npm install para activar el OCR local.');
  process.exit(0);
}

for (const t of targets) {
  mkdirSync(dirname(t.to), { recursive: true });
  if (!existsSync(t.to)) {
    copyFileSync(t.from, t.to);
    console.log(`[setup-ocr] Copiado ${t.to.replace(root + '/', '')}`);
  }
}

const coreOut = join(outDir, 'core');
mkdirSync(coreOut, { recursive: true });
for (const file of readdirSync(coreDir)) {
  if (/^tesseract-core(-relaxedsimd|-simd)?-lstm(\.wasm)?(\.js)?$/.test(file)) {
    const dest = join(coreOut, file);
    if (!existsSync(dest)) {
      copyFileSync(join(coreDir, file), dest);
      console.log(`[setup-ocr] Copiado public/ocr/core/${file}`);
    }
  }
}

console.log('[setup-ocr] OCR local en español listo (public/ocr).');
