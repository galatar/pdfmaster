/** Descarga explícita de una revisión fija. Nunca se ejecuta desde la aplicación. */
import { createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const revision = 'c2a4dbf593c57f47004c5bc2d3770d311aee9c43';
const root = join(dirname(fileURLToPath(import.meta.url)), '../public/ner/models/pdfmaster-ner');
const files = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'onnx/model_quantized.onnx'];
for (const file of files) {
  const dest = join(root, file);
  const tmp = `${dest}.partial`;
  await mkdir(dirname(dest), { recursive: true });
  try {
    console.log(`Descargando ${file}…`);
    const response = await fetch(`https://huggingface.co/Xenova/distilbert-base-multilingual-cased-ner-hrl/resolve/${revision}/${file}`);
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const hash = createHash('sha256');
    const check = new Transform({ transform(chunk, _encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    await pipeline(Readable.fromWeb(response.body), check, createWriteStream(tmp));
    const digest = hash.digest('hex');
    if (file.endsWith('.onnx') && digest !== '24a0b98f4dd4cd92842f5a541272f86f760225a64a29928eddef14bdb2edb986') {
      throw new Error('El SHA-256 del modelo no coincide.');
    }
    await rename(tmp, dest);
  } catch (error) {
    await rm(tmp, { force: true });
    console.error(`No se pudo descargar ${file}:`, error.message);
    process.exit(1);
  }
}
console.log('Pesos NER instalados. Genera de nuevo la aplicación con npm run build.');
