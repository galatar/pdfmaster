import type { PDFPageProxy } from './pdfjs';
import type { PageTextIndex } from './textGeometry';
import { clamp } from './utils';

type TesseractWorker = import('tesseract.js').Worker;

let workerPromise: Promise<TesseractWorker> | null = null;
let availabilityPromise: Promise<boolean> | null = null;
/**
 * Destino del progreso de la página que se está leyendo. Tesseract fija su `logger` al crear
 * el worker, una sola vez; por eso el logger llama a esta variable, que cada página cambia,
 * y no a la función de la primera página (que informaría con su número de página).
 */
let currentStatus: ((label: string, progress: number) => void) | null = null;

function ocrUrl(relative: string): string {
  return new URL(`ocr/${relative}`, document.baseURI).href;
}

const STATUS_ES: Record<string, string> = {
  'loading tesseract core': 'Cargando motor OCR local',
  'initializing tesseract': 'Iniciando motor OCR',
  'loading language traineddata': 'Cargando modelo en español',
  'initializing api': 'Preparando reconocimiento',
  'recognizing text': 'Leyendo texto de la imagen',
};

export function checkOcrAvailability(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (!availabilityPromise) {
    availabilityPromise = fetch(ocrUrl('lang/spa.traineddata.gz'), { method: 'HEAD' })
      .then((r) => r.ok)
      .catch(() => false);
  }
  return availabilityPromise;
}

function getWorker(): Promise<TesseractWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM, PSM } = await import('tesseract.js');
      const worker = await createWorker('spa', OEM.LSTM_ONLY, {
        workerPath: ocrUrl('worker.min.js'),
        corePath: ocrUrl('core'),
        langPath: ocrUrl('lang'),
        cacheMethod: 'none',
        gzip: true,
        workerBlobURL: false,
        logger: (m) => {
          if (!currentStatus) return;
          const label = STATUS_ES[m.status] ?? 'Procesando OCR';
          currentStatus(label, clamp(m.progress ?? 0, 0, 1));
        },
      });
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.AUTO,
        preserve_interword_spaces: '1',
      });
      return worker;
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

export async function terminateOcr(): Promise<void> {
  if (workerPromise) {
    const w = await workerPromise.catch(() => null);
    workerPromise = null;
    if (w) await w.terminate().catch(() => undefined);
  }
}

export interface OcrBlockLike {
  paragraphs?: Array<{
    lines?: Array<{
      baseline?: { x0: number; y0: number; x1: number; y1: number };
      words?: Array<{
        text: string;
        bbox: { x0: number; y0: number; x1: number; y1: number };
      }>;
    }>;
  }>;
}

/**
 * Convierte bloques OCR a coordenadas de viewport (escala 1) garantizando que el
 * rectángulo de censura cubra el 100% del bbox visual de cada palabra con margen.
 */
export function ocrBlocksToTextIndex(
  blocks: OcrBlockLike[],
  scale: number,
  viewportWidth: number,
  viewportHeight: number,
): PageTextIndex {
  let text = '';
  const spans: PageTextIndex['spans'] = [];

  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const words = (line.words ?? []).filter((w) => w.text && w.text.trim().length > 0);
        if (words.length === 0) continue;

        if (text.length > 0 && !text.endsWith('\n')) text += '\n';

        for (let wi = 0; wi < words.length; wi++) {
          const word = words[wi];
          if (wi > 0) text += ' ';
          const start = text.length;
          text += word.text;

          const glyphH = Math.max(4, (word.bbox.y1 - word.bbox.y0) / scale);
          // subRectForSpan usa ascent=0.88*fh y descent=0.24*fh sobre originY.
          // Situando originY en la base del bbox y fh = glyphH / 0.80, la caja cubre
          // desde y0 - 0.10*glyphH hasta y1 + 0.30*glyphH: ningún borde del glifo queda fuera.
          const fontHeight = glyphH / 0.8;
          const originY = word.bbox.y1 / scale;

          spans.push({
            str: word.text,
            start,
            end: text.length,
            originX: word.bbox.x0 / scale,
            originY,
            dirX: 1,
            dirY: 0,
            upX: 0,
            upY: -1,
            width: Math.max(2, (word.bbox.x1 - word.bbox.x0) / scale),
            fontHeight,
            hasEOL: wi === words.length - 1,
          });
        }
      }
    }
  }

  return { text, spans, viewportWidth, viewportHeight };
}

/**
 * Renderiza una página y extrae sus palabras con OCR 100% local, devolviendo un
 * PageTextIndex compatible con el detector geométrico de datos personales.
 */
export async function ocrPageToTextIndex(
  pdfjsPage: PDFPageProxy,
  dpi = 200,
  onStatus?: (label: string, progress: number) => void,
): Promise<PageTextIndex> {
  const baseVp = pdfjsPage.getViewport({ scale: 1 });
  let scale = dpi / 72;
  const maxDim = 3500;
  if (Math.max(baseVp.width, baseVp.height) * scale > maxDim) {
    scale = maxDim / Math.max(baseVp.width, baseVp.height);
  }
  const viewport = pdfjsPage.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo crear el canvas para OCR.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  onStatus?.('Renderizando página', 0.05);
  await pdfjsPage.render({
    canvas,
    canvasContext: ctx,
    viewport,
    intent: 'print',
    background: '#ffffff',
  } as Parameters<PDFPageProxy['render']>[0]).promise;

  const effectiveDpi = Math.round(scale * 72);
  currentStatus = onStatus ?? null;
  let result: Awaited<ReturnType<TesseractWorker['recognize']>>;
  try {
    const worker = await getWorker();
    // El DPI depende de cada página (las muy grandes se reducen): se fija en cada lectura.
    await worker.setParameters({ user_defined_dpi: String(effectiveDpi) });
    result = await worker.recognize(canvas, {}, { blocks: true, text: true });
  } finally {
    if (currentStatus === onStatus) currentStatus = null;
    canvas.width = 1;
    canvas.height = 1;
  }

  return ocrBlocksToTextIndex(
    result.data.blocks ?? [],
    scale,
    baseVp.width,
    baseVp.height,
  );
}
