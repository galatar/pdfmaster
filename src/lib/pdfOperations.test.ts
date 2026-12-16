import { describe, expect, it } from 'vitest';
import {
  PDFDocument,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { inflateSync } from 'node:zlib';
import {
  anonymizePdf,
  buildDocumentFromItems,
  createBlankPageItem,
  createPageItems,
  loadPdf,
  mergePdfs,
  verifyAnonymized,
  type CanvasLike,
} from './pdfOperations';
import { openPdfjs } from './pdfjs';
import { InvalidPasswordError, PasswordRequiredError } from './pdfjs';
import { inspectPdf } from './pdfSecurity';
import { buildPageTextIndex, detectOnPage } from './textGeometry';
import type { LoadedPdf, PageItem, RedactionBox } from '../types';
import { createEncryptedPdfRc4, createIncrementalPdf } from '../test-utils/fixtures';

const nodeCanvasFactory = (w: number, h: number): CanvasLike =>
  createCanvas(w, h) as unknown as CanvasLike;

async function extractPagesText(bytes: Uint8Array): Promise<string[]> {
  const doc = await openPdfjs(bytes);
  const texts: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    texts.push(tc.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  await doc.destroy();
  return texts;
}

function bytesToLatin1(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

/**
 * Bytes del archivo más el contenido descomprimido de todos sus flujos (Flate), incluidos
 * los object streams. Buscar en los bytes crudos no basta: pdf-lib comprime casi todo.
 */
function decodedPdf(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes);
  const latin1 = raw.toString('latin1');
  const parts = [latin1];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(latin1)) !== null) {
    const start = m.index + m[0].length;
    const end = latin1.indexOf('endstream', start);
    if (end < 0) break;
    try {
      parts.push(inflateSync(raw.subarray(start, end)).toString('latin1'));
    } catch {
      // Flujo sin comprimir o con otro filtro (p. ej. JPEG)
    }
  }
  return parts.join('\n');
}

/**
 * ¿Aparece el texto en el PDF? Como cadena literal o en hexadecimal, tanto en Latin-1
 * (texto de página) como en UTF-16BE (metadatos y campos, como los escribe pdf-lib).
 */
function pdfContains(decoded: string, text: string): boolean {
  const latin1Hex = Buffer.from(text, 'latin1').toString('hex');
  const utf16Hex = [...text].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  return [text, latin1Hex, utf16Hex].some(
    (needle) => decoded.includes(needle) || decoded.includes(needle.toUpperCase()),
  );
}

async function makeSensitivePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const p1 = doc.addPage([595.28, 841.89]);
  const lines: Array<[string, number]> = [
    ['INFORME MEDICO CONFIDENCIAL', 780],
    ['Paciente: Maria Jose Alvarez', 740],
    ['DNI: 12345678Z', 710],
    ['Email: maria.alvarez@correo.es', 680],
    ['Telefono: +34 612 345 678', 650],
    ['IBAN: ES91 2100 0418 4502 0005 1332', 620],
    ['Diagnostico publico: revision anual normal.', 580],
  ];
  for (const [line, y] of lines) {
    p1.drawText(line, { x: 50, y, size: 12, font, color: rgb(0, 0, 0) });
  }

  const p2 = doc.addPage([595.28, 841.89]);
  p2.setRotation(degrees(90));
  p2.drawText('PAGINA_DOS_TEXTO_PUBLICO', { x: 50, y: 700, size: 14, font });

  const p3 = doc.addPage([841.89, 595.28]);
  p3.drawText('PAGINA_TRES_ANEXO', { x: 60, y: 500, size: 14, font });

  // Metadatos estándar + personalizados
  doc.setTitle('Historial Privado');
  doc.setAuthor('Dra. Secreta Lopez');
  doc.setSubject('Datos medicos');
  doc.setKeywords(['salud', 'privado']);
  doc.setCreator('AppSecreta');
  doc.setProducer('ProducerSecreto');
  doc.setCreationDate(new Date('2024-03-10T10:30:00Z'));
  doc.setModificationDate(new Date('2025-01-15T08:00:00Z'));
  const infoRef = doc.context.trailerInfo.Info;
  const infoDict = doc.context.lookup(infoRef!, PDFDict);
  infoDict.set(PDFName.of('Department'), PDFString.of('Psiquiatria'));

  // XMP con autor
  const xmp = `<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>Dra. Secreta XMP</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const xmpStream = doc.context.stream(xmp, {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmpStream));

  // Anotación de comentario con autor y contenido privado
  const annot = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Text',
    Rect: [100, 500, 120, 520],
    Contents: PDFString.of('Comentario interno del medico'),
    T: PDFString.of('Dra. Secreta'),
    Name: 'Comment',
  });
  p1.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));

  // Campo de formulario con valor sensible
  const form = doc.getForm();
  const tf = form.createTextField('medico_firma');
  tf.setText('Dra. Secreta Lopez');
  tf.addToPage(p3, { x: 60, y: 450, width: 200, height: 20 });

  // Archivo adjunto privado
  await doc.attach(new TextEncoder().encode('SECRETO_ADJUNTO_12345').buffer as ArrayBuffer, 'notas_internas.txt', {
    mimeType: 'text/plain',
    description: 'Notas internas',
  });

  // JavaScript en el árbol Names
  const jsAction = doc.context.obj({
    Type: 'Action',
    S: 'JavaScript',
    JS: PDFString.of("app.alert('hola');"),
  });
  const namesDict = doc.context.obj({
    JavaScript: doc.context.obj({
      Names: [PDFHexString.fromText('init'), doc.context.register(jsAction)],
    }),
  });
  doc.catalog.set(PDFName.of('Names'), doc.context.register(namesDict));

  return doc.save();
}

async function makeSimplePdf(prefix: string, pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([400, 600]);
    p.drawText(`${prefix}_PAGE_${i}`, { x: 40, y: 500, size: 16, font });
  }
  doc.setAuthor('Autor Simple');
  doc.setTitle(`Doc ${prefix}`);
  return doc.save();
}

describe('loadPdf e inspección de privacidad', () => {
  it('mantiene intacto el buffer para pdf-lib y detecta todos los datos ocultos', async () => {
    const raw = await makeSensitivePdf();
    const loaded = await loadPdf(raw, 'historial.pdf');

    expect(loaded.pageCount).toBe(3);
    expect(loaded.libDoc).not.toBeNull();
    // Si PDF.js hubiera detachado el buffer, bytes.byteLength sería 0:
    expect(loaded.bytes.byteLength).toBe(raw.byteLength);
    expect(loaded.pageSizes[0].width).toBeCloseTo(595.28, 1);
    // Página 2 rotada 90° -> ancho visual > alto visual
    expect(loaded.pageSizes[1].width).toBeGreaterThan(loaded.pageSizes[1].height);

    const report = await inspectPdf(loaded.pdfjsDoc, loaded.libDoc);
    expect(report.metadata.some((m) => m.value.includes('Dra. Secreta Lopez'))).toBe(true);
    expect(report.metadata.some((m) => m.value.includes('Psiquiatria'))).toBe(true);
    expect(report.hasXmp).toBe(true);
    expect(report.annotationCount).toBeGreaterThanOrEqual(2); // nota + widget de formulario
    expect(report.formFieldCount).toBeGreaterThanOrEqual(1);
    expect(report.embeddedFiles).toContain('notas_internas.txt');
    expect(report.hasJavaScript).toBe(true);
  });
});

describe('Detección geométrica en páginas reales', () => {
  it('localiza DNI, email, teléfono, IBAN y nombre con coordenadas correctas', async () => {
    const loaded = await loadPdf(await makeSensitivePdf(), 'historial.pdf');
    const page = await loaded.pdfjsDoc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const index = buildPageTextIndex(tc, viewport);

    const found = detectOnPage(index, { customTerms: ['María José Álvarez'] });
    const cats = found.map((f) => f.category);
    expect(cats).toContain('dni');
    expect(cats).toContain('email');
    expect(cats).toContain('phone');
    expect(cats).toContain('iban');
    expect(cats).toContain('custom');

    const dni = found.find((f) => f.category === 'dni')!;
    expect(dni.text).toBe('12345678Z');
    const box = dni.boxes[0];
    // 'DNI: ' mide ~31.7pt a tamaño 12 -> el DNI empieza alrededor de x = 82pt
    const xPt = box.nx * 595.28;
    const yTopPt = box.ny * 841.89;
    expect(xPt).toBeGreaterThan(75);
    expect(xPt).toBeLessThan(90);
    // Línea dibujada en y = 710 desde abajo -> top ≈ 841.89 - 710 - 12 ≈ 120
    expect(yTopPt).toBeGreaterThan(115);
    expect(yTopPt).toBeLessThan(126);
    expect(box.nw * 595.28).toBeGreaterThan(45);
    expect(box.nw * 595.28).toBeLessThan(65);

    const custom = found.find((f) => f.category === 'custom')!;
    expect(custom.text).toBe('Maria Jose Alvarez');
  });

  it('genera cajas válidas también en páginas rotadas 90°', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([595, 842]);
    p.setRotation(degrees(90));
    p.drawText('DNI: 12345678Z', { x: 100, y: 400, size: 12, font });
    const loaded = await loadPdf(await doc.save(), 'rot.pdf');
    const page = await loaded.pdfjsDoc.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const found = detectOnPage(buildPageTextIndex(await page.getTextContent(), vp));
    expect(found).toHaveLength(1);
    for (const b of found[0].boxes) {
      expect(b.nx).toBeGreaterThanOrEqual(0);
      expect(b.ny).toBeGreaterThanOrEqual(0);
      expect(b.nx + b.nw).toBeLessThanOrEqual(1.001);
      expect(b.ny + b.nh).toBeLessThanOrEqual(1.001);
      // Tras rotar 90°, el texto horizontal pasa a ser vertical: nw pequeño, nh grande
      expect(b.nh * vp.height).toBeGreaterThan(b.nw * vp.width);
    }
  });
});

describe('Unir y organizar páginas', () => {
  it('une dos PDFs completos o por rangos preservando orden y limpiando metadatos', async () => {
    const a = await loadPdf(await makeSimplePdf('AAA', 3), 'a.pdf');
    const b = await loadPdf(await makeSimplePdf('BBB', 2), 'b.pdf');

    const mergedAll = await mergePdfs(
      [
        { pdf: a, indices: [0, 1, 2] },
        { pdf: b, indices: [0, 1] },
      ],
      { stripMetadata: true },
    );
    const textsAll = await extractPagesText(mergedAll);
    expect(textsAll).toHaveLength(5);
    expect(textsAll.map((t) => t.trim())).toEqual([
      'AAA_PAGE_1',
      'AAA_PAGE_2',
      'AAA_PAGE_3',
      'BBB_PAGE_1',
      'BBB_PAGE_2',
    ]);
    const libMerged = await PDFDocument.load(mergedAll, { updateMetadata: false });
    expect(libMerged.getAuthor()).toBeUndefined();
    expect(libMerged.getProducer()).toBeUndefined();

    const mergedRange = await mergePdfs(
      [
        { pdf: a, indices: [2, 0] },
        { pdf: b, indices: [1] },
      ],
      { stripMetadata: false },
    );
    const textsRange = await extractPagesText(mergedRange);
    expect(textsRange.map((t) => t.trim())).toEqual(['AAA_PAGE_3', 'AAA_PAGE_1', 'BBB_PAGE_2']);
    const libRange = await PDFDocument.load(mergedRange, { updateMetadata: false });
    expect(libRange.getAuthor()).toBe('Autor Simple');
  });

  it('elimina, añade en blanco, inserta de otro PDF, duplica y rota páginas', async () => {
    const a = await loadPdf(await makeSimplePdf('AAA', 3), 'a.pdf');
    const b = await loadPdf(await makeSimplePdf('BBB', 2), 'b.pdf');
    const sources = new Map<string, LoadedPdf>([
      [a.id, a],
      [b.id, b],
    ]);

    const aPages = createPageItems(a);
    const bPages = createPageItems(b);

    // Quitamos AAA_2, rotamos AAA_1 90°, insertamos blanco A4 y BBB_2, duplicamos AAA_3
    const rotatedA1: PageItem = { ...aPages[0], rotation: 90 };
    const blank = createBlankPageItem(595.28, 841.89);
    const items: PageItem[] = [rotatedA1, blank, bPages[1], aPages[2], { ...aPages[2], id: 'dup' }];

    const out = await buildDocumentFromItems(items, sources, { stripMetadata: true });
    const texts = await extractPagesText(out);
    expect(texts).toHaveLength(5);
    expect(texts[0]).toContain('AAA_PAGE_1');
    expect(texts[1].trim()).toBe(''); // página en blanco
    expect(texts[2]).toContain('BBB_PAGE_2');
    expect(texts[3]).toContain('AAA_PAGE_3');
    expect(texts[4]).toContain('AAA_PAGE_3');

    const libOut = await PDFDocument.load(out);
    expect(libOut.getPage(0).getRotation().angle).toBe(90);
    expect(libOut.getPage(1).getWidth()).toBeCloseTo(595.28, 1);
    expect(libOut.getPage(1).getHeight()).toBeCloseTo(841.89, 1);
    expect(libOut.getPage(2).getRotation().angle).toBe(0);
    // Dos copias de AAA_3 deben ser objetos de página independientes
    expect(libOut.getPage(3).ref).not.toBe(libOut.getPage(4).ref);
  });
});

describe('Anonimización y censura irreversible', () => {
  it('destruye metadatos, adjuntos, comentarios, formularios y texto censurado', async () => {
    const loaded = await loadPdf(await makeSensitivePdf(), 'historial.pdf');
    const page1 = await loaded.pdfjsDoc.getPage(1);
    const index = buildPageTextIndex(
      await page1.getTextContent(),
      page1.getViewport({ scale: 1 }),
    );
    const found = detectOnPage(index, { customTerms: ['María José Álvarez'] });

    const boxes: RedactionBox[] = found.flatMap((f) =>
      f.boxes.map((b) => ({
        ...b,
        id: `rb_${f.id}`,
        pageIndex: 0,
        color: 'black' as const,
        label: f.category,
      })),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(5);

    const { bytes, verification } = await anonymizePdf(
      loaded,
      boxes,
      {
        stripMetadata: true,
        removeAnnotations: true,
        removeForms: true,
        flattenAll: false,
        rasterDpi: 150,
        imageFormat: 'jpeg',
      },
      { createCanvas: nodeCanvasFactory },
    );

    expect(verification.metadataCount).toBe(0);
    expect(verification.annotationCount).toBe(0);
    expect(verification.formFieldCount).toBe(0);
    expect(verification.embeddedFileCount).toBe(0);
    expect(verification.hasJavaScript).toBe(false);
    expect(verification.hasXmp).toBe(false);
    expect(verification.rasterizedPages).toEqual([0]);
    expect(verification.residualTextOnRasterizedPages).toBe(false);
    expect(verification.orphanObjectCount).toBe(0);

    // Las páginas 2 y 3 NO se aplanan: conservan su texto seleccionable
    const texts = await extractPagesText(bytes);
    expect(texts[0].trim()).toBe('');
    expect(texts[1]).toContain('PAGINA_DOS_TEXTO_PUBLICO');
    expect(texts[2]).toContain('PAGINA_TRES_ANEXO');

    // Ningún dato oculto ni censurado sobrevive en el archivo resultante, ni siquiera como
    // objeto huérfano dentro de un flujo comprimido.
    const decodedIn = decodedPdf(await makeSensitivePdf());
    const decodedOut = decodedPdf(bytes);
    for (const secret of [
      'SECRETO_ADJUNTO_12345',
      'Comentario interno',
      'Psiquiatria',
      'Historial Privado',
      'notas_internas',
      'app.alert',
      'Dra. Secreta Lopez',
      'Paciente: Maria Jose Alvarez',
      'DNI: 12345678Z',
      'maria.alvarez@correo.es',
      'ES91 2100 0418 4502 0005 1332',
    ]) {
      // Control: el método de búsqueda sí encuentra cada dato en el original
      expect(pdfContains(decodedIn, secret), `original: ${secret}`).toBe(true);
      expect(pdfContains(decodedOut, secret), `salida: ${secret}`).toBe(false);
    }
    expect(pdfContains(decodedOut, 'PAGINA_DOS_TEXTO_PUBLICO')).toBe(true);

    // Comprobación visual de píxeles: dentro de la caja del DNI debe ser negro opaco,
    // mientras que el título superior sigue renderizado (texto oscuro sobre blanco).
    const outPdfjs = await openPdfjs(bytes);
    const outPage = await outPdfjs.getPage(1);
    const vp = outPage.getViewport({ scale: 2 });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height)) as unknown as Canvas;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await outPage.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport: vp,
    } as Parameters<typeof outPage.render>[0]).promise;

    const dniBox = boxes.find((b) => b.label === 'dni')!;
    const cx = Math.floor((dniBox.nx + dniBox.nw / 2) * canvas.width);
    const cy = Math.floor((dniBox.ny + dniBox.nh / 2) * canvas.height);
    const pixel = ctx.getImageData(cx, cy, 1, 1).data;
    expect(pixel[0]).toBeLessThan(25);
    expect(pixel[1]).toBeLessThan(25);
    expect(pixel[2]).toBeLessThan(25);

    // Región del título (y=780 desde abajo -> y≈50..62 desde arriba a escala 1, x=50..280)
    const titleRegion = ctx.getImageData(100, 90, 460, 30).data;
    let darkPixels = 0;
    for (let i = 0; i < titleRegion.length; i += 4) {
      if (titleRegion[i] < 100) darkPixels++;
    }
    expect(darkPixels).toBeGreaterThan(100);

    await outPdfjs.destroy();
  });

  it('elimina el historial de revisiones incrementales al reconstruir el documento', async () => {
    const incBytes = await createIncrementalPdf();
    const rawBefore = bytesToLatin1(incBytes);
    expect(rawBefore.includes('AUTOR_VIEJO_SECRETO_XYZ')).toBe(true);
    expect(rawBefore.includes('/Prev')).toBe(true);

    const loaded = await loadPdf(incBytes, 'incremental.pdf');
    const reportBefore = await inspectPdf(loaded.pdfjsDoc, loaded.libDoc);
    expect(reportBefore.metadata.some((m) => m.value === 'Autor Nuevo')).toBe(true);

    const { bytes } = await anonymizePdf(
      loaded,
      [],
      {
        stripMetadata: true,
        removeAnnotations: true,
        removeForms: true,
        flattenAll: false,
        rasterDpi: 150,
        imageFormat: 'jpeg',
      },
      { createCanvas: nodeCanvasFactory },
    );
    const decodedAfter = decodedPdf(bytes);
    expect(pdfContains(decodedAfter, 'AUTOR')).toBe(false);
    expect(pdfContains(decodedAfter, 'VIEJO')).toBe(false);
    expect(pdfContains(decodedAfter, 'Titulo Viejo')).toBe(false);
    const texts = await extractPagesText(bytes);
    expect(texts[0]).toContain('TEXTO_DE_LA_REVISION_NUEVA');
  });

  it('la caja rayada destruye el texto: sale igual que sobre una página en blanco', async () => {
    const box: RedactionBox = {
      id: 'h1',
      pageIndex: 0,
      // El texto está en x=40, línea base y=500 (desde abajo) de una página de 400×600
      nx: 0.05,
      ny: 0.12,
      nw: 0.85,
      nh: 0.08,
      color: 'hatch',
    };
    const options = {
      stripMetadata: true,
      removeAnnotations: true,
      removeForms: true,
      flattenAll: false,
      rasterDpi: 150,
      imageFormat: 'png' as const,
    };

    const withText = await loadPdf(await makeSimplePdf('RAYADO_SECRETO', 1), 'rayado.pdf');
    const { bytes, verification } = await anonymizePdf(withText, [box], options, {
      createCanvas: nodeCanvasFactory,
    });
    expect(verification.rasterizedPages).toEqual([0]);
    expect(verification.residualTextOnRasterizedPages).toBe(false);
    expect(verification.orphanObjectCount).toBe(0);
    expect(pdfContains(decodedPdf(bytes), 'RAYADO_SECRETO')).toBe(false);

    const blankDoc = await PDFDocument.create();
    blankDoc.addPage([400, 600]);
    const blank = await loadPdf(await blankDoc.save(), 'blanco.pdf');
    const { bytes: blankBytes } = await anonymizePdf(blank, [box], options, {
      createCanvas: nodeCanvasFactory,
    });

    const boxPixels = async (pdfBytes: Uint8Array) => {
      const doc = await openPdfjs(pdfBytes);
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 150 / 72 });
      const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height)) as unknown as Canvas;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport: vp,
      } as Parameters<typeof page.render>[0]).promise;
      const data = ctx
        .getImageData(
          Math.floor(box.nx * canvas.width),
          Math.floor(box.ny * canvas.height),
          Math.floor(box.nw * canvas.width),
          Math.floor(box.nh * canvas.height),
        )
        .data.slice();
      await doc.destroy();
      return data;
    };

    const a = await boxPixels(bytes);
    const b = await boxPixels(blankBytes);
    let diff = 0;
    let dark = 0;
    for (let i = 0; i < a.length; i += 4) {
      diff += Math.abs(a[i] - b[i]);
      if (a[i] < 100) dark++;
    }
    // Ni rastro del texto: la zona es idéntica a la de una página vacía con la misma caja
    expect(diff / (a.length / 4)).toBeLessThan(1);
    // Y se ven las rayas: ni caja vacía ni caja negra
    const ratio = dark / (a.length / 4);
    expect(ratio).toBeGreaterThan(0.1);
    expect(ratio).toBeLessThan(0.6);
  });

  it('aplica el giro de cada página al exportar, en páginas aplanadas y copiadas', async () => {
    const base = await PDFDocument.load(await makeSimplePdf('ROT', 3));
    base.getPage(2).setRotation(degrees(90));
    const loaded = await loadPdf(await base.save(), 'giro.pdf');

    const box: RedactionBox = {
      id: 'b1',
      pageIndex: 0,
      nx: 0.05,
      ny: 0.1,
      nw: 0.9,
      nh: 0.15,
      color: 'black',
    };
    const { bytes, verification } = await anonymizePdf(
      loaded,
      [box],
      {
        stripMetadata: true,
        removeAnnotations: true,
        removeForms: true,
        flattenAll: false,
        rasterDpi: 72,
        imageFormat: 'jpeg',
        pageRotations: { 0: 90, 1: 270, 2: 180 },
      },
      { createCanvas: nodeCanvasFactory },
    );

    const out = await PDFDocument.load(bytes);
    // Página aplanada: el giro original ya va en la imagen, se suma solo el pedido
    expect(out.getPage(0).getRotation().angle).toBe(90);
    // Páginas copiadas: el giro pedido se suma al que ya tenían
    expect(out.getPage(1).getRotation().angle).toBe(270);
    expect(out.getPage(2).getRotation().angle).toBe(270);

    expect(verification.rasterizedPages).toEqual([0]);
    expect(verification.residualTextOnRasterizedPages).toBe(false);
    expect(verification.orphanObjectCount).toBe(0);
    const texts = await extractPagesText(bytes);
    expect(texts[0]).not.toContain('ROT_PAGE_1');
    expect(texts[1]).toContain('ROT_PAGE_2');
    expect(texts[2]).toContain('ROT_PAGE_3');
  });

  it('la verificación detecta objetos huérfanos que no cuelgan del documento', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    doc.context.register(PDFString.of('DATO_HUERFANO_SECRETO'));
    const verification = await verifyAnonymized(await doc.save(), []);
    expect(verification.orphanObjectCount).toBeGreaterThan(0);
  });

  it('gestiona PDFs protegidos con contraseña mediante reconstrucción descifrada', async () => {
    const encBytes = await createEncryptedPdfRc4(
      'clave123',
      'owner456',
      'TEXTO_CIFRADO_SECRETO_987',
      'Autor Cifrado',
    );

    await expect(loadPdf(encBytes, 'enc.pdf')).rejects.toBeInstanceOf(PasswordRequiredError);
    await expect(loadPdf(encBytes, 'enc.pdf', 'mal')).rejects.toBeInstanceOf(InvalidPasswordError);

    const loaded = await loadPdf(encBytes, 'enc.pdf', 'clave123');
    expect(loaded.encryptedFallback).toBe(true);
    expect(loaded.libDoc).toBeNull();

    const { bytes, verification } = await anonymizePdf(
      loaded,
      [
        {
          id: 'box1',
          pageIndex: 0,
          nx: 0.05,
          ny: 0.08,
          nw: 0.6,
          nh: 0.05,
          color: 'black',
        },
      ],
      {
        stripMetadata: true,
        removeAnnotations: true,
        removeForms: true,
        flattenAll: false,
        rasterDpi: 120,
        imageFormat: 'jpeg',
      },
      { createCanvas: nodeCanvasFactory },
    );

    expect(verification.residualTextOnRasterizedPages).toBe(false);
    // El resultado ya no pide contraseña
    const reopened = await loadPdf(bytes, 'limpio.pdf');
    expect(reopened.encryptedFallback).toBe(false);
    expect(reopened.pageCount).toBe(1);

    // También se puede unir con otro PDF normal
    const other = await loadPdf(await makeSimplePdf('OTRO', 1), 'otro.pdf');
    const merged = await mergePdfs(
      [
        { pdf: loaded, indices: [0] },
        { pdf: other, indices: [0] },
      ],
      { stripMetadata: true, createCanvas: nodeCanvasFactory },
    );
    const mergedLoaded = await loadPdf(merged, 'merged.pdf');
    expect(mergedLoaded.pageCount).toBe(2);
  });
});
