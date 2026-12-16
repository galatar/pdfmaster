import { PDFDict, PDFDocument, PDFName, PDFStream, degrees } from 'pdf-lib';
import { drawHatch } from './hatch';
import { openPdfjs, pdfjsLib, type PDFPageProxy } from './pdfjs';
import {
  copyStandardMetadata,
  findUnreachableObjects,
  inspectPdf,
  removeUnreachableObjects,
  scrubMetadata,
  stripPageHiddenData,
} from './pdfSecurity';
import type {
  AnonymizeOptions,
  AnonymizeVerification,
  LoadedPdf,
  PageItem,
  RedactionBox,
  Rotation,
} from '../types';
import { uid } from './utils';

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
  toDataURL?(type?: string, quality?: number): string;
  toBuffer?(mime: string, quality?: number): Uint8Array;
}

export type CanvasFactory = (width: number, height: number) => CanvasLike;

export function defaultCanvasFactory(width: number, height: number): CanvasLike {
  if (typeof document === 'undefined') {
    throw new Error('No hay canvas disponible en este entorno.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function normalizeRotation(angle: number): Rotation {
  const norm = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  return norm as Rotation;
}

/**
 * Carga un PDF de forma segura: PDF.js recibe una copia independiente del buffer
 * para que pdf-lib conserve los bytes originales intactos.
 */
export async function loadPdf(
  inputBytes: Uint8Array,
  name: string,
  password?: string,
): Promise<LoadedPdf> {
  const bytes = new Uint8Array(inputBytes.byteLength);
  bytes.set(inputBytes);

  const pdfjsDoc = await openPdfjs(bytes, password);
  // Si algo falla después de abrirlo con PDF.js, se libera: si no, el documento y su worker
  // se quedarían en memoria sin que nadie pueda cerrarlos.
  try {
    let libDoc: PDFDocument | null = null;
    let encryptedFallback = false;

    try {
      libDoc = await PDFDocument.load(bytes, {
        updateMetadata: false,
        throwOnInvalidObject: false,
      });
      if (libDoc.context.trailerInfo.Encrypt !== undefined) {
        encryptedFallback = true;
        libDoc = null;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/encrypt/i.test(msg) || (err as { name?: string })?.name === 'EncryptedPDFError') {
        // PDF.js ya lo descifró (contraseña vacía o facilitada): operamos reconstruyendo páginas.
        encryptedFallback = true;
        libDoc = null;
      } else {
        throw new Error(`No se pudo leer la estructura del PDF: ${msg}`);
      }
    }

    const pageSizes: Array<{ width: number; height: number }> = [];
    for (let i = 1; i <= pdfjsDoc.numPages; i++) {
      const page = await pdfjsDoc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      pageSizes.push({ width: vp.width, height: vp.height });
    }

    return {
      id: uid('pdf'),
      name,
      size: bytes.byteLength,
      bytes,
      libDoc,
      pdfjsDoc,
      pageCount: pdfjsDoc.numPages,
      pageSizes,
      encryptedFallback,
    };
  } catch (err) {
    await pdfjsDoc.destroy().catch(() => undefined);
    throw err;
  }
}

export function createPageItems(pdf: LoadedPdf, indices?: number[]): PageItem[] {
  const list = indices ?? Array.from({ length: pdf.pageCount }, (_, i) => i);
  return list.map((i) => ({
    id: uid('page'),
    sourceId: pdf.id,
    sourceName: pdf.name,
    sourcePageIndex: i,
    rotation: 0,
    width: pdf.pageSizes[i]?.width ?? 595.28,
    height: pdf.pageSizes[i]?.height ?? 841.89,
  }));
}

export function createBlankPageItem(
  width: number,
  height: number,
  sourceName = 'Página en blanco',
): PageItem {
  return {
    id: uid('blank'),
    sourceId: 'blank',
    sourceName,
    sourcePageIndex: -1,
    rotation: 0,
    width,
    height,
    isBlank: true,
  };
}

export function displaySize(item: PageItem): { width: number; height: number } {
  return item.rotation % 180 === 0
    ? { width: item.width, height: item.height }
    : { width: item.height, height: item.width };
}

export interface RasterizeOptions {
  dpi: number;
  boxes?: RedactionBox[];
  imageFormat: 'jpeg' | 'png';
  extraRotation?: number;
  redactionLabel?: string;
  maxDimension?: number;
  createCanvas?: CanvasFactory;
}

export interface RasterizedPage {
  imageBytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
  widthPt: number;
  heightPt: number;
  scale: number;
}

function canvasToBytes(
  canvas: CanvasLike,
  format: 'jpeg' | 'png',
): { bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' } {
  const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
  if (typeof canvas.toBuffer === 'function') {
    const buf = canvas.toBuffer(mimeType, 0.92);
    return { bytes: new Uint8Array(buf), mimeType };
  }
  if (typeof canvas.toDataURL === 'function') {
    const dataUrl = canvas.toDataURL(mimeType, 0.92);
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    if (typeof atob === 'function') {
      const binary = atob(base64);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return { bytes: out, mimeType };
    }
    return { bytes: new Uint8Array(Buffer.from(base64, 'base64')), mimeType };
  }
  throw new Error('El canvas no permite exportar la imagen.');
}

/**
 * Renderiza una página a alta resolución y quema las cajas de censura en los píxeles.
 * El texto o los vectores debajo de las cajas quedan destruidos de forma irreversible.
 */
export async function rasterizePage(
  pdfjsPage: PDFPageProxy,
  options: RasterizeOptions,
): Promise<RasterizedPage> {
  const maxDim = options.maxDimension ?? 4096;
  const rotation = normalizeRotation(pdfjsPage.rotate + (options.extraRotation ?? 0));
  const baseVp = pdfjsPage.getViewport({ scale: 1, rotation });
  let scale = options.dpi / 72;
  if (Math.max(baseVp.width, baseVp.height) * scale > maxDim) {
    scale = maxDim / Math.max(baseVp.width, baseVp.height);
  }

  const viewport = pdfjsPage.getViewport({ scale, rotation });
  const factory = options.createCanvas ?? defaultCanvasFactory;
  const canvas = factory(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo crear el contexto 2D del canvas.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const renderTask = pdfjsPage.render({
    canvas: canvas as unknown as HTMLCanvasElement,
    canvasContext: ctx,
    viewport,
    intent: 'print',
    background: '#ffffff',
    annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  } as Parameters<PDFPageProxy['render']>[0]);

  await renderTask.promise;

  const boxes = options.boxes ?? [];
  for (const box of boxes) {
    // Sangrado de 1–2 px para que ningún borde anti-aliased del texto quede visible
    const x = Math.floor(box.nx * canvas.width) - 1;
    const y = Math.floor(box.ny * canvas.height) - 1;
    const w = Math.ceil(box.nw * canvas.width) + 2;
    const h = Math.ceil(box.nh * canvas.height) + 2;
    if (box.color === 'hatch') {
      drawHatch(ctx, x, y, w, h, scale);
      continue;
    }
    ctx.fillStyle = box.color === 'white' ? '#ffffff' : '#000000';
    ctx.fillRect(x, y, w, h);

    if (options.redactionLabel && box.color === 'black' && h >= 14 && w >= 48) {
      const fontSize = Math.min(h * 0.55, 22);
      ctx.fillStyle = '#d4d4d8';
      ctx.font = `600 ${fontSize}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const maxTextWidth = w - 8;
      if (ctx.measureText(options.redactionLabel).width <= maxTextWidth) {
        ctx.fillText(options.redactionLabel, x + w / 2, y + h / 2);
      }
    }
  }

  const { bytes, mimeType } = canvasToBytes(canvas, options.imageFormat);

  // Liberar memoria del canvas lo antes posible en documentos largos
  canvas.width = 1;
  canvas.height = 1;

  return {
    imageBytes: bytes,
    mimeType,
    widthPt: viewport.width / scale,
    heightPt: viewport.height / scale,
    scale,
  };
}

async function insertRasterizedPage(
  out: PDFDocument,
  index: number,
  raster: RasterizedPage,
): Promise<void> {
  const image =
    raster.mimeType === 'image/png'
      ? await out.embedPng(raster.imageBytes)
      : await out.embedJpg(raster.imageBytes);
  const page = out.insertPage(index, [raster.widthPt, raster.heightPt]);
  page.drawImage(image, {
    x: 0,
    y: 0,
    width: raster.widthPt,
    height: raster.heightPt,
  });
}

export interface BuildOptions {
  stripMetadata?: boolean;
  rasterDpi?: number;
  createCanvas?: CanvasFactory;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Reconstruye un PDF nuevo a partir de una lista ordenada de PageItem (de uno o varios orígenes,
 * con duplicados, páginas en blanco y rotaciones independientes).
 */
export async function buildDocumentFromItems(
  items: PageItem[],
  sources: Map<string, LoadedPdf>,
  options: BuildOptions = {},
): Promise<Uint8Array> {
  if (items.length === 0) {
    throw new Error('El documento debe tener al menos una página.');
  }

  const out = await PDFDocument.create({ updateMetadata: false });
  const total = items.length;
  let done = 0;
  const report = async () => {
    options.onProgress?.(done, total);
    // Cedemos el hilo para que la interfaz pueda pintar el progreso
    await new Promise((r) => setTimeout(r, 0));
  };

  await report();

  // Agrupamos tramos consecutivos del mismo origen sin índices repetidos para copiar en lote.
  let i = 0;
  while (i < items.length) {
    const item = items[i];

    if (item.isBlank) {
      const page = out.addPage([item.width, item.height]);
      if (item.rotation !== 0) page.setRotation(degrees(item.rotation));
      i++;
      done++;
      await report();
      continue;
    }

    const source = sources.get(item.sourceId);
    if (!source) {
      throw new Error(`No se encontró el PDF de origen "${item.sourceName}". Vuelve a cargarlo.`);
    }

    if (!source.libDoc) {
      // Origen cifrado: reconstruimos la página renderizándola con PDF.js ya descifrado.
      const pdfjsPage = await source.pdfjsDoc.getPage(item.sourcePageIndex + 1);
      const raster = await rasterizePage(pdfjsPage, {
        dpi: options.rasterDpi ?? 150,
        imageFormat: 'jpeg',
        extraRotation: item.rotation,
        createCanvas: options.createCanvas,
      });
      await insertRasterizedPage(out, out.getPageCount(), raster);
      i++;
      done++;
      await report();
      continue;
    }

    const batchIndices: number[] = [];
    const batchItems: PageItem[] = [];
    const seen = new Set<number>();
    let j = i;
    while (
      j < items.length &&
      !items[j].isBlank &&
      items[j].sourceId === item.sourceId &&
      !seen.has(items[j].sourcePageIndex)
    ) {
      seen.add(items[j].sourcePageIndex);
      batchIndices.push(items[j].sourcePageIndex);
      batchItems.push(items[j]);
      j++;
    }

    const copied = await out.copyPages(source.libDoc, batchIndices);
    for (let k = 0; k < copied.length; k++) {
      const page = copied[k];
      const extra = batchItems[k].rotation;
      if (extra !== 0) {
        const base = page.getRotation().angle;
        page.setRotation(degrees(normalizeRotation(base + extra)));
      }
      out.addPage(page);
    }
    i = j;
    done += copied.length;
    await report();
  }

  if (options.stripMetadata) {
    scrubMetadata(out);
  } else {
    const firstWithMeta = items.find((it) => !it.isBlank && sources.get(it.sourceId)?.libDoc);
    if (firstWithMeta) {
      copyStandardMetadata(sources.get(firstWithMeta.sourceId)!.libDoc!, out);
    }
  }

  return saveWithoutOrphans(out);
}

/**
 * Guarda el documento tras borrar los objetos que ya no cuelgan de él. pdf-lib escribe
 * todos los objetos de su contexto, y sin este paso una página sustituida, una anotación
 * quitada o un campo de formulario borrado seguirían dentro del archivo.
 */
async function saveWithoutOrphans(out: PDFDocument): Promise<Uint8Array> {
  // Incrusta antes las imágenes y fuentes pendientes: hasta entonces sus objetos no existen.
  await out.flush();
  removeUnreachableObjects(out);
  return out.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
}

export interface MergeEntry {
  pdf: LoadedPdf;
  indices: number[];
}

export async function mergePdfs(
  entries: MergeEntry[],
  options: BuildOptions = {},
): Promise<Uint8Array> {
  if (entries.length === 0) throw new Error('Añade al menos un PDF.');
  const sources = new Map<string, LoadedPdf>();
  const items: PageItem[] = [];
  for (const entry of entries) {
    sources.set(entry.pdf.id, entry.pdf);
    items.push(...createPageItems(entry.pdf, entry.indices));
  }
  return buildDocumentFromItems(items, sources, options);
}

export interface AnonymizeExtra {
  redactionLabel?: string;
  createCanvas?: CanvasFactory;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Anonimiza un PDF reconstruyéndolo en un documento completamente nuevo (elimina objetos
 * huérfanos, revisiones previas, adjuntos, XMP, formularios y scripts del archivo original)
 * y aplanando a imagen las páginas con censuras para destruir el contenido oculto.
 */
export async function anonymizePdf(
  pdf: LoadedPdf,
  boxes: RedactionBox[],
  options: AnonymizeOptions,
  extra: AnonymizeExtra = {},
): Promise<{ bytes: Uint8Array; verification: AnonymizeVerification }> {
  const total = pdf.pageCount;
  const boxesByPage = new Map<number, RedactionBox[]>();
  for (const b of boxes) {
    const arr = boxesByPage.get(b.pageIndex) ?? [];
    arr.push(b);
    boxesByPage.set(b.pageIndex, arr);
  }

  const mustRasterize = (index: number): boolean =>
    options.flattenAll || !pdf.libDoc || (boxesByPage.get(index)?.length ?? 0) > 0;

  const rasterizedPages: number[] = [];
  for (let i = 0; i < total; i++) {
    if (mustRasterize(i)) rasterizedPages.push(i);
  }

  const out = await PDFDocument.create({ updateMetadata: false });
  let done = 0;
  const report = async () => {
    extra.onProgress?.(done, total);
    await new Promise((r) => setTimeout(r, 0));
  };
  await report();

  if (pdf.libDoc) {
    // Copiar únicamente las páginas que NO se van a rasterizar, preservando posiciones.
    // Copiamos todas primero y sustituimos las rasterizadas. Las páginas sustituidas quedan
    // como objetos huérfanos en el contexto: saveWithoutOrphans las borra antes de guardar.
    const allIndices = Array.from({ length: total }, (_, i) => i);
    const copied = await out.copyPages(pdf.libDoc, allIndices);
    for (const p of copied) out.addPage(p);

    for (let i = 0; i < total; i++) {
      if (mustRasterize(i)) {
        const pdfjsPage = await pdf.pdfjsDoc.getPage(i + 1);
        const raster = await rasterizePage(pdfjsPage, {
          dpi: options.rasterDpi,
          boxes: boxesByPage.get(i) ?? [],
          imageFormat: options.imageFormat,
          redactionLabel: extra.redactionLabel,
          createCanvas: extra.createCanvas,
        });
        out.removePage(i);
        await insertRasterizedPage(out, i, raster);
      } else {
        stripPageHiddenData(out.getPage(i), {
          removeAnnotations: options.removeAnnotations,
          removeForms: options.removeForms,
        });
      }
      done++;
      if (done % 5 === 0 || done === total) await report();
    }
  } else {
    for (let i = 0; i < total; i++) {
      const pdfjsPage = await pdf.pdfjsDoc.getPage(i + 1);
      const raster = await rasterizePage(pdfjsPage, {
        dpi: options.rasterDpi,
        boxes: boxesByPage.get(i) ?? [],
        imageFormat: options.imageFormat,
        redactionLabel: extra.redactionLabel,
        createCanvas: extra.createCanvas,
      });
      await insertRasterizedPage(out, i, raster);
      done++;
      await report();
    }
  }

  // Giro pedido en el visor: solo cambia /Rotate, el contenido (y la censura) no se toca.
  for (const [key, angle] of Object.entries(options.pageRotations ?? {})) {
    const index = Number(key);
    if (!angle || !Number.isInteger(index) || index < 0 || index >= total) continue;
    const page = out.getPage(index);
    page.setRotation(degrees(normalizeRotation(page.getRotation().angle + angle)));
  }

  // El documento nuevo nunca hereda adjuntos, JS, AcroForm ni XMP del catálogo original.
  out.catalog.delete(PDFName.of('Metadata'));
  if (options.stripMetadata) {
    scrubMetadata(out);
  } else if (pdf.libDoc) {
    copyStandardMetadata(pdf.libDoc, out);
  }

  const bytes = await saveWithoutOrphans(out);
  const verification = await verifyAnonymized(bytes, rasterizedPages);
  return { bytes, verification };
}

/**
 * Vuelve a abrir el PDF generado y comprueba de forma independiente que no quedan
 * metadatos, comentarios, formularios, adjuntos ni texto extraíble en las páginas aplanadas.
 */
export async function verifyAnonymized(
  bytes: Uint8Array,
  rasterizedPages: number[],
): Promise<AnonymizeVerification> {
  const pdfjsDoc = await openPdfjs(bytes);
  let libDoc: PDFDocument | null = null;
  try {
    libDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    libDoc = null;
  }

  const report = await inspectPdf(pdfjsDoc, libDoc);
  // Si pdf-lib no puede releer el archivo, no se puede garantizar que esté limpio.
  const orphanObjectCount = libDoc ? countStoredOrphans(libDoc) : Number.POSITIVE_INFINITY;
  let residualTextOnRasterizedPages = false;

  for (const pageIndex of rasterizedPages) {
    if (pageIndex < 0 || pageIndex >= pdfjsDoc.numPages) continue;
    const page = await pdfjsDoc.getPage(pageIndex + 1);
    const content = await page.getTextContent();
    const text = content.items
      .map((it) => ('str' in it ? it.str : ''))
      .join('')
      .trim();
    if (text.length > 0) residualTextOnRasterizedPages = true;
  }

  await pdfjsDoc.destroy();

  return {
    metadataCount: report.metadata.length,
    annotationCount: report.annotationCount,
    formFieldCount: report.formFieldCount,
    embeddedFileCount: report.embeddedFiles.length,
    hasJavaScript: report.hasJavaScript,
    hasXmp: report.hasXmp,
    rasterizedPages,
    residualTextOnRasterizedPages,
    orphanObjectCount,
  };
}

/**
 * Huérfanos de un PDF ya guardado. Los object streams y las tablas xref en flujo son
 * contenedores del propio formato: no cuelgan del catálogo, pero no son contenido.
 */
function countStoredOrphans(doc: PDFDocument): number {
  return findUnreachableObjects(doc).filter((ref) => {
    const obj = doc.context.lookup(ref);
    const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : undefined;
    const type = dict?.get(PDFName.of('Type'));
    return type !== PDFName.of('ObjStm') && type !== PDFName.of('XRef');
  }).length;
}
