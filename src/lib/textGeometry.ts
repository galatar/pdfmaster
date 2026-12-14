import { pdfjsLib, type PageViewport, type TextContent, type TextItem } from './pdfjs';
import { detectPiiInText, type DetectOptions } from './pii';
import type { NormalizedRect, PiiCategory } from '../types';
import { clamp, uid } from './utils';

interface SpanGeometry {
  str: string;
  start: number;
  end: number;
  originX: number;
  originY: number;
  dirX: number;
  dirY: number;
  upX: number;
  upY: number;
  width: number;
  fontHeight: number;
  hasEOL: boolean;
  /** Familia genérica que PDF.js atribuye a la fuente («sans-serif», «serif», «monospace»). */
  fontFamily?: string;
}

/** Ancho de un texto en una familia de fuente, a cualquier tamaño fijo (solo importan las proporciones). */
export type TextMeasurer = (text: string, fontFamily: string) => number;

export interface PageTextIndex {
  text: string;
  spans: SpanGeometry[];
  viewportWidth: number;
  viewportHeight: number;
  /** Si existe, sitúa cada carácter según su ancho real y no como si todos midieran igual. */
  measure?: TextMeasurer | null;
}

/**
 * PDF.js solo da la familia genérica de cada fuente. Cada navegador resuelve «sans-serif» a
 * su manera (DejaVu Sans en muchos Linux, más ancha), así que se pide primero una fuente con
 * las mismas métricas que las estándar del PDF (Helvetica, Times, Courier).
 */
const METRIC_COMPATIBLE: Record<string, string> = {
  'sans-serif': `Helvetica, Arial, 'Liberation Sans', 'Nimbus Sans', sans-serif`,
  serif: `'Times New Roman', Times, 'Liberation Serif', 'Nimbus Roman', serif`,
  monospace: `'Courier New', Courier, 'Liberation Mono', 'Nimbus Mono PS', monospace`,
};

/** Pila de fuentes con la que medir un fragmento de la familia que da PDF.js. */
export function measuringFontStack(fontFamily: string): string {
  return METRIC_COMPATIBLE[fontFamily] ?? `${fontFamily}, sans-serif`;
}

let canvasContext: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;

/** Medidor del navegador (canvas). En Node devuelve null y se usa el reparto uniforme. */
function browserMeasurer(): TextMeasurer | null {
  if (canvasContext === undefined) {
    try {
      canvasContext =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(1, 1).getContext('2d')
          : typeof document !== 'undefined'
            ? document.createElement('canvas').getContext('2d')
            : null;
    } catch {
      canvasContext = null;
    }
  }
  const ctx = canvasContext;
  if (!ctx) return null;
  return (text, fontFamily) => {
    ctx.font = `100px ${measuringFontStack(fontFamily)}`;
    return ctx.measureText(text).width;
  };
}

function isTextItem(item: unknown): item is TextItem {
  return !!item && typeof item === 'object' && 'str' in item && 'transform' in item;
}

/**
 * Construye el texto continuo de una página conservando la geometría de cada fragmento
 * para poder localizar con precisión cualquier coincidencia posterior.
 */
export function buildPageTextIndex(
  content: TextContent,
  viewport: PageViewport,
  measure: TextMeasurer | null = browserMeasurer(),
): PageTextIndex {
  let text = '';
  const spans: SpanGeometry[] = [];
  let prev: SpanGeometry | null = null;

  for (const raw of content.items) {
    if (!isTextItem(raw)) continue;
    if (!raw.str) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, raw.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(raw.height * viewport.scale) || 10;
    const dirLen = Math.hypot(tx[0], tx[1]) || 1;
    const width = Math.abs(raw.width * viewport.scale);

    // Comprobar si está en la misma línea base que el fragmento anterior
    let separator = '';
    if (prev) {
      const prevEndX = prev.originX + prev.dirX * prev.width;
      const prevEndY = prev.originY + prev.dirY * prev.width;
      const dx = tx[4] - prevEndX;
      const dy = tx[5] - prevEndY;
      const alongGap = dx * prev.dirX + dy * prev.dirY;
      const crossGap = Math.abs(dx * prev.upX + dy * prev.upY);
      const sameLine = crossGap < Math.max(prev.fontHeight, fontHeight) * 0.45;

      if (prev.hasEOL || !sameLine) {
        separator = '\n';
      } else if (/\s$/.test(prev.str) || /^\s/.test(raw.str)) {
        separator = '';
      } else if (alongGap > fontHeight * 0.12 || alongGap < -fontHeight * 0.5) {
        separator = ' ';
      } else {
        separator = '';
      }
    }

    if (separator && text.length > 0 && !text.endsWith('\n')) {
      text += separator;
    }

    const start = text.length;
    text += raw.str;
    const span: SpanGeometry = {
      str: raw.str,
      start,
      end: text.length,
      originX: tx[4],
      originY: tx[5],
      dirX: tx[0] / dirLen,
      dirY: tx[1] / dirLen,
      upX: tx[2] / fontHeight,
      upY: tx[3] / fontHeight,
      width,
      fontHeight,
      hasEOL: !!raw.hasEOL,
      fontFamily: content.styles?.[raw.fontName]?.fontFamily,
    };
    spans.push(span);
    prev = span;
  }

  return { text, spans, viewportWidth: viewport.width, viewportHeight: viewport.height, measure };
}

/**
 * Fracción del ancho del fragmento que ocupan sus primeros `count` caracteres. Con medidor,
 * según el ancho real de cada letra («W» frente a «i»); sin él, a partes iguales.
 */
function advanceFraction(
  span: SpanGeometry,
  count: number,
  measure: TextMeasurer | null | undefined,
): number {
  const len = span.str.length || 1;
  if (measure && span.fontFamily && count > 0 && count < span.str.length) {
    const total = measure(span.str, span.fontFamily);
    if (total > 0) return measure(span.str.slice(0, count), span.fontFamily) / total;
  }
  return count / len;
}

interface PxRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function subRectForSpan(
  span: SpanGeometry,
  matchStart: number,
  matchEnd: number,
  measure?: TextMeasurer | null,
): PxRect | null {
  const localStart = Math.max(0, matchStart - span.start);
  const localEnd = Math.min(span.str.length, matchEnd - span.start);
  if (localEnd <= localStart) return null;

  // Recortar espacios vacíos al principio/final del tramo intersectado
  let s = localStart;
  let e = localEnd;
  while (s < e && /\s/.test(span.str[s])) s++;
  while (e > s && /\s/.test(span.str[e - 1])) e--;
  if (e <= s) return null;

  const fh = span.fontHeight;
  const padAlong = Math.min(fh * 0.14, span.width * 0.25);

  const a0 = advanceFraction(span, s, measure) * span.width;
  const a1 = advanceFraction(span, e, measure) * span.width;
  // La fuente real del PDF casi nunca es la misma con la que medimos: el error crece hacia
  // el centro del fragmento (en los extremos la posición es exacta). Un 3 % de esa distancia
  // cubre fuentes parecidas sin tapar de más.
  const uncertainty = (t: number) => Math.min(t, span.width - t) * 0.03;
  let t0 = a0 - padAlong - uncertainty(a0);
  let t1 = a1 + padAlong + uncertainty(a1);
  // No salirnos exageradamente del fragmento salvo un pequeño margen anti-bordes
  t0 = Math.max(-fh * 0.12, t0);
  t1 = Math.min(span.width + fh * 0.12, t1);

  const b0x = span.originX + span.dirX * t0;
  const b0y = span.originY + span.dirY * t0;
  const b1x = span.originX + span.dirX * t1;
  const b1y = span.originY + span.dirY * t1;

  const ascent = fh * 0.88;
  const descent = fh * 0.24;

  const xs = [
    b0x + span.upX * ascent,
    b1x + span.upX * ascent,
    b0x - span.upX * descent,
    b1x - span.upX * descent,
  ];
  const ys = [
    b0y + span.upY * ascent,
    b1y + span.upY * ascent,
    b0y - span.upY * descent,
    b1y - span.upY * descent,
  ];

  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

function canMergeRects(a: PxRect, b: PxRect): boolean {
  const vOverlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  const minH = Math.min(a.maxY - a.minY, b.maxY - b.minY);
  const hGap = Math.max(b.minX - a.maxX, a.minX - b.maxX);
  const sameLineClose = minH > 0 && vOverlap > minH * 0.55 && hGap < minH * 0.8;
  const overlapping =
    b.minX <= a.maxX + 1 && a.minX <= b.maxX + 1 && b.minY <= a.maxY + 1 && a.minY <= b.maxY + 1;
  return sameLineClose || overlapping;
}

function mergePxRects(rects: PxRect[]): PxRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.minY - b.minY || a.minX - b.minX);
  const merged: PxRect[] = [];

  for (const r of sorted) {
    let cur: PxRect = { ...r };
    // Fusión transitiva: si el rectángulo intermedio une dos grupos ya creados,
    // absorbemos todos los que pasen a tocarlo hasta que no haya más cambios.
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < merged.length; i++) {
        const m = merged[i];
        if (canMergeRects(m, cur)) {
          cur = {
            minX: Math.min(m.minX, cur.minX),
            minY: Math.min(m.minY, cur.minY),
            maxX: Math.max(m.maxX, cur.maxX),
            maxY: Math.max(m.maxY, cur.maxY),
          };
          merged.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    merged.push(cur);
  }
  return merged;
}

export function rectsForRange(index: PageTextIndex, start: number, end: number): NormalizedRect[] {
  const pxRects: PxRect[] = [];
  for (const span of index.spans) {
    if (span.end <= start) continue;
    if (span.start >= end) break;
    const rect = subRectForSpan(span, start, end, index.measure);
    if (rect) pxRects.push(rect);
  }

  return mergePxRects(pxRects).map((r) => ({
    nx: clamp(r.minX / index.viewportWidth, 0, 1),
    ny: clamp(r.minY / index.viewportHeight, 0, 1),
    nw: clamp((r.maxX - r.minX) / index.viewportWidth, 0, 1),
    nh: clamp((r.maxY - r.minY) / index.viewportHeight, 0, 1),
  }));
}

export interface DetectedOnPage {
  id: string;
  category: PiiCategory;
  text: string;
  boxes: NormalizedRect[];
}

export function detectOnPage(index: PageTextIndex, options: DetectOptions = {}): DetectedOnPage[] {
  const spans = detectPiiInText(index.text, options);
  const results: DetectedOnPage[] = [];
  for (const s of spans) {
    const boxes = rectsForRange(index, s.start, s.end);
    if (boxes.length === 0) continue;
    results.push({ id: uid('pii'), category: s.category, text: s.text, boxes });
  }
  return results;
}

/**
 * Fusiona rectángulos normalizados con los mismos criterios que las cajas de texto. Los
 * umbrales comparan altos con distancias horizontales, así que se trabaja en puntos de la
 * página: con coordenadas normalizadas, una página vertical estira las distancias en x y
 * dejaba sin fusionar palabras de la misma línea.
 */
export function mergeNormalizedRects(
  rects: NormalizedRect[],
  page: { width: number; height: number },
): NormalizedRect[] {
  const { width, height } = page;
  const merged = mergePxRects(
    rects.map((r) => ({
      minX: r.nx * width,
      minY: r.ny * height,
      maxX: (r.nx + r.nw) * width,
      maxY: (r.ny + r.nh) * height,
    })),
  );
  return merged.map((m) => ({
    nx: clamp(m.minX / width, 0, 1),
    ny: clamp(m.minY / height, 0, 1),
    nw: clamp((m.maxX - m.minX) / width, 0, 1),
    nh: clamp((m.maxY - m.minY) / height, 0, 1),
  }));
}
