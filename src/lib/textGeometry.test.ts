import { describe, expect, it } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { ocrBlocksToTextIndex } from './ocr';
import { openPdfjs } from './pdfjs';
import {
  buildPageTextIndex,
  detectOnPage,
  measuringFontStack,
  mergeNormalizedRects,
  rectsForRange,
  type TextMeasurer,
} from './textGeometry';

describe('Cobertura geométrica de cajas OCR', () => {
  it('cubre el 100% del alto y ancho de los glifos reconocidos con margen anti-bordes', () => {
    const scale = 2; // 144 DPI
    const vpW = 600;
    const vpH = 800;
    // Palabra "12345678Z" sin descendentes: bbox en píxeles de canvas a escala 2
    const wordBox = { x0: 200, y0: 300, x1: 400, y1: 324 }; // 200×24 px -> 100×12 pt

    const index = ocrBlocksToTextIndex(
      [
        {
          paragraphs: [
            {
              lines: [
                {
                  baseline: { x0: 200, y0: 324, x1: 400, y1: 324 },
                  words: [{ text: '12345678Z', bbox: wordBox }],
                },
              ],
            },
          ],
        },
      ],
      scale,
      vpW,
      vpH,
    );

    const found = detectOnPage(index);
    expect(found).toHaveLength(1);
    expect(found[0].category).toBe('dni');
    const box = found[0].boxes[0];

    const leftPt = box.nx * vpW;
    const topPt = box.ny * vpH;
    const rightPt = (box.nx + box.nw) * vpW;
    const bottomPt = (box.ny + box.nh) * vpH;

    expect(leftPt).toBeLessThan(wordBox.x0 / scale);
    expect(rightPt).toBeGreaterThan(wordBox.x1 / scale);
    // Ningún píxel superior de los dígitos puede quedar por encima de la caja
    expect(topPt).toBeLessThan(wordBox.y0 / scale);
    expect(bottomPt).toBeGreaterThan(wordBox.y1 / scale);
  });

  it('fusiona rectángulos contiguos en la misma línea', () => {
    const merged = mergeNormalizedRects([
      { nx: 0.1, ny: 0.2, nw: 0.1, nh: 0.02 },
      { nx: 0.202, ny: 0.2, nw: 0.1, nh: 0.02 },
      { nx: 0.1, ny: 0.5, nw: 0.1, nh: 0.02 },
    ], { width: 1000, height: 1000 });
    expect(merged).toHaveLength(2);
  });

  it('mide en puntos: en una página vertical fusiona palabras cercanas de la misma línea', () => {
    // A4 vertical: dos palabras de 12 pt de alto separadas 8 pt (menos de 0,8 × alto)
    const page = { width: 595, height: 842 };
    const word = (x: number, w: number) => ({ nx: x / page.width, ny: 400 / page.height, nw: w / page.width, nh: 12 / page.height });
    expect(mergeNormalizedRects([word(100, 50), word(158, 60)], page)).toHaveLength(1);
    // Y no fusiona si la separación supera ese umbral
    expect(mergeNormalizedRects([word(100, 50), word(165, 60)], page)).toHaveLength(2);
  });

  it('fusiona de forma transitiva frases de varias palabras aunque la central tenga distinto minY', () => {
    // Simula "Maria Jose Alvarez" donde "Alvarez" (con ascendente l) sube 0.001 más
    // que "Maria" y se ordena antes por minY: sin fusión transitiva quedaba partido en 2.
    const merged = mergeNormalizedRects([
      { nx: 0.1, ny: 0.2, nw: 0.1, nh: 0.02 }, // Maria
      { nx: 0.205, ny: 0.2, nw: 0.08, nh: 0.022 }, // Jose (con descendente)
      { nx: 0.29, ny: 0.199, nw: 0.12, nh: 0.02 }, // Alvarez
    ], { width: 1000, height: 1000 });
    expect(merged).toHaveLength(1);
    expect(merged[0].nx).toBeCloseTo(0.1, 3);
    expect(merged[0].nx + merged[0].nw).toBeCloseTo(0.41, 3);
  });
});

describe('Cobertura de cajas sobre texto con fuentes proporcionales', () => {
  // Mide con un canvas real, como hace el navegador. En Node no hay canvas global.
  const ctx = createCanvas(1, 1).getContext('2d');
  const measure: TextMeasurer = (text, fontFamily) => {
    ctx.font = `100px ${measuringFontStack(fontFamily)}`;
    return ctx.measureText(text).width;
  };

  const casos: Array<[StandardFonts, string, string]> = [
    [StandardFonts.Helvetica, 'Paciente: Maria Jose Alvarez', 'Maria Jose Alvarez'],
    [StandardFonts.Helvetica, 'Titular: WWWWWW iiiiii Mmmmm', 'Mmmmm'],
    [StandardFonts.Helvetica, 'Lllllllllliiiiiiiiii: Wenceslao Munoz', 'Wenceslao Munoz'],
    [StandardFonts.Helvetica, 'DNI del interesado: 12345678Z', '12345678Z'],
    [StandardFonts.HelveticaBold, 'Firmado por: Wenceslao Martinez', 'Wenceslao Martinez'],
    [StandardFonts.TimesRoman, 'Notificaciones a: Wilhelmina Lillo', 'Wilhelmina Lillo'],
    [StandardFonts.Courier, 'Titular: Mmmmm iiiii Juan', 'Juan'],
  ];

  for (const [fontName, line, target] of casos) {
    it(`cubre «${target}» en «${line}» (${fontName})`, async () => {
      const size = 12;
      const x = 50;
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(fontName);
      doc.addPage([595, 842]).drawText(line, { x, y: 700, size, font });
      const pdf = await openPdfjs(await doc.save());
      const page = await pdf.getPage(1);
      const vp = page.getViewport({ scale: 1 });
      const index = buildPageTextIndex(await page.getTextContent(), vp, measure);

      const start = index.text.indexOf(target);
      const [box, ...rest] = rectsForRange(index, start, start + target.length);
      expect(rest).toHaveLength(0);

      // Extensión real del dato según las métricas de la propia fuente del PDF
      const realStart = x + font.widthOfTextAtSize(line.slice(0, line.indexOf(target)), size);
      const realEnd = realStart + font.widthOfTextAtSize(target, size);
      const boxStart = box.nx * vp.width;
      const boxEnd = (box.nx + box.nw) * vp.width;

      expect(boxStart).toBeLessThanOrEqual(realStart);
      expect(boxEnd).toBeGreaterThanOrEqual(realEnd);
      // Sin tapar de más: como mucho medio cuerpo de letra a cada lado
      expect(realStart - boxStart).toBeLessThan(size * 0.5);
      expect(boxEnd - realEnd).toBeLessThan(size * 0.5);
      await pdf.destroy();
    });
  }
});
