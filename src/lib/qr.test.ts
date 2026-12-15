import { describe, expect, it } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { scanDocument } from './detection';
import { loadPdf, type CanvasLike } from './pdfOperations';
import { detectCodesOnPage } from './qr';
import type { NormalizedRect } from '../types';

const nodeCanvas = (w: number, h: number): CanvasLike => createCanvas(w, h) as unknown as CanvasLike;

const CODE = 'IVVH3XTJP4J56RHLAYPDEIPW64';
const URL_QR = `https://pfirma.ejemplo.es/verifirma/code/${CODE}`;

/** Página A4 con un QR incrustado como imagen y otro dibujado con rectángulos vectoriales. */
async function makeQrPdf(): Promise<{ bytes: Uint8Array; image: NormalizedRect; vector: NormalizedRect }> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Documento firmado: verifique en la sede electronica', { x: 60, y: 760, size: 12, font });
  page.drawText(`Referencia ${CODE}`, { x: 60, y: 700, size: 10, font });

  // QR como imagen: 1 px por módulo, como los que pone iText en los pies de firma.
  const png = await QRCode.toBuffer(URL_QR, { margin: 0, scale: 1, errorCorrectionLevel: 'M' });
  const img = await doc.embedPng(png);
  const imgSize = 60;
  page.drawImage(img, { x: 500, y: 40, width: imgSize, height: imgSize });

  // QR vectorial: un rectángulo por módulo.
  const qr = QRCode.create('https://sede.ejemplo.es/validar?csv=ZX81SPECTRUM48K', { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const mod = 2;
  const x0 = 80;
  const y0 = 300;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) {
        page.drawRectangle({ x: x0 + c * mod, y: y0 + (n - 1 - r) * mod, width: mod, height: mod, color: rgb(0, 0, 0) });
      }
    }
  }
  const side = n * mod;
  return {
    bytes: await doc.save(),
    image: { nx: 500 / 595, ny: (842 - 40 - imgSize) / 842, nw: imgSize / 595, nh: imgSize / 842 },
    vector: { nx: x0 / 595, ny: (842 - y0 - side) / 842, nw: side / 595, nh: side / 842 },
  };
}

/** El rectángulo encontrado cubre el QR entero sin pasarse demasiado. */
function expectCovers(found: NormalizedRect, qr: NormalizedRect) {
  const eps = 0.002;
  expect(found.nx).toBeLessThanOrEqual(qr.nx + eps);
  expect(found.ny).toBeLessThanOrEqual(qr.ny + eps);
  expect(found.nx + found.nw).toBeGreaterThanOrEqual(qr.nx + qr.nw - eps);
  expect(found.ny + found.nh).toBeGreaterThanOrEqual(qr.ny + qr.nh - eps);
  expect(found.nw).toBeLessThan(qr.nw * 1.5);
  expect(found.nh).toBeLessThan(qr.nh * 1.5);
}

describe('detectCodesOnPage: QR', () => {
  it('encuentra los QR de imagen y los vectoriales de la misma página', async () => {
    const fixture = await makeQrPdf();
    const pdf = await loadPdf(fixture.bytes, 'qr.pdf');
    const page = await pdf.pdfjsDoc.getPage(1);
    const { qr: hits, barcodes } = await detectCodesOnPage(page, { createCanvas: nodeCanvas });
    expect(barcodes).toEqual([]);
    expect(hits.map((h) => h.data).sort()).toEqual(
      ['https://sede.ejemplo.es/validar?csv=ZX81SPECTRUM48K', URL_QR].sort(),
    );
    expectCovers(hits.find((h) => h.data === URL_QR)!.rect, fixture.image);
    expectCovers(hits.find((h) => h.data !== URL_QR)!.rect, fixture.vector);
    await pdf.pdfjsDoc.destroy();
  });

  it('lee un QR denso de 1,5 cm como el del pie de firma de la US', async () => {
    const data = 'https://pfirma.ejemplo.es/verifirma/code/F1uPpW3f790N%2BsNAe7nNmw%3D%3D';
    const qr = QRCode.create(data, { errorCorrectionLevel: 'H' });
    expect(qr.modules.size).toBeGreaterThanOrEqual(41);
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const png = await QRCode.toBuffer(data, { margin: 0, scale: 1, errorCorrectionLevel: 'H' });
    page.drawImage(await doc.embedPng(png), { x: 500, y: 110, width: 43, height: 43 });
    const pdf = await loadPdf(await doc.save(), 'denso.pdf');
    const { qr: hits } = await detectCodesOnPage(await pdf.pdfjsDoc.getPage(1), { createCanvas: nodeCanvas });
    expect(hits.map((h) => h.data)).toEqual([data]);
    await pdf.pdfjsDoc.destroy();
  });

  it('no encuentra nada en una página sin QR', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([595, 842]).drawText('Sin codigos', { x: 60, y: 760, size: 12, font });
    const pdf = await loadPdf(await doc.save(), 'vacio.pdf');
    expect(await detectCodesOnPage(await pdf.pdfjsDoc.getPage(1), { createCanvas: nodeCanvas })).toEqual({
      qr: [],
      barcodes: [],
    });
    await pdf.pdfjsDoc.destroy();
  });
});

describe('scanDocument con QR y códigos de verificación', () => {
  it('propone los QR y, con el código leído del QR, su aparición en el texto', async () => {
    const pdf = await loadPdf((await makeQrPdf()).bytes, 'qr.pdf');
    const result = await scanDocument(pdf, {
      categories: ['csv', 'qr'],
      customTerms: [],
      wholeWord: true,
      ocrMode: 'off',
      ocrAvailable: false,
      useNer: false,
      existingBoxes: [],
      textCache: new Map(),
      ocrCache: new Map(),
      createCanvas: nodeCanvas,
    });
    const summary = result.matches.map((m) => [m.category, m.text]);
    expect(summary).toContainEqual(['qr', `QR: ${URL_QR}`]);
    expect(summary).toContainEqual(['qr', 'QR: https://sede.ejemplo.es/validar?csv=ZX81SPECTRUM48K']);
    // La línea «Referencia IVVH…» no tiene etiqueta: se reconoce porque el código viene en el QR.
    expect(summary).toContainEqual(['csv', CODE]);
    await pdf.pdfjsDoc.destroy();
  });
});

/** Barras de anchura pseudoaleatoria (1 a 4 módulos), como un Code 128. */
function barPattern(count: number): number[] {
  const widths: number[] = [];
  let seed = 7;
  for (let i = 0; i < count * 2; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    widths.push(1 + (seed % 4));
  }
  return widths; // alterna barra, espacio, barra...
}

describe('detectCodesOnPage: códigos de barras', () => {
  it('localiza uno horizontal al pie y otro girado en el margen', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText('Documento con codigos de barras', { x: 60, y: 760, size: 12, font });
    const mod = 0.6;
    // Horizontal: barras verticales de 14 pt de alto.
    let x = 150;
    barPattern(40).forEach((w, i) => {
      if (i % 2 === 0) page.drawRectangle({ x, y: 30, width: w * mod, height: 14, color: rgb(0, 0, 0) });
      x += w * mod;
    });
    const hRect = { nx: 150 / 595, ny: (842 - 44) / 842, nw: (x - 150) / 595, nh: 14 / 842 };
    // En el margen: barras horizontales de 12 pt de largo, apiladas hacia arriba.
    let y = 300;
    barPattern(40).forEach((w, i) => {
      if (i % 2 === 0) page.drawRectangle({ x: 14, y, width: 12, height: w * mod, color: rgb(0, 0, 0) });
      y += w * mod;
    });
    const vRect = { nx: 14 / 595, ny: (842 - y) / 842, nw: 12 / 595, nh: (y - 300) / 842 };

    const pdf = await loadPdf(await doc.save(), 'barras.pdf');
    const { qr, barcodes } = await detectCodesOnPage(await pdf.pdfjsDoc.getPage(1), { createCanvas: nodeCanvas });
    expect(qr).toEqual([]);
    expect(barcodes).toHaveLength(2);
    const horizontal = barcodes.find((b) => b.nw > b.nh)!;
    const vertical = barcodes.find((b) => b.nh > b.nw)!;
    expectCovers(horizontal, hRect);
    expectCovers(vertical, vRect);
    await pdf.pdfjsDoc.destroy();
  });

  it('no confunde con códigos el texto, las tablas ni las cajas negras', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('ESCRITO DE SUBSANACION DE LA SOLICITUD DE TELETRABAJO', { x: 40, y: 780, size: 18, font: bold });
    page.drawText('IIIIIIIIIIIIIIIIIIIIIIIIIIIIIIII lllllllllllllllllllllllll', { x: 40, y: 740, size: 16, font: bold });
    for (let i = 0; i < 20; i++) {
      page.drawText('Gestion completa de las fases procedimentales de TFEs adscritas al Departamento, illlll', {
        x: 40,
        y: 700 - i * 14,
        size: 11,
        font: regular,
      });
    }
    // Tabla: líneas verticales y horizontales.
    for (let c = 0; c <= 6; c++) page.drawLine({ start: { x: 40 + c * 80, y: 100 }, end: { x: 40 + c * 80, y: 300 }, thickness: 1 });
    for (let r = 0; r <= 8; r++) page.drawLine({ start: { x: 40, y: 100 + r * 25 }, end: { x: 520, y: 100 + r * 25 }, thickness: 1 });
    // Cajas negras de censura una al lado de otra.
    for (let k = 0; k < 6; k++) page.drawRectangle({ x: 60 + k * 70, y: 40, width: 60, height: 12, color: rgb(0, 0, 0) });

    const pdf = await loadPdf(await doc.save(), 'texto.pdf');
    const { barcodes } = await detectCodesOnPage(await pdf.pdfjsDoc.getPage(1), { createCanvas: nodeCanvas });
    expect(barcodes).toEqual([]);
    await pdf.pdfjsDoc.destroy();
  });
});
