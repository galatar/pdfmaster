/**
 * Instala únicamente los binarios WASM locales. Los pesos se instalan explícitamente aparte.
 * transformers.js usa la build JSEP de onnxruntime-web: solo hace falta esa variante (la
 * «simd-threaded» simple pesa 11 MB y nunca se carga).
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = join(root, 'public/ner/wasm');
mkdirSync(dest, { recursive: true });
for (const name of ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm']) {
  copyFileSync(join(root, 'node_modules/onnxruntime-web/dist', name), join(dest, name));
}
// Restos de versiones anteriores de este script
for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  rmSync(join(dest, name), { force: true });
}
console.log('[setup-ner] Motor WASM local preparado en public/ner/wasm.');
