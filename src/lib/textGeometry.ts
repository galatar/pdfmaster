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
}

export interface PageTextIndex {
  text: string;
  spans: SpanGeometry[];
  viewportWidth: number;
  viewportHeight: number;
}

function isTextItem(item: unknown): item is TextItem {
  return !!item && typeof item === 'object' && 'str' in item && 'transform' in item;
}

/**
 * Construye el texto continuo de una página conservando la geometría de cada fragmento
 * para poder localizar con precisión cualquier coincidencia posterior.
 */
export function buildPageTextIndex(content: TextContent, viewport: PageViewport): PageTextIndex {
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
    };
    spans.push(span);
    prev = span;
  }

  return { text, spans, viewportWidth: viewport.width, viewportHeight: viewport.height };
}

interface PxRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function subRectForSpan(span: SpanGeometry, matchStart: number, matchEnd: number): PxRect | null {
  const localStart = Math.max(0, matchStart - span.start);
  const localEnd = Math.min(span.str.length, matchEnd - span.start);
  if (localEnd <= localStart) return null;

  // Recortar espacios vacíos al principio/final del tramo intersectado
  let s = localStart;
  let e = localEnd;
  while (s < e && /\s/.test(span.str[s])) s++;
  while (e > s && /\s/.test(span.str[e - 1])) e--;
  if (e <= s) return null;

  const len = span.str.length || 1;
  const fh = span.fontHeight;
  const padAlong = Math.min(fh * 0.14, span.width * 0.25);

  let t0 = (s / len) * span.width - padAlong;
  let t1 = (e / len) * span.width + padAlong;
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
    const rect = subRectForSpan(span, start, end);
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

/** Fusiona rectángulos normalizados que se solapan o se tocan en la misma línea. */
export function mergeNormalizedRects(rects: NormalizedRect[]): NormalizedRect[] {
  const merged = mergePxRects(
    rects.map((r) => ({
      minX: r.nx * 1000,
      minY: r.ny * 1000,
      maxX: (r.nx + r.nw) * 1000,
      maxY: (r.ny + r.nh) * 1000,
    })),
  );
  return merged.map((m) => ({
    nx: clamp(m.minX / 1000, 0, 1),
    ny: clamp(m.minY / 1000, 0, 1),
    nw: clamp((m.maxX - m.minX) / 1000, 0, 1),
    nh: clamp((m.maxY - m.minY) / 1000, 0, 1),
  }));
}
