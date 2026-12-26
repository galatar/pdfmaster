import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

if (typeof window === 'undefined' && typeof process !== 'undefined') {
  // Entorno Node (tests): ruta absoluta en disco para el fake worker de la build legacy.
  const getBuiltin = (process as unknown as {
    getBuiltinModule?: (id: string) => {
      createRequire: (url: string) => { resolve: (id: string) => string };
    };
  }).getBuiltinModule;
  if (getBuiltin) {
    const req = getBuiltin('node:module').createRequire(import.meta.url);
    pdfjsLib.GlobalWorkerOptions.workerSrc = req.resolve(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    );
  }
} else {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
}

export { pdfjsLib };
export type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
export type { TextContent, TextItem } from 'pdfjs-dist/types/src/display/api';
export type { PageViewport } from 'pdfjs-dist/types/src/display/display_utils';

export class PasswordRequiredError extends Error {
  constructor(message = 'Este PDF está protegido con contraseña.') {
    super(message);
    this.name = 'PasswordRequiredError';
  }
}

export class InvalidPasswordError extends Error {
  constructor(message = 'La contraseña del PDF no es correcta.') {
    super(message);
    this.name = 'InvalidPasswordError';
  }
}

let sharedWorker: pdfjsLib.PDFWorker | null = null;

/**
 * Un único worker de PDF.js para todos los documentos, que sigue en memoria mientras la página
 * esté abierta. Si se creara uno por PDF, como hace PDF.js por defecto, habría que volver a
 * pedir su código al servidor y no se podría trabajar con la red desconectada.
 */
function getSharedWorker(): pdfjsLib.PDFWorker | undefined {
  if (typeof window === 'undefined') return undefined; // Tests en Node: cada documento usa el suyo.
  if (!sharedWorker || sharedWorker.destroyed) sharedWorker = new pdfjsLib.PDFWorker();
  return sharedWorker;
}

/** Deja listo el motor de PDF al abrir la página, sin esperar al primer documento. */
export function preloadPdfWorker(): void {
  getSharedWorker();
}

/**
 * Abre un documento con PDF.js usando SIEMPRE una copia del buffer, ya que PDF.js
 * transfiere (detach) el ArrayBuffer al Web Worker y pdf-lib necesita el original intacto.
 */
export async function openPdfjs(
  bytes: Uint8Array,
  password?: string,
): Promise<import('pdfjs-dist').PDFDocumentProxy> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const task = pdfjsLib.getDocument({
    data: copy,
    password,
    isEvalSupported: false,
    verbosity: 0,
    worker: getSharedWorker(),
  });

  try {
    return await task.promise;
  } catch (err: unknown) {
    const e = err as { name?: string; code?: number; message?: string };
    if (e?.name === 'PasswordException' || /password/i.test(e?.message ?? '')) {
      // code 1 = necesita contraseña, code 2 = contraseña incorrecta
      if (e.code === 2 || password) {
        throw new InvalidPasswordError();
      }
      throw new PasswordRequiredError();
    }
    throw err;
  }
}
