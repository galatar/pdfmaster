import { describe, expect, it } from 'vitest';
import { ocrBlocksToTextIndex } from './ocr';
import { detectOnPage, mergeNormalizedRects } from './textGeometry';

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
    ]);
    expect(merged).toHaveLength(2);
  });

  it('fusiona de forma transitiva frases de varias palabras aunque la central tenga distinto minY', () => {
    // Simula "Maria Jose Alvarez" donde "Alvarez" (con ascendente l) sube 0.001 más
    // que "Maria" y se ordena antes por minY: sin fusión transitiva quedaba partido en 2.
    const merged = mergeNormalizedRects([
      { nx: 0.1, ny: 0.2, nw: 0.1, nh: 0.02 }, // Maria
      { nx: 0.205, ny: 0.2, nw: 0.08, nh: 0.022 }, // Jose (con descendente)
      { nx: 0.29, ny: 0.199, nw: 0.12, nh: 0.02 }, // Alvarez
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].nx).toBeCloseTo(0.1, 3);
    expect(merged[0].nx + merged[0].nw).toBeCloseTo(0.41, 3);
  });
});
