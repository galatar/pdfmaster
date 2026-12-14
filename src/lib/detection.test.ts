import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { lowConfidenceNotice, nerWarningFor, scanDocument, type ScanOptions } from './detection';
import { ocrBlocksToTextIndex } from './ocr';
import { loadPdf } from './pdfOperations';
import type { LoadedPdf, RedactionBox } from '../types';

/** PDF con una página por elemento de `pages`; una página sin líneas queda en blanco (escaneada). */
async function makePdf(pages: string[][]): Promise<LoadedPdf> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([595, 842]);
    lines.forEach((line, i) => page.drawText(line, { x: 60, y: 760 - i * 30, size: 12, font }));
  }
  return loadPdf(await doc.save(), 'prueba.pdf');
}

function baseOptions(over: Partial<ScanOptions> = {}): ScanOptions {
  return {
    categories: ['name', 'dni', 'email'],
    customTerms: [],
    wholeWord: true,
    ocrMode: 'off',
    ocrAvailable: false,
    useNer: false,
    existingBoxes: [],
    textCache: new Map(),
    ocrCache: new Map(),
    ...over,
  };
}

describe('scanDocument', () => {
  it('encuentra los datos de todas las páginas y no repite lo que ya está censurado', async () => {
    const pdf = await makePdf([['Titular: Maria Garcia Lopez', 'DNI: 12345678Z'], ['Correo: ana@example.com']]);
    const first = await scanDocument(pdf, baseOptions());
    expect(first.matches.map((m) => [m.pageIndex, m.category, m.text])).toEqual([
      [0, 'name', 'Maria Garcia Lopez'],
      [0, 'dni', '12345678Z'],
      [1, 'email', 'ana@example.com'],
    ]);

    const dni = first.matches.find((m) => m.category === 'dni')!;
    const existingBoxes: RedactionBox[] = dni.boxes.map((r, i) => ({ id: `b${i}`, pageIndex: 0, color: 'black', ...r }));
    const second = await scanDocument(pdf, baseOptions({ existingBoxes }));
    expect(second.matches.map((m) => m.category)).toEqual(['name', 'email']);
    await pdf.pdfjsDoc.destroy();
  });

  it('si el NER falla, lo apaga para el resto de la pasada y conserva las heurísticas', async () => {
    const pdf = await makePdf([['Titular: Maria Garcia Lopez'], ['DNI: 12345678Z']]);
    let calls = 0;
    const result = await scanDocument(
      pdf,
      baseOptions({
        useNer: true,
        detectPeople: async () => {
          calls++;
          throw new Error('modelo ausente');
        },
      }),
    );
    expect(calls).toBe(1);
    expect(result.nerFailure).toBe('modelo ausente');
    expect(result.matches.map((m) => m.text)).toEqual(['Maria Garcia Lopez', '12345678Z']);
    expect(nerWarningFor(result)).toMatch(/falló y se desactivó.*modelo ausente/);
    await pdf.pdfjsDoc.destroy();
  });

  it('añade los nombres del NER sin duplicar los que ya encontraron las heurísticas', async () => {
    const line = 'Reunion con Kristof Wojciechowski y Maria Garcia Lopez';
    const pdf = await makePdf([[`Titular: Maria Garcia Lopez`, line]]);
    const result = await scanDocument(
      pdf,
      baseOptions({
        categories: ['name'],
        useNer: true,
        detectPeople: async (text) => {
          const spans = ['Kristof Wojciechowski', 'Maria Garcia Lopez'].map((t) => {
            const start = text.indexOf(t, text.indexOf('Reunion'));
            return { start, end: start + t.length, text: t };
          });
          return { spans, skipped: 0 };
        },
      }),
    );
    const names = result.matches.map((m) => m.text);
    expect(names).toContain('Kristof Wojciechowski');
    expect(names.filter((n) => n === 'Maria Garcia Lopez')).toHaveLength(2); // una por línea
    await pdf.pdfjsDoc.destroy();
  });

  it('pasa por OCR solo las páginas escaneadas cuando el modo es «scanned»', async () => {
    const pdf = await makePdf([['Pagina con texto normal y suficiente'], []]);
    const ocrPages: number[] = [];
    const result = await scanDocument(
      pdf,
      baseOptions({
        categories: ['dni'],
        ocrMode: 'scanned',
        ocrAvailable: true,
        ocrPage: async (page) => {
          ocrPages.push(page.pageNumber);
          const scale = 2;
          return ocrBlocksToTextIndex(
            [{ paragraphs: [{ lines: [{ baseline: { x0: 200, y0: 324, x1: 400, y1: 324 }, words: [{ text: '12345678Z', bbox: { x0: 200, y0: 300, x1: 400, y1: 324 } }] }] }] }],
            scale,
            595,
            842,
          );
        },
      }),
    );
    expect(ocrPages).toEqual([2]);
    expect(result.matches.map((m) => [m.pageIndex, m.text])).toEqual([[1, '12345678Z']]);
    expect(lowConfidenceNotice(result)).toBeNull();
    await pdf.pdfjsDoc.destroy();
  });
});
