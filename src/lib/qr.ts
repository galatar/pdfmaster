/**
 * Localiza los códigos QR y de barras de una página. Se renderiza la página entera, así se
 * encuentran tanto los incrustados como imagen como los dibujados con rectángulos vectoriales.
 * Los QR se leen con jsQR (un código por pasada: cada uno encontrado se borra de la imagen y se
 * vuelve a buscar); los de barras, con `findBarcodesInImage`, que solo los localiza.
 */
import jsQR from 'jsqr';
import { findBarcodesInImage } from './barcode';
import { pdfjsLib, type PDFPageProxy } from './pdfjs';
import { defaultCanvasFactory, type CanvasFactory } from './pdfOperations';
import { clamp } from './utils';
import type { NormalizedRect } from '../types';

export interface QrHit {
  /** Contenido del QR (texto o URL); vacío si es binario. */
  data: string;
  rect: NormalizedRect;
}

interface PxBox {
  data: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Resolución de la búsqueda. jsQR necesita unos 2 px por módulo: a 150 ppp no leía un QR de
 * 1,5 cm con 45 módulos (los de la Universidad de Sevilla); a 200 ppp sí.
 */
export const CODE_SCAN_DPI = 200;
const MAX_QR_PER_PAGE = 8;
const MAX_CANVAS_SIDE = 3000;

/**
 * Una pasada de jsQR sobre un trozo de la imagen. Devuelve el código con su caja en
 * coordenadas de la imagen completa, o null.
 */
function scanRegion(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): PxBox | null {
  let data = pixels;
  if (rx !== 0 || ry !== 0 || rw !== width || rh !== height) {
    data = new Uint8ClampedArray(rw * rh * 4);
    for (let y = 0; y < rh; y++) {
      const from = ((ry + y) * width + rx) * 4;
      data.set(pixels.subarray(from, from + rw * 4), y * rw * 4);
    }
  }
  const code = jsQR(data, rw, rh, { inversionAttempts: 'dontInvert' });
  if (!code) return null;
  const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = code.location;
  const xs = [a.x, b.x, c.x, d.x].map((v) => v + rx);
  const ys = [a.y, b.y, c.y, d.y].map((v) => v + ry);
  // Margen de un módulo y pico: las esquinas de jsQR van al borde de los módulos y el
  // suavizado del renderizado deja medio píxel gris alrededor.
  const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const margin = side / (17 + 4 * code.version) + 2;
  const box: PxBox = {
    data: code.data,
    minX: Math.max(0, Math.floor(Math.min(...xs) - margin)),
    minY: Math.max(0, Math.floor(Math.min(...ys) - margin)),
    maxX: Math.min(width, Math.ceil(Math.max(...xs) + margin)),
    maxY: Math.min(height, Math.ceil(Math.max(...ys) + margin)),
  };
  return box.maxX > box.minX && box.maxY > box.minY ? box : null;
}

/**
 * Busca QR en una imagen RGBA. Modifica `pixels`: pinta de blanco cada código encontrado
 * para que la pasada siguiente encuentre el próximo.
 *
 * jsQR lee un código por pasada y, si hay dos en la misma imagen, puede mezclar sus patrones
 * de esquina y no leer ninguno. Por eso, tras la pasada a página completa, se repasa por zonas
 * solapadas (media anchura por un tercio de altura, avanzando un cuarto y un sexto): cualquier
 * QR de hasta un cuarto de la anchura cabe entero en alguna zona, casi siempre solo. Si las
 * zonas encuentran algo, se repite la pasada completa por si quedaba uno grande.
 *
 * jsQR es lo caro. Antes se buscan, con una pasada barata, los patrones de esquina del QR: sin
 * ninguno no se llama a jsQR, y en las zonas solo se llama donde queda alguno sin leer.
 */
export function findQrCodesInImage(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  maxCodes = MAX_QR_PER_PAGE,
): PxBox[] {
  const found: PxBox[] = [];
  let candidates = finderPatternCandidates(pixels, width, height);
  if (candidates.length === 0) return found;
  // Un candidato que ya cae dentro de un QR leído (borrado, ahora blanco) no cuenta.
  const pending = () => {
    candidates = candidates.filter(({ x, y }) => pixels[(y * width + x) * 4] < 128);
    return candidates;
  };
  const drain = (rx: number, ry: number, rw: number, rh: number) => {
    while (found.length < maxCodes) {
      const box = scanRegion(pixels, width, height, rx, ry, rw, rh);
      if (!box) return;
      found.push(box);
      for (let y = box.minY; y < box.maxY; y++) {
        pixels.fill(255, (y * width + box.minX) * 4, (y * width + box.maxX) * 4);
      }
    }
  };

  // 1. Recorte alrededor de cada grupo de patrones de esquina: barato y con un solo QR dentro.
  for (const r of candidateRegions(candidates, width, height)) {
    if (pending().some((c) => c.x >= r.x && c.x < r.x + r.w && c.y >= r.y && c.y < r.y + r.h)) drain(r.x, r.y, r.w, r.h);
  }
  // 2. Página completa, por si algún QR no cabía en su recorte.
  if (pending().length > 0) drain(0, 0, width, height);
  const before = found.length;
  const tw = Math.ceil(width / 2);
  const th = Math.ceil(height / 3);
  for (let ty = 0; ty + th <= height + Math.ceil(height / 6); ty += Math.ceil(height / 6)) {
    for (let tx = 0; tx + tw <= width + Math.ceil(width / 4); tx += Math.ceil(width / 4)) {
      const x = Math.min(tx, width - tw);
      const y = Math.min(ty, height - th);
      if (pending().some((c) => c.x >= x && c.x < x + tw && c.y >= y && c.y < y + th)) drain(x, y, tw, th);
    }
  }
  if (found.length > before && pending().length > 0) drain(0, 0, width, height);
  return found;
}

/**
 * Agrupa los patrones de esquina cercanos (los tres de un mismo QR) y devuelve un recorte por
 * grupo con margen para el resto del código. Si del grupo se vieron menos de tres patrones, el
 * margen es mayor: el QR puede extenderse hacia el que falta.
 */
function candidateRegions(
  candidates: Array<{ x: number; y: number; module: number }>,
  width: number,
  height: number,
): Array<{ x: number; y: number; w: number; h: number }> {
  const groups: Array<{ minX: number; minY: number; maxX: number; maxY: number; module: number; corners: Set<string> }> = [];
  for (const c of candidates) {
    const near = groups.find(
      (g) => c.x >= g.minX - 60 * g.module && c.x <= g.maxX + 60 * g.module && c.y >= g.minY - 60 * g.module && c.y <= g.maxY + 60 * g.module,
    );
    const corner = `${Math.round(c.x / (4 * c.module))},${Math.round(c.y / (4 * c.module))}`;
    if (near) {
      near.minX = Math.min(near.minX, c.x);
      near.minY = Math.min(near.minY, c.y);
      near.maxX = Math.max(near.maxX, c.x);
      near.maxY = Math.max(near.maxY, c.y);
      near.corners.add(corner);
    } else {
      groups.push({ minX: c.x, minY: c.y, maxX: c.x, maxY: c.y, module: c.module, corners: new Set([corner]) });
    }
  }
  return groups.map((g) => {
    const pad = (g.corners.size >= 3 ? 10 : 40) * g.module;
    const x = Math.max(0, Math.floor(g.minX - pad));
    const y = Math.max(0, Math.floor(g.minY - pad));
    return {
      x,
      y,
      w: Math.min(width, Math.ceil(g.maxX + pad)) - x,
      h: Math.min(height, Math.ceil(g.maxY + pad)) - y,
    };
  });
}

/** ¿Cinco tramos en proporción 1:1:3:1:1? Devuelve el tamaño del módulo o 0. */
function finderRatio(a: number, b: number, c: number, d: number, e: number): number {
  const m = (a + b + c + d + e) / 7;
  if (m < 1.2) return 0;
  const tol = Math.max(1, 0.5 * m);
  const ok =
    Math.abs(a - m) <= tol &&
    Math.abs(b - m) <= tol &&
    Math.abs(c - 3 * m) <= 1.5 * tol &&
    Math.abs(d - m) <= tol &&
    Math.abs(e - m) <= tol;
  return ok ? m : 0;
}

/** Comprobación cruzada: la columna que pasa por el centro también es 1:1:3:1:1. */
function verticalFinderAt(pixels: Uint8ClampedArray, width: number, height: number, x: number, y: number, m: number): boolean {
  const dark = (yy: number) => pixels[(yy * width + x) * 4] < 128;
  if (!dark(y)) return false;
  const limit = Math.ceil(m * 5);
  const walk = (step: 1 | -1) => {
    // Tramos desde el centro hacia fuera: centro oscuro, claro, oscuro.
    const lens = [0, 0, 0];
    let yy = y;
    for (let part = 0; part < 3; part++) {
      const want = part !== 1;
      while (yy >= 0 && yy < height && dark(yy) === want && lens[part] <= limit) {
        lens[part]++;
        yy += step;
      }
      if (lens[part] === 0 || lens[part] > limit) return null;
    }
    return lens;
  };
  const up = walk(-1);
  const down = walk(1);
  if (!up || !down) return false;
  const vm = finderRatio(up[2], up[1], up[0] + down[0] - 1, down[1], down[2]);
  return vm > 0 && Math.abs(vm - m) <= 0.5 * m;
}

/**
 * Centros de posibles patrones de esquina de QR: cinco tramos oscuro-claro-oscuro-claro-oscuro
 * en proporción 1:1:3:1:1 en la fila y también en la columna que pasa por su centro, en al
 * menos dos filas del mismo sitio. Es un filtro previo: si alguna letra lo pasa, solo cuesta
 * una pasada de jsQR de más.
 */
export function finderPatternCandidates(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): Array<{ x: number; y: number; module: number }> {
  const CELL = 16;
  const cols = Math.ceil(width / CELL);
  const hits = new Map<number, { count: number; x: number; y: number; module: number }>();
  const runs: number[] = [];
  for (let y = 0; y < height; y++) {
    runs.length = 0;
    let start = 0;
    let isDark = pixels[y * width * 4] < 128;
    const firstDark = isDark;
    for (let x = 1; x <= width; x++) {
      const d = x < width && pixels[(y * width + x) * 4] < 128;
      if (x === width || d !== isDark) {
        runs.push(x - start);
        start = x;
        isDark = d;
      }
    }
    // Recorrer los tramos oscuros como posible inicio del patrón.
    let pos = 0;
    for (let i = 0; i + 4 < runs.length; i++) {
      const dark = (i % 2 === 0) === firstDark;
      if (dark) {
        const [a, b, c, d, e] = [runs[i], runs[i + 1], runs[i + 2], runs[i + 3], runs[i + 4]];
        const m = finderRatio(a, b, c, d, e);
        const cx = Math.floor(pos + a + b + c / 2);
        if (m > 0 && verticalFinderAt(pixels, width, height, cx, y, m)) {
          const key = Math.floor(y / CELL) * cols + Math.floor(cx / CELL);
          const h = hits.get(key);
          if (h) h.count++;
          else hits.set(key, { count: 1, x: cx, y, module: m });
        }
      }
      pos += runs[i];
    }
  }
  return [...hits.values()].filter((h) => h.count >= 2).map(({ x, y, module }) => ({ x, y, module }));
}

export interface PageCodes {
  qr: QrHit[];
  /** Códigos de barras: solo su posición (no se descodifican). */
  barcodes: NormalizedRect[];
}

/**
 * Renderiza la página (con su rotación) y devuelve sus QR y sus códigos de barras en
 * coordenadas normalizadas. Los de barras se buscan después de borrar los QR encontrados.
 */
export async function detectCodesOnPage(
  page: PDFPageProxy,
  options: { dpi?: number; createCanvas?: CanvasFactory; qr?: boolean; barcodes?: boolean } = {},
): Promise<PageCodes> {
  const wantQr = options.qr ?? true;
  const wantBarcodes = options.barcodes ?? true;
  if (!wantQr && !wantBarcodes) return { qr: [], barcodes: [] };
  const base = page.getViewport({ scale: 1 });
  let scale = (options.dpi ?? CODE_SCAN_DPI) / 72;
  if (Math.max(base.width, base.height) * scale > MAX_CANVAS_SIDE) {
    scale = MAX_CANVAS_SIDE / Math.max(base.width, base.height);
  }
  const viewport = page.getViewport({ scale });
  const width = Math.ceil(viewport.width);
  const height = Math.ceil(viewport.height);
  const canvas = (options.createCanvas ?? defaultCanvasFactory)(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo crear el canvas para buscar códigos QR y de barras.');
  const toRect = (b: { minX: number; minY: number; maxX: number; maxY: number }): NormalizedRect => ({
    nx: clamp(b.minX / width, 0, 1),
    ny: clamp(b.minY / height, 0, 1),
    nw: clamp((b.maxX - b.minX) / width, 0, 1),
    nh: clamp((b.maxY - b.minY) / height, 0, 1),
  });
  try {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    await page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: ctx,
      viewport,
      intent: 'print',
      background: '#ffffff',
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
    } as Parameters<PDFPageProxy['render']>[0]).promise;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    // findQrCodesInImage borra los QR de `pixels`: así no confunden al buscador de barras.
    const qr = wantQr
      ? findQrCodesInImage(pixels, width, height).map((b) => ({ data: b.data, rect: toRect(b) }))
      : [];
    const dpi = scale * 72;
    const barcodes = wantBarcodes ? findBarcodesInImage(pixels, width, height, dpi).map(toRect) : [];
    return { qr, barcodes };
  } finally {
    // Liberar la memoria del canvas cuanto antes (Safari la retiene).
    canvas.width = 1;
    canvas.height = 1;
  }
}
