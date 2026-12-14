/** Instala únicamente los binarios WASM locales. Los pesos se instalan explícitamente aparte. */
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = join(root, 'public/ner/wasm');
mkdirSync(dest, { recursive: true });
for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm']) {
  copyFileSync(join(root, 'node_modules/onnxruntime-web/dist', name), join(dest, name));
}
console.log('[setup-ner] Motor WASM local preparado en public/ner/wasm.');
