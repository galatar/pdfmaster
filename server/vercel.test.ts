import { describe, expect, it } from 'vitest';
import config from '../vercel.json';
import { cspFor } from './policy.mjs';

/** Cabeceras que pondría Vercel a una ruta: gana la última regla que coincide. */
function headersFor(path: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const { source, headers } of config.headers) {
    const pattern = source.split('(.*)').map((part) => part.replace(/[.]/g, '\\.'));
    if (!new RegExp(`^${pattern.join('.*')}$`).test(path)) continue;
    for (const { key, value } of headers) result[key] = value;
  }
  return result;
}

describe('vercel.json', () => {
  it.each([
    '/',
    '/index.html',
    '/no-existe',
    '/assets/index-AbC123.js',
    '/assets/pdf.worker.min-Cpi8b8z3.mjs',
    '/assets/ner.worker-DbLvVaTB.js',
    '/ocr/worker.min.js',
    '/ocr/core/tesseract-core-lstm.wasm.js',
  ])('manda en %s la misma política que el servidor propio', (path) => {
    expect(headersFor(path)['Content-Security-Policy']).toBe(cspFor(path));
  });

  it('no publica con funciones ni redirecciones: solo archivos de la aplicación', () => {
    expect(Object.keys(config).sort()).toEqual(
      ['$schema', 'buildCommand', 'framework', 'github', 'headers', 'installCommand', 'outputDirectory'],
    );
  });
});
