import type { PDFDocument } from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';

export type ToolId = 'anonymize' | 'merge' | 'pages';

/** Lo que reciben todas las herramientas desde `App`: el envío a otra herramienta y lo recibido. */
export interface ToolSharedProps {
  onSendTo: (tool: ToolId, bytes: Uint8Array, name: string) => Promise<void>;
  incoming?: { bytes: Uint8Array; name: string; token: number } | null;
}

export interface LoadedPdf {
  id: string;
  name: string;
  size: number;
  /** Copia íntegra para pdf-lib (nunca transferida al Web Worker de PDF.js). */
  bytes: Uint8Array;
  /** null cuando el cifrado impide a pdf-lib leerlo directamente (se usa modo aplanado). */
  libDoc: PDFDocument | null;
  pdfjsDoc: PDFDocumentProxy;
  pageCount: number;
  /** Tamaño visual (ancho/alto en puntos) de cada página con su rotación original. */
  pageSizes: Array<{ width: number; height: number }>;
  encryptedFallback: boolean;
}

export type Rotation = 0 | 90 | 180 | 270;

export interface PageItem {
  id: string;
  sourceId: string;
  sourceName: string;
  /** Índice 0-based en el PDF de origen. */
  sourcePageIndex: number;
  /** Rotación adicional respecto a la página original. */
  rotation: Rotation;
  /** Ancho visual en puntos PDF (1/72 pulgada) con la rotación original aplicada. */
  width: number;
  /** Alto visual en puntos PDF con la rotación original aplicada. */
  height: number;
  isBlank?: boolean;
}

/** Relleno de la caja: negro, blanco o rayado (blanco con líneas finas en diagonal). */
export type RedactionColor = 'black' | 'white' | 'hatch';

/** Rectángulo normalizado (0..1) respecto al viewport visual de la página (ya rotado). */
export interface NormalizedRect {
  nx: number;
  ny: number;
  nw: number;
  nh: number;
}

export interface RedactionBox extends NormalizedRect {
  id: string;
  pageIndex: number;
  color: RedactionColor;
  label?: string;
  matchedText?: string;
}

export type PiiCategory =
  | 'dni'
  | 'email'
  | 'phone'
  | 'iban'
  | 'card'
  | 'name'
  | 'address'
  /** Código seguro de verificación, URL de verificación o número de registro electrónico. */
  | 'csv'
  /** Código QR dibujado en la página (no sale del texto: se lee de la imagen renderizada). */
  | 'qr'
  /** Código de barras lineal (solo se localiza, no se lee). */
  | 'barcode'
  | 'custom';

export interface PiiMatch {
  id: string;
  pageIndex: number;
  category: PiiCategory;
  text: string;
  boxes: NormalizedRect[];
  selected: boolean;
}

export interface MetadataEntry {
  key: string;
  value: string;
}

export interface PrivacyReport {
  metadata: MetadataEntry[];
  annotationCount: number;
  formFieldCount: number;
  formFieldNames: string[];
  embeddedFiles: string[];
  hasJavaScript: boolean;
  hasXmp: boolean;
}

export interface AnonymizeOptions {
  stripMetadata: boolean;
  removeAnnotations: boolean;
  removeForms: boolean;
  flattenAll: boolean;
  rasterDpi: number;
  imageFormat: 'jpeg' | 'png';
  /** Giro horario que se suma a cada página (índice 0-based) en el PDF exportado. */
  pageRotations?: Record<number, Rotation>;
}

export interface AnonymizeVerification {
  metadataCount: number;
  annotationCount: number;
  formFieldCount: number;
  embeddedFileCount: number;
  hasJavaScript: boolean;
  hasXmp: boolean;
  rasterizedPages: number[];
  residualTextOnRasterizedPages: boolean;
  /** Objetos guardados en el archivo que no cuelgan del documento (deben ser 0). */
  orphanObjectCount: number;
}
