import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('..', import.meta.url));

/**
 * Todo lo que en un navegador sirve para enviar datos o para dejarlos guardados. Avisa si, al
 * traer cambios de la rama main, llega código que rompa la promesa de esta versión.
 */
const FORBIDDEN =
  /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|WebTransport|EventSource|RTCPeerConnection|localStorage|sessionStorage|indexedDB|document\.cookie|serviceWorker|window\.open|location\.(?:href|assign|replace)\s*[=(](?!=)/;

/** El único que lo intenta, para comprobar que el navegador lo bloquea. */
const EXCEPTIONS = [join('lib', 'uploadLock.ts')];

describe('la aplicación no envía ni guarda nada', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !file.endsWith('.test.ts') && !EXCEPTIONS.includes(file),
  );

  it('ningún archivo usa funciones de red ni de almacenamiento', () => {
    expect(files.length).toBeGreaterThan(20);
    const offenders = files.filter((file) => FORBIDDEN.test(readFileSync(join(src, file), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('el NER no puede ir a buscar modelos fuera ni guardarlos', () => {
    const worker = readFileSync(join(src, 'lib/ner.worker.ts'), 'utf8');
    expect(worker).toContain('env.allowRemoteModels = false');
    expect(worker).toContain('env.useBrowserCache = false');
  });
});
