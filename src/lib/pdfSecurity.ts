import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  PDFStream,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib';
import type { PDFDocumentProxy } from './pdfjs';
import type { MetadataEntry, PrivacyReport } from '../types';

const FRIENDLY_KEYS: Record<string, string> = {
  Title: 'Título',
  Author: 'Autor',
  Subject: 'Asunto',
  Keywords: 'Palabras clave',
  Creator: 'Aplicación de origen',
  Producer: 'Productor PDF',
  CreationDate: 'Fecha de creación',
  ModDate: 'Fecha de modificación',
  Trapped: 'Trapped',
};

export function formatPdfDate(raw: string): string {
  if (!raw) return raw;
  const m = raw.match(/^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return raw;
  const [, y, mo = '01', d = '01', h, mi] = m;
  const date = `${d}/${mo}/${y}`;
  return h ? `${date} ${h}:${mi ?? '00'}` : date;
}

/**
 * Inspecciona metadatos, anotaciones, formularios, adjuntos y scripts de un PDF
 * usando PDF.js (funciona incluso en PDFs descifrados por contraseña) y pdf-lib si está disponible.
 */
export async function inspectPdf(
  pdfjsDoc: PDFDocumentProxy,
  libDoc?: PDFDocument | null,
): Promise<PrivacyReport> {
  const metadata: MetadataEntry[] = [];
  let hasXmp = false;

  try {
    const meta = (await pdfjsDoc.getMetadata()) as unknown as {
      info?: Record<string, unknown>;
      metadata?: { getRaw?: () => string; getAll?: () => Record<string, unknown> } | null;
    };
    const info = meta?.info ?? {};
    for (const [key, label] of Object.entries(FRIENDLY_KEYS)) {
      const val = info[key];
      if (typeof val === 'string' && val.trim() !== '') {
        const formatted =
          key === 'CreationDate' || key === 'ModDate' ? formatPdfDate(val) : val;
        metadata.push({ key: label, value: formatted });
      }
    }
    const custom = info.Custom;
    if (custom && typeof custom === 'object') {
      for (const [k, v] of Object.entries(custom as Record<string, unknown>)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          metadata.push({ key: `Personalizado: ${k}`, value: String(v) });
        }
      }
    }
    if (meta?.metadata) {
      hasXmp = true;
      try {
        const raw = meta.metadata.getRaw?.();
        if (raw) {
          const creatorMatch =
            raw.match(/<dc:creator>[\s\S]*?<rdf:li[^>]*>([^<]+)<\/rdf:li>/i) ??
            raw.match(/pdf:Producer[^>]*>([^<]+)</i);
          if (
            creatorMatch?.[1] &&
            !metadata.some((m) => m.value.includes(creatorMatch[1].trim()))
          ) {
            metadata.push({ key: 'Autor en XMP', value: creatorMatch[1].trim() });
          }
        }
      } catch {
        // Ignorar XMP mal formado
      }
    }
  } catch {
    // Algunos PDFs dañados no exponen metadatos
  }

  if (libDoc) {
    if (libDoc.catalog.has(PDFName.of('Metadata'))) hasXmp = true;
  }

  let annotationCount = 0;
  let hasJavaScript = false;
  try {
    const jsActions = await pdfjsDoc.getJSActions();
    if (jsActions && Object.values(jsActions).some((arr) => Array.isArray(arr) && arr.length > 0)) {
      hasJavaScript = true;
    }
  } catch {
    // noop
  }

  for (let p = 1; p <= pdfjsDoc.numPages; p++) {
    try {
      const page = await pdfjsDoc.getPage(p);
      const annots = await page.getAnnotations();
      annotationCount += annots.length;
      for (const a of annots) {
        if (a && typeof a === 'object') {
          const obj = a as Record<string, unknown>;
          if (obj.action === 'JavaScript' || (typeof obj.newWindow === 'boolean' && obj.unsafeUrl && String(obj.unsafeUrl).startsWith('javascript:'))) {
            hasJavaScript = true;
          }
        }
      }
    } catch {
      // noop
    }
  }

  let formFieldCount = 0;
  const formFieldNames: string[] = [];
  try {
    const fields = await pdfjsDoc.getFieldObjects();
    if (fields) {
      const entries = Object.values(fields).flat().filter(Boolean);
      formFieldCount = entries.length;
      for (const f of entries.slice(0, 30)) {
        const name = (f as Record<string, unknown>)?.name;
        if (typeof name === 'string') formFieldNames.push(name);
      }
    }
  } catch {
    // noop
  }

  const embeddedFiles: string[] = [];
  try {
    const attachments = (await pdfjsDoc.getAttachments()) as Record<
      string,
      { filename?: string }
    > | null;
    if (attachments) {
      for (const [key, att] of Object.entries(attachments)) {
        embeddedFiles.push(att?.filename || key);
      }
    }
  } catch {
    // noop
  }

  if (libDoc) {
    try {
      const catalog = libDoc.catalog;
      if (catalog.has(PDFName.of('AA')) || catalog.has(PDFName.of('OpenAction'))) {
        const openAction = catalog.lookup(PDFName.of('OpenAction'));
        if (catalog.has(PDFName.of('AA')) || openAction instanceof PDFDict) {
          hasJavaScript = true;
        }
      }
      const names = catalog.lookup(PDFName.of('Names'));
      if (names instanceof PDFDict && names.has(PDFName.of('JavaScript'))) {
        hasJavaScript = true;
      }
      for (const page of libDoc.getPages()) {
        if (page.node.has(PDFName.of('AA'))) hasJavaScript = true;
      }
    } catch {
      // noop
    }
  }

  return {
    metadata,
    annotationCount,
    formFieldCount,
    formFieldNames,
    embeddedFiles,
    hasJavaScript,
    hasXmp,
  };
}

/**
 * Elimina por completo el diccionario Info del trailer (incluidas fechas, productor y
 * campos personalizados) y los metadatos XMP del catálogo.
 */
export function scrubMetadata(doc: PDFDocument): void {
  try {
    doc.setTitle('');
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setCreator('');
    doc.setProducer('');
  } catch {
    // Continuar con el borrado a bajo nivel aunque algún campo esté corrupto
  }
  delete doc.context.trailerInfo.Info;
  doc.catalog.delete(PDFName.of('Metadata'));
  doc.catalog.delete(PDFName.of('MarkInfo'));
  doc.catalog.delete(PDFName.of('PieceInfo'));
}

/** Copia únicamente los metadatos estándar legibles de un documento a otro (sin XMP ni acciones). */
export function copyStandardMetadata(src: PDFDocument, dst: PDFDocument): void {
  const safeGet = <T>(fn: () => T | undefined): T | undefined => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const title = safeGet(() => src.getTitle());
  const author = safeGet(() => src.getAuthor());
  const subject = safeGet(() => src.getSubject());
  const keywords = safeGet(() => src.getKeywords());
  const creator = safeGet(() => src.getCreator());
  const producer = safeGet(() => src.getProducer());
  const creationDate = safeGet(() => src.getCreationDate());
  const modificationDate = safeGet(() => src.getModificationDate());

  if (title) dst.setTitle(title);
  if (author) dst.setAuthor(author);
  if (subject) dst.setSubject(subject);
  if (keywords) dst.setKeywords(keywords.split(/[,;]/).map((k) => k.trim()).filter(Boolean));
  if (creator) dst.setCreator(creator);
  if (producer) dst.setProducer(producer);
  if (creationDate) dst.setCreationDate(creationDate);
  if (modificationDate) dst.setModificationDate(modificationDate);
}

const DANGEROUS_ACTIONS = new Set(['JavaScript', 'Launch', 'SubmitForm', 'ImportData', 'GoToR', 'GoToE']);

export function stripPageHiddenData(
  page: PDFPage,
  options: { removeAnnotations: boolean; removeForms: boolean },
): void {
  const node = page.node;
  node.delete(PDFName.of('Metadata'));
  node.delete(PDFName.of('PieceInfo'));
  node.delete(PDFName.of('AA'));

  if (options.removeAnnotations) {
    node.delete(PDFName.of('Annots'));
    return;
  }

  const annots = node.lookup(PDFName.of('Annots'), PDFArray);
  if (!annots) return;

  const kept: PDFObject[] = [];
  for (let i = 0; i < annots.size(); i++) {
    const entry = annots.get(i);
    const dict = node.context.lookup(entry);
    if (dict instanceof PDFDict) {
      const subtype = dict.get(PDFName.of('Subtype'));
      if (options.removeForms && subtype === PDFName.of('Widget')) continue;

      const action = dict.lookup(PDFName.of('A'));
      if (action instanceof PDFDict) {
        const s = action.get(PDFName.of('S'));
        if (s instanceof PDFName && DANGEROUS_ACTIONS.has(s.decodeText())) continue;
      }
    }
    kept.push(entry);
  }

  if (kept.length === 0) {
    node.delete(PDFName.of('Annots'));
  } else {
    node.set(PDFName.of('Annots'), node.context.obj(kept));
  }
}

/**
 * Objetos del documento que no se alcanzan desde el trailer (catálogo, Info…). pdf-lib
 * guarda en el archivo TODOS los objetos de su contexto, estén referenciados o no: una
 * página sustituida, una anotación quitada o el valor de un campo de formulario borrado
 * seguirían dentro del PDF como objetos huérfanos, recuperables con cualquier editor.
 */
export function findUnreachableObjects(doc: PDFDocument): PDFRef[] {
  const { context } = doc;
  const reached = new Set<string>();
  const pending: PDFObject[] = [];
  const { Root, Info, Encrypt, ID } = context.trailerInfo;
  for (const entry of [Root, Info, Encrypt, ID]) if (entry) pending.push(entry);

  while (pending.length > 0) {
    const obj = pending.pop()!;
    if (obj instanceof PDFRef) {
      if (reached.has(obj.tag)) continue;
      reached.add(obj.tag);
      const target = context.lookup(obj);
      if (target) pending.push(target);
    } else if (obj instanceof PDFDict) {
      for (const [, value] of obj.entries()) pending.push(value);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) pending.push(obj.get(i));
    } else if (obj instanceof PDFStream) {
      pending.push(obj.dict);
    }
  }

  return context
    .enumerateIndirectObjects()
    .filter(([ref]) => !reached.has(ref.tag))
    .map(([ref]) => ref);
}

/**
 * Borra del documento todos los objetos huérfanos. Llamar justo antes de `save()` y después
 * de `flush()`, para que las imágenes y fuentes pendientes ya estén incrustadas.
 */
export function removeUnreachableObjects(doc: PDFDocument): number {
  const orphans = findUnreachableObjects(doc);
  for (const ref of orphans) doc.context.delete(ref);
  return orphans.length;
}
