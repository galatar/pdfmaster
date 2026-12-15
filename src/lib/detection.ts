/**
 * Recorrido de detección de datos personales en todo un documento: texto de cada página,
 * OCR donde haga falta, NER opcional para nombres y descarte de lo que ya está censurado.
 * Sin React: la herramienta solo traduce el resultado a estado y avisos.
 */
import { detectPeopleLocal, type NerResult } from './ner';
import { ocrPageToTextIndex } from './ocr';
import type { CanvasFactory } from './pdfOperations';
import { detectCodesOnPage, type PageCodes } from './qr';
import { codesFromQrPayload } from './verification';
import type { HeuristicStats } from './pii';
import type { PDFPageProxy } from './pdfjs';
import { buildPageTextIndex, detectOnPage, rectsForRange, type PageTextIndex } from './textGeometry';
import type { LoadedPdf, NormalizedRect, PiiCategory, PiiMatch, RedactionBox } from '../types';
import { uid } from './utils';

export type OcrMode = 'off' | 'scanned' | 'all';

/** Una página con menos caracteres que esto se considera escaneada (sin capa de texto). */
export const SCANNED_PAGE_MAX_CHARS = 25;

export interface ScanProgress {
  page: number;
  total: number;
  label: string;
  pct: number;
}

export interface ScanOptions {
  /** Tipos que se buscan; incluye 'custom' si hay términos propios. */
  categories: PiiCategory[];
  customTerms: string[];
  wholeWord: boolean;
  ocrMode: OcrMode;
  ocrAvailable: boolean;
  useNer: boolean;
  /** Cajas ya puestas: una coincidencia que ya tapan no se vuelve a proponer. */
  existingBoxes: RedactionBox[];
  /** Cachés por página que la herramienta conserva entre análisis. */
  textCache: Map<number, PageTextIndex>;
  ocrCache: Map<number, PageTextIndex>;
  onProgress?: (progress: ScanProgress) => void;
  /** Sustituibles en tests (en Node no hay workers). */
  detectPeople?: (text: string) => Promise<NerResult>;
  ocrPage?: (
    page: PDFPageProxy,
    dpi: number,
    onStatus: (label: string, progress: number) => void,
  ) => Promise<PageTextIndex>;
  /** Canvas para renderizar la página al buscar QR (en Node, el de @napi-rs/canvas). */
  createCanvas?: CanvasFactory;
  /** Sustituible en tests. */
  findCodes?: (page: PDFPageProxy, wanted: { qr: boolean; barcodes: boolean }) => Promise<PageCodes>;
}

export interface ScanResult {
  matches: PiiMatch[];
  stats: HeuristicStats;
  /** Mensaje del error si el NER falló y se apagó para el resto de la pasada. */
  nerFailure: string | null;
  /** Fragmentos que el NER no pudo alinear con el texto, y en qué páginas (base 1). */
  nerSkipped: number;
  nerSkippedPages: number[];
}

/** Fracción de `inner` que queda dentro de `outer`. */
export function coverageRatio(inner: NormalizedRect, outer: NormalizedRect): number {
  const ix = Math.max(0, Math.min(inner.nx + inner.nw, outer.nx + outer.nw) - Math.max(inner.nx, outer.nx));
  const iy = Math.max(0, Math.min(inner.ny + inner.nh, outer.ny + outer.nh) - Math.max(inner.ny, outer.ny));
  const inter = ix * iy;
  const area = inner.nw * inner.nh;
  return area > 0 ? inter / area : 0;
}

/** Misma coincidencia (mismo texto y sitio) que otra ya encontrada en la página. */
function isDuplicate(found: PiiMatch[], text: string, boxes: NormalizedRect[], category?: PiiCategory): boolean {
  return found.some(
    (p) =>
      (!category || p.category === category) &&
      p.text.toLowerCase() === text.toLowerCase() &&
      p.boxes.some((pb) => boxes.some((b) => coverageRatio(b, pb) > 0.5)),
  );
}

export async function scanDocument(pdf: LoadedPdf, options: ScanOptions): Promise<ScanResult> {
  const {
    categories,
    customTerms,
    wholeWord,
    textCache,
    ocrCache,
    onProgress,
    detectPeople = detectPeopleLocal,
    ocrPage = ocrPageToTextIndex,
    findCodes = (page: PDFPageProxy, wanted: { qr: boolean; barcodes: boolean }) =>
      detectCodesOnPage(page, { createCanvas: options.createCanvas, ...wanted }),
  } = options;
  const total = pdf.pageCount;
  const stats: HeuristicStats = { dictNameHits: 0, shapeNameHits: 0, addressHits: 0, shapeSequences: 0 };
  const allFound: PiiMatch[] = [];
  let nerSkipped = 0;
  const nerSkippedPages = new Set<number>();
  // Si el NER falla (modelo ausente, worker roto...), se apaga para el resto de la pasada
  // y las heurísticas siguen: no se pierde lo que ya se ha encontrado.
  let nerFailure: string | null = null;

  const addNer = async (index: PageTextIndex, pageIndex: number, pageFound: PiiMatch[]) => {
    if (!options.useNer || nerFailure || !categories.includes('name') || !index.text.trim()) return;
    let result: NerResult;
    try {
      result = await detectPeople(index.text);
    } catch (err) {
      nerFailure = err instanceof Error ? err.message : String(err);
      return;
    }
    nerSkipped += result.skipped;
    if (result.skipped) nerSkippedPages.add(pageIndex + 1);
    for (const span of result.spans) {
      const boxes = rectsForRange(index, span.start, span.end);
      if (!boxes.length || isDuplicate(pageFound, span.text, boxes, 'name')) continue;
      pageFound.push({ id: uid('pii'), pageIndex, category: 'name', text: span.text, boxes, selected: true });
    }
  };

  const addDetected = (
    index: PageTextIndex,
    pageIndex: number,
    pageFound: PiiMatch[],
    relaxed: boolean,
    knownCodes: string[],
  ) => {
    if (index.text.trim().length === 0) return;
    for (const d of detectOnPage(index, {
      customTerms,
      wholeWordCustom: wholeWord,
      categories,
      relaxedValidation: relaxed || undefined,
      stats,
      knownCodes,
    })) {
      // Lo que ya salió en la capa de texto no se repite al leer la misma página con OCR
      if (relaxed && isDuplicate(pageFound, d.text, d.boxes)) continue;
      pageFound.push({ id: d.id, pageIndex, category: d.category, text: d.text, boxes: d.boxes, selected: true });
    }
  };

  for (let i = 0; i < total; i++) {
    onProgress?.({ page: i + 1, total, label: `Buscando datos personales en la página ${i + 1} de ${total}`, pct: i / total });
    // Ceder el hilo para que la interfaz pinte el progreso
    await new Promise((r) => setTimeout(r, 0));

    let textIndex = textCache.get(i);
    if (!textIndex) {
      const page = await pdf.pdfjsDoc.getPage(i + 1);
      textIndex = buildPageTextIndex(await page.getTextContent(), page.getViewport({ scale: 1 }));
      textCache.set(i, textIndex);
    }

    const pageFound: PiiMatch[] = [];

    // QR y códigos de barras primero: el contenido del QR suele llevar el código de
    // verificación, que así se reconoce también en el texto aunque no tenga etiqueta.
    const knownCodes: string[] = [];
    const wanted = { qr: categories.includes('qr'), barcodes: categories.includes('barcode') };
    if (wanted.qr || wanted.barcodes) {
      onProgress?.({
        page: i + 1,
        total,
        label: `Buscando códigos QR y de barras en la página ${i + 1} de ${total}`,
        pct: i / total,
      });
      const page = await pdf.pdfjsDoc.getPage(i + 1);
      const codes = await findCodes(page, wanted);
      for (const rect of codes.barcodes) {
        pageFound.push({ id: uid('pii'), pageIndex: i, category: 'barcode', text: 'Código de barras', boxes: [rect], selected: true });
      }
      for (const qr of codes.qr) {
        knownCodes.push(...codesFromQrPayload(qr.data));
        pageFound.push({
          id: uid('pii'),
          pageIndex: i,
          category: 'qr',
          text: qr.data ? `QR: ${qr.data}` : 'QR (contenido binario)',
          boxes: [qr.rect],
          selected: true,
        });
      }
    }

    addDetected(textIndex, i, pageFound, false, knownCodes);
    await addNer(textIndex, i, pageFound);

    const charCount = textIndex.text.replace(/\s/g, '').length;
    const shouldOcr =
      options.ocrAvailable &&
      (options.ocrMode === 'all' || (options.ocrMode === 'scanned' && charCount < SCANNED_PAGE_MAX_CHARS));

    if (shouldOcr) {
      let ocrIndex = ocrCache.get(i);
      if (!ocrIndex) {
        const page = await pdf.pdfjsDoc.getPage(i + 1);
        ocrIndex = await ocrPage(page, 200, (label, pct) => {
          onProgress?.({ page: i + 1, total, label: `OCR local · Página ${i + 1}/${total} · ${label}`, pct: (i + pct) / total });
        });
        ocrCache.set(i, ocrIndex);
      } else {
        onProgress?.({ page: i + 1, total, label: `Buscando datos en OCR de la página ${i + 1}/${total}`, pct: (i + 0.5) / total });
      }
      addDetected(ocrIndex, i, pageFound, true, knownCodes);
      await addNer(ocrIndex, i, pageFound);
    }

    const pageBoxes = options.existingBoxes.filter((b) => b.pageIndex === i);
    for (const m of pageFound) {
      const alreadyRedacted = m.boxes.every((mb) => pageBoxes.some((rb) => coverageRatio(mb, rb) > 0.75));
      if (!alreadyRedacted) allFound.push(m);
    }
  }

  return { matches: allFound, stats, nerFailure, nerSkipped, nerSkippedPages: [...nerSkippedPages] };
}

/** Aviso sobre el NER (fallo o fragmentos sin localizar), o null si no hay nada que decir. */
export function nerWarningFor(result: ScanResult): string | null {
  const notes: string[] = [];
  if (result.nerFailure) {
    notes.push(
      `El NER local falló y se desactivó para este análisis (${result.nerFailure}). Las heurísticas sí se ejecutaron en todas las páginas; revisa los nombres manualmente.`,
    );
  }
  if (result.nerSkipped) {
    notes.push(
      `El NER no pudo localizar con seguridad ${result.nerSkipped} fragmento(s) en las páginas ${result.nerSkippedPages.join(', ')}. Revísalas manualmente; las heurísticas sí se ejecutaron.`,
    );
  }
  return notes.length ? notes.join(' ') : null;
}

/**
 * Aviso de confianza baja: nombres que solo encajan por forma o direcciones que no proceden
 * de un tipo de vía reconocido.
 */
export function lowConfidenceNotice(result: ScanResult): string | null {
  const { matches, stats } = result;
  const nameHits = matches.filter((m) => m.category === 'name').length;
  const addressHits = matches.filter((m) => m.category === 'address').length;
  const weak = (nameHits > 0 && stats.dictNameHits === 0) || (addressHits > 0 && stats.addressHits < addressHits);
  return matches.length > 0 && weak
    ? `Se han propuesto ${matches.length} coincidencias que no encajan del todo con el diccionario de nombres y vías: revísalas antes de censurar.`
    : null;
}
