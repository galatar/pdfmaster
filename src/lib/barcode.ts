/**
 * Localiza códigos de barras lineales (Code 128, Code 39, EAN...) en una página renderizada,
 * en horizontal o girados 90° (los del margen). No los descodifica: para censurar basta con
 * saber dónde están.
 *
 * Un código de barras es un grupo de barras oscuras, todas de la misma longitud y alineadas,
 * muy juntas entre sí y bastante más largas que la distancia entre ellas. Se recorre la imagen
 * línea a línea (columnas para barras verticales, filas para las horizontales), se buscan
 * tramos oscuros largos y se agrupan los que empiezan y acaban en el mismo sitio.
 *
 * Lo que descarta: el texto (los palos de las letras están más separados en proporción a su
 * altura y no forman 15 seguidos), las líneas de las tablas (son barras sueltas) y las cajas
 * negras de censura (una sola barra demasiado ancha).
 */

export interface BarcodeBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Cluster {
  /** Inicio y fin del tramo oscuro de la primera barra (a lo largo de la barra). */
  a: number;
  b: number;
  minA: number;
  maxB: number;
  firstLine: number;
  lastLine: number;
  bars: number;
  barWidth: number;
  minBarWidth: number;
  maxBarWidth: number;
  minGap: number;
  maxGap: number;
}

const MIN_BARS = 15;

/** Busca códigos de barras en una imagen RGBA renderizada a `dpi`. */
export function findBarcodesInImage(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  dpi: number,
): BarcodeBox[] {
  const dark = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < dark.length; i++, p += 4) {
    // Luminancia; lo transparente cuenta como blanco.
    const lum = (pixels[p] * 299 + pixels[p + 1] * 587 + pixels[p + 2] * 114) / 1000;
    dark[i] = pixels[p + 3] > 127 && lum < 128 ? 1 : 0;
  }
  const mm = dpi / 25.4;
  const params = {
    minBarLength: Math.max(12, Math.round(2.5 * mm)),
    maxGap: Math.max(4, Math.round(2 * mm)),
    tolerance: Math.max(2, Math.round(0.3 * mm)),
    maxBarWidth: Math.max(4, Math.round(2 * mm)),
    margin: Math.max(2, Math.round(0.6 * mm)),
  };

  const vertical = scan(dark, params, (line, along) => along * width + line, width, height);
  const horizontal = scan(dark, params, (line, along) => line * width + along, height, width);
  const boxes: BarcodeBox[] = [
    ...vertical.map((c) => ({ minX: c.lineStart, maxX: c.lineEnd, minY: c.alongStart, maxY: c.alongEnd })),
    ...horizontal.map((c) => ({ minX: c.alongStart, maxX: c.alongEnd, minY: c.lineStart, maxY: c.lineEnd })),
  ];
  return boxes.map((b) => ({
    minX: Math.max(0, b.minX - params.margin),
    minY: Math.max(0, b.minY - params.margin),
    maxX: Math.min(width, b.maxX + params.margin),
    maxY: Math.min(height, b.maxY + params.margin),
  }));
}

interface ScanParams {
  minBarLength: number;
  maxGap: number;
  tolerance: number;
  maxBarWidth: number;
}

interface Found {
  lineStart: number;
  lineEnd: number;
  alongStart: number;
  alongEnd: number;
}

/**
 * Recorre `lines` líneas de `along` píxeles. `index(line, along)` da la posición en `dark`.
 * Las barras van a lo largo de `along`; el código se extiende a través de las líneas.
 */
function scan(
  dark: Uint8Array,
  p: ScanParams,
  index: (line: number, along: number) => number,
  lines: number,
  along: number,
): Found[] {
  const found: Found[] = [];
  let active: Cluster[] = [];

  const close = (c: Cluster) => {
    const span = c.lastLine - c.firstLine + 1;
    const pitch = span / c.bars;
    const length = c.maxB - c.minA;
    const minBar = Math.min(c.minBarWidth, c.barWidth);
    // Las simbologías lineales mezclan barras y espacios finos y gruesos; una fila de letras
    // iguales («IIIIII») tiene todas las barras y los huecos iguales.
    const varied = c.maxBarWidth >= 1.8 * minBar || c.maxGap >= 1.8 * c.minGap;
    // Muchas barras, ninguna demasiado ancha y mucho más largas que la separación entre ellas.
    if (c.bars < MIN_BARS || !varied || c.maxBarWidth > p.maxBarWidth || length < 2.5 * pitch) return;
    // Los espacios de un código de barras están limpios. En un texto claro sobre fondo oscuro
    // (la cabecera de una tabla), el «espacio» que cruza cada letra sigue casi todo oscuro.
    let spaceDark = 0;
    let spaceLines = 0;
    for (let line = c.firstLine; line <= c.lastLine; line++) {
      let count = 0;
      for (let k = c.minA; k < c.maxB; k++) count += dark[index(line, k)];
      const frac = count / length;
      if (frac < 0.8) {
        spaceDark += frac;
        spaceLines++;
      }
    }
    if (spaceLines > 0 && spaceDark / spaceLines > 0.3) return;

    // Extender hacia los lados: las barras de los extremos pueden haber quedado fuera del grupo
    // (si tocan algo y su tramo es distinto). Se sigue mientras la franja central de las barras
    // sea barra (oscura entera) o espacio (casi clara), hasta un hueco mayor que maxGap.
    const inner = (line: number) => {
      let count = 0;
      const from = c.minA + p.tolerance;
      const to = c.maxB - p.tolerance;
      for (let k = from; k < to; k++) count += dark[index(line, k)];
      return count / Math.max(1, to - from);
    };
    const extend = (start: number, step: 1 | -1) => {
      let lastBar = start;
      for (let line = start + step; line >= 0 && line < lines; line += step) {
        const frac = inner(line);
        if (frac >= 0.9) lastBar = line;
        else if (frac > 0.35) break;
        if (Math.abs(line - lastBar) > p.maxGap) break;
      }
      return lastBar;
    };
    const firstLine = extend(c.firstLine, -1);
    const lastLine = extend(c.lastLine, 1);
    found.push({ lineStart: firstLine, lineEnd: lastLine + 1, alongStart: c.minA, alongEnd: c.maxB });
  };

  for (let line = 0; line < lines; line++) {
    // Tramos oscuros largos de esta línea.
    let runStart = -1;
    for (let k = 0; k <= along; k++) {
      const isDark = k < along && dark[index(line, k)] === 1;
      if (isDark && runStart < 0) runStart = k;
      else if (!isDark && runStart >= 0) {
        if (k - runStart >= p.minBarLength) addRun(runStart, k, line);
        runStart = -1;
      }
    }
    // Los grupos que llevan demasiado sin barra se cierran.
    const still: Cluster[] = [];
    for (const c of active) {
      if (c.lastLine < line - p.maxGap) close(c);
      else still.push(c);
    }
    active = still;
  }
  for (const c of active) close(c);
  return mergeCollinear(found, p.maxGap * 4, p.tolerance);

  function addRun(a: number, b: number, line: number) {
    // Vale también un tramo que cubre la barra entera y sigue: es una barra que toca algo (el
    // texto de debajo, una caja) y su tramo oscuro sale más largo.
    const t = p.tolerance;
    const both = (x: Cluster) => Math.abs(x.a - a) <= t && Math.abs(x.b - b) <= t;
    const covers = (x: Cluster) => a <= x.a + t && b >= x.b - t;
    const c = active.find((x) => x.lastLine < line && both(x)) ?? active.find((x) => x.lastLine < line && covers(x));
    if (!c) {
      active.push({
        a,
        b,
        minA: a,
        maxB: b,
        firstLine: line,
        lastLine: line,
        bars: 1,
        barWidth: 1,
        minBarWidth: Infinity,
        maxBarWidth: 1,
        minGap: Infinity,
        maxGap: 0,
      });
      return;
    }
    if (c.lastLine === line - 1) {
      c.barWidth++;
    } else {
      const gap = line - c.lastLine - 1;
      c.minGap = Math.min(c.minGap, gap);
      c.maxGap = Math.max(c.maxGap, gap);
      c.minBarWidth = Math.min(c.minBarWidth, c.barWidth);
      c.bars++;
      c.barWidth = 1;
    }
    c.maxBarWidth = Math.max(c.maxBarWidth, c.barWidth);
    if (both(c)) {
      c.minA = Math.min(c.minA, a);
      c.maxB = Math.max(c.maxB, b);
    }
    c.lastLine = line;
  }
}

/** Une trozos del mismo código (misma franja, uno a continuación del otro). */
function mergeCollinear(found: Found[], maxDistance: number, tolerance: number): Found[] {
  const sorted = [...found].sort((x, y) => x.lineStart - y.lineStart);
  const out: Found[] = [];
  for (const f of sorted) {
    const prev = out.find(
      (o) =>
        Math.abs(o.alongStart - f.alongStart) <= tolerance * 2 &&
        Math.abs(o.alongEnd - f.alongEnd) <= tolerance * 2 &&
        f.lineStart - o.lineEnd <= maxDistance &&
        f.lineStart >= o.lineStart,
    );
    if (prev) {
      prev.lineEnd = Math.max(prev.lineEnd, f.lineEnd);
      prev.alongStart = Math.min(prev.alongStart, f.alongStart);
      prev.alongEnd = Math.max(prev.alongEnd, f.alongEnd);
    } else {
      out.push({ ...f });
    }
  }
  return out;
}
