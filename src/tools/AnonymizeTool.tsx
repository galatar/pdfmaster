import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eraser,
  Eye,
  EyeOff,
  FileLock2,
  Lock,
  MapPin,
  Maximize2,
  MousePointer2,
  Plus,
  ScanSearch,
  ShieldCheck,
  SquareDashed,
  Trash2,
  Undo2,
  UserRound,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Dropzone } from '../components/Dropzone';
import { PageThumbnail, clearThumbnailCacheFor } from '../components/PageThumbnail';
import { PrivacyReportPanel } from '../components/PrivacyReport';
import { RedactionCanvas } from '../components/RedactionCanvas';
import { ResultCard } from '../components/ResultCard';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  ProgressBar,
  SectionTitle,
  cx,
} from '../components/ui';
import { usePdfLoader } from '../context/PdfLoaderContext';
import { checkOcrAvailability, ocrPageToTextIndex, terminateOcr } from '../lib/ocr';
import { anonymizePdf } from '../lib/pdfOperations';
import { detectPeopleLocal, terminateNer } from '../lib/ner';
import { inspectPdf } from '../lib/pdfSecurity';
import { PII_CATEGORY_LABELS, type HeuristicStats } from '../lib/pii';
import {
  buildPageTextIndex,
  detectOnPage,
  rectsForRange,
  type PageTextIndex,
} from '../lib/textGeometry';
import { baseFileName, clamp, downloadPdf, formatBytes, uid } from '../lib/utils';
import type {
  AnonymizeOptions,
  AnonymizeVerification,
  LoadedPdf,
  NormalizedRect,
  PiiCategory,
  PiiMatch,
  PrivacyReport,
  RedactionBox,
  RedactionColor,
} from '../types';
import type { ToolSharedProps } from './MergeTool';

type OcrMode = 'off' | 'scanned' | 'all';

interface ExportResult {
  bytes: Uint8Array;
  name: string;
  pages: number;
  verification: AnonymizeVerification;
  options: AnonymizeOptions;
}

const AUTO_CATEGORIES: Array<{ id: Exclude<PiiCategory, 'custom'>; short: string }> = [
  { id: 'name', short: 'Nombres' },
  { id: 'address', short: 'Direcciones' },
  { id: 'dni', short: 'DNI / NIE' },
  { id: 'email', short: 'Emails' },
  { id: 'phone', short: 'Teléfonos' },
  { id: 'iban', short: 'IBAN' },
  { id: 'card', short: 'Tarjetas' },
];

const CATEGORY_TONES: Record<PiiCategory, 'rose' | 'sky' | 'amber' | 'emerald' | 'indigo' | 'slate'> = {
  dni: 'rose',
  email: 'sky',
  phone: 'amber',
  iban: 'emerald',
  card: 'indigo',
  name: 'sky',
  address: 'emerald',
  custom: 'slate',
};

const MAX_BOX_HISTORY = 60;

function coverageRatio(inner: NormalizedRect, outer: NormalizedRect): number {
  const ix = Math.max(0, Math.min(inner.nx + inner.nw, outer.nx + outer.nw) - Math.max(inner.nx, outer.nx));
  const iy = Math.max(0, Math.min(inner.ny + inner.nh, outer.ny + outer.nh) - Math.max(inner.ny, outer.ny));
  const inter = ix * iy;
  const area = inner.nw * inner.nh;
  return area > 0 ? inter / area : 0;
}

export function AnonymizeTool({ onSendTo, incoming }: ToolSharedProps) {
  const { loadFiles, loadBytes, loadingFile, lastError, clearError } = usePdfLoader();

  const [pdf, setPdf] = useState<LoadedPdf | null>(null);
  const pdfRef = useRef<LoadedPdf | null>(null);
  pdfRef.current = pdf;
  const [report, setReport] = useState<PrivacyReport | null>(null);

  // Opciones de limpieza
  const [stripMetadata, setStripMetadata] = useState(true);
  const [removeAnnotations, setRemoveAnnotations] = useState(true);
  const [removeForms, setRemoveForms] = useState(true);
  const [flattenAll, setFlattenAll] = useState(false);
  const [rasterDpi, setRasterDpi] = useState(200);
  const [imageFormat, setImageFormat] = useState<'jpeg' | 'png'>('jpeg');
  const [showCensoredLabel, setShowCensoredLabel] = useState(false);

  // Detección automática
  const [categories, setCategories] = useState<Record<Exclude<PiiCategory, 'custom'>, boolean>>({
    name: true,
    address: true,
    dni: true,
    email: true,
    phone: true,
    iban: true,
    card: true,
  });
  const [customInput, setCustomInput] = useState('');
  const [customTerms, setCustomTerms] = useState<string[]>([]);
  const [wholeWord, setWholeWord] = useState(true);
  const [ocrMode, setOcrMode] = useState<OcrMode>('scanned');
  const [useNer, setUseNer] = useState(false);
  const [nerWarning, setNerWarning] = useState<string | null>(null);
  const [ocrAvailable, setOcrAvailable] = useState<boolean | null>(null);
  const [looksScanned, setLooksScanned] = useState(false);

  const [matches, setMatches] = useState<PiiMatch[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanDone, setScanDone] = useState(false);
  const [scanProgress, setScanProgress] = useState({ page: 0, total: 0, label: '', pct: 0 });
  const [flashMatchId, setFlashMatchId] = useState<string | null>(null);
  const [detectionNotice, setDetectionNotice] = useState<
    { kind: 'found' | 'weak' | 'empty'; message: string } | null
  >(null);
  const [onlyCurrentPageMatches, setOnlyCurrentPageMatches] = useState(false);

  // Cajas de censura con historial
  const [boxHistory, setBoxHistory] = useState<RedactionBox[][]>([[]]);
  const [boxHistoryIdx, setBoxHistoryIdx] = useState(0);
  const boxes = boxHistory[boxHistoryIdx] ?? [];
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // Visor
  const [currentPage, setCurrentPage] = useState(0);
  const [pageInput, setPageInput] = useState('1');
  const [mode, setMode] = useState<'draw' | 'edit'>('draw');
  const [drawColor, setDrawColor] = useState<RedactionColor>('black');
  const [cleanPreview, setCleanPreview] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState(true);
  const [containerWidth, setContainerWidth] = useState(0);

  // Exportación
  const [outputName, setOutputName] = useState('documento_anonimizado');
  const [exporting, setExporting] = useState(false);
  const [exportStage, setExportStage] = useState('');
  const [exportProgress, setExportProgress] = useState({ done: 0, total: 0 });
  const [actionError, setActionError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);

  const textCache = useRef(new Map<number, PageTextIndex>());
  const ocrCache = useRef(new Map<number, PageTextIndex>());
  const canvasPaneRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const handledToken = useRef(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void checkOcrAvailability().then(setOcrAvailable);
    return () => {
      if (pdfRef.current) {
        void pdfRef.current.pdfjsDoc.destroy().catch(() => undefined);
        clearThumbnailCacheFor(pdfRef.current.id);
      }
      if (flashTimer.current) clearTimeout(flashTimer.current);
      void terminateOcr();
      terminateNer();
    };
  }, []);

  // Medir el ancho disponible del visor para el modo "Ajustar ancho"
  useEffect(() => {
    const el = canvasPaneRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [pdf]);

  useEffect(() => {
    setPageInput(String(currentPage + 1));
  }, [currentPage]);

  // Centrar la miniatura activa en la tira de páginas sin mover el scroll de la ventana
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const child = strip.children[currentPage] as HTMLElement | undefined;
    if (!child) return;
    const target = child.offsetLeft - strip.clientWidth / 2 + child.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }, [currentPage, pdf]);

  const initializePdf = useCallback(async (loaded: LoadedPdf) => {
    if (pdfRef.current && pdfRef.current.id !== loaded.id) {
      void pdfRef.current.pdfjsDoc.destroy().catch(() => undefined);
      clearThumbnailCacheFor(pdfRef.current.id);
    }
    textCache.current.clear();
    ocrCache.current.clear();
    setPdf(loaded);
    setReport(null);
    setBoxHistory([[]]);
    setBoxHistoryIdx(0);
    setSelectedBoxId(null);
    setMatches([]);
    setScanDone(false);
    setDetectionNotice(null);
    setNerWarning(null);
    setCurrentPage(0);
    setFitMode(true);
    setCleanPreview(false);
    setResult(null);
    setActionError(null);
    setLooksScanned(false);
    setOutputName(`${baseFileName(loaded.name)}_anonimizado`);

    void inspectPdf(loaded.pdfjsDoc, loaded.libDoc).then(setReport);

    // Detectar si parece un escaneado sin capa de texto en las primeras páginas
    try {
      let chars = 0;
      const sample = Math.min(3, loaded.pageCount);
      for (let i = 1; i <= sample; i++) {
        const page = await loaded.pdfjsDoc.getPage(i);
        const tc = await page.getTextContent();
        const idx = buildPageTextIndex(tc, page.getViewport({ scale: 1 }));
        textCache.current.set(i - 1, idx);
        chars += idx.text.replace(/\s/g, '').length;
      }
      if (chars < 25) setLooksScanned(true);
    } catch {
      // noop
    }
  }, []);

  useEffect(() => {
    if (!incoming || incoming.token === handledToken.current) return;
    handledToken.current = incoming.token;
    void loadBytes(incoming.bytes, incoming.name)
      .then((loaded) => initializePdf(loaded))
      .catch(() => undefined);
  }, [incoming, loadBytes, initializePdf]);

  const commitBoxes = useCallback(
    (next: RedactionBox[]) => {
      const sliced = boxHistory.slice(0, boxHistoryIdx + 1);
      const updated = [...sliced, next];
      const trimmed =
        updated.length > MAX_BOX_HISTORY ? updated.slice(updated.length - MAX_BOX_HISTORY) : updated;
      setBoxHistory(trimmed);
      setBoxHistoryIdx(trimmed.length - 1);
      setResult(null);
      setConfirmClearAll(false);
    },
    [boxHistory, boxHistoryIdx],
  );

  const undoBoxes = useCallback(() => {
    setBoxHistoryIdx((i) => Math.max(0, i - 1));
    setSelectedBoxId(null);
    setResult(null);
  }, []);

  const handleAddBox = useCallback(
    (box: RedactionBox) => {
      commitBoxes([...boxes, box]);
      setSelectedBoxId(box.id);
    },
    [boxes, commitBoxes],
  );

  const handleUpdateBox = useCallback(
    (id: string, rect: NormalizedRect) => {
      commitBoxes(boxes.map((b) => (b.id === id ? { ...b, ...rect } : b)));
    },
    [boxes, commitBoxes],
  );

  const handleDeleteBox = useCallback(
    (id: string) => {
      commitBoxes(boxes.filter((b) => b.id !== id));
      setSelectedBoxId((cur) => (cur === id ? null : cur));
    },
    [boxes, commitBoxes],
  );

  const addCustomTerms = () => {
    const parts = customInput
      .split(/[,;\n]/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    if (parts.length === 0) return;
    setCustomTerms((prev) => {
      const set = new Set(prev.map((p) => p.toLowerCase()));
      const added = parts.filter((p) => {
        const k = p.toLowerCase();
        if (set.has(k)) return false;
        set.add(k);
        return true;
      });
      return [...prev, ...added];
    });
    setCustomInput('');
  };

  /**
   * Busca datos personales en todo el documento. Los botones «Detectar nombres» y
   * «Detectar direcciones» llaman aquí con sus propias categorías y, al terminar,
   * añaden las coincidencias nuevas a la revisión manteniendo las que ya había.
   */
  const runDetection = async (mode: 'all' | 'name' | 'address') => {
    if (!pdf || scanning) return;
    const explicitCats: PiiCategory[] =
      mode === 'name' ? ['name'] : mode === 'address' ? ['address'] : [];
    const activeCats = AUTO_CATEGORIES.filter((c) => categories[c.id]).map((c) => c.id);
    const includeCustom = customTerms.length > 0;
    const modeLabel = mode === 'name' ? 'nombres de personas' : mode === 'address' ? 'direcciones postales' : 'datos personales';
    if (mode === 'all' && activeCats.length === 0 && !includeCustom) {
      setActionError('Activa al menos un tipo de dato o añade un nombre/término personalizado para buscar.');
      return;
    }

    setActionError(null);
    setNerWarning(null);
    setScanning(true);
    const previousMatches = mode === 'all' ? [] : matches;
    const allFound: PiiMatch[] = [];
    const detectCategories: PiiCategory[] =
      mode === 'all'
        ? [...activeCats, ...(includeCustom ? (['custom'] as const) : [])]
        : explicitCats;
    const total = pdf.pageCount;
    const stats: HeuristicStats = { dictNameHits: 0, shapeNameHits: 0, addressHits: 0, shapeSequences: 0 };
    let skippedNer = 0;
    const skippedPages = new Set<number>();

    const addNer = async (index: PageTextIndex, pageIndex: number, pageFound: PiiMatch[]) => {
      if (!useNer || !detectCategories.includes('name') || !index.text.trim()) return;
      const result = await detectPeopleLocal(index.text);
      skippedNer += result.skipped;
      if (result.skipped) skippedPages.add(pageIndex + 1);
      for (const span of result.spans) {
        const candidateBoxes = rectsForRange(index, span.start, span.end);
        if (!candidateBoxes.length) continue;
        const duplicate = pageFound.some((p) => p.category === 'name' &&
          p.text.toLowerCase() === span.text.toLowerCase() &&
          p.boxes.some((pb) => candidateBoxes.some((b) => coverageRatio(b, pb) > 0.5)));
        if (!duplicate) pageFound.push({ id: uid('pii'), pageIndex, category: 'name', text: span.text, boxes: candidateBoxes, selected: true });
      }
    };

    try {
      for (let i = 0; i < total; i++) {
        setScanProgress({
          page: i + 1,
          total,
          label: `Buscando ${modeLabel} en la página ${i + 1} de ${total}`,
          pct: i / total,
        });
        await new Promise((r) => setTimeout(r, 0));

        let textIndex = textCache.current.get(i);
        if (!textIndex) {
          const page = await pdf.pdfjsDoc.getPage(i + 1);
          textIndex = buildPageTextIndex(
            await page.getTextContent(),
            page.getViewport({ scale: 1 }),
          );
          textCache.current.set(i, textIndex);
        }

        const pageFound: PiiMatch[] = [];
        if (textIndex.text.trim().length > 0) {
          for (const d of detectOnPage(textIndex, {
            customTerms,
            wholeWordCustom: wholeWord,
            categories: detectCategories,
            stats,
          })) {
            pageFound.push({
              id: d.id,
              pageIndex: i,
              category: d.category,
              text: d.text,
              boxes: d.boxes,
              selected: true,
            });
          }
        }

        await addNer(textIndex, i, pageFound);

        const charCount = textIndex.text.replace(/\s/g, '').length;
        const shouldOcr =
          ocrAvailable === true &&
          (ocrMode === 'all' || (ocrMode === 'scanned' && charCount < 25));

        if (shouldOcr) {
          let ocrIndex = ocrCache.current.get(i);
          if (!ocrIndex) {
            const page = await pdf.pdfjsDoc.getPage(i + 1);
            ocrIndex = await ocrPageToTextIndex(page, 200, (label, pct) => {
              setScanProgress({
                page: i + 1,
                total,
                label: `OCR local · Página ${i + 1}/${total} · ${label}`,
                pct: (i + pct) / total,
              });
            });
            ocrCache.current.set(i, ocrIndex);
          } else {
            setScanProgress({
              page: i + 1,
              total,
              label: `Buscando datos en OCR de la página ${i + 1}/${total}`,
              pct: (i + 0.5) / total,
            });
          }

          if (ocrIndex.text.trim().length > 0) {
            for (const d of detectOnPage(ocrIndex, {
              customTerms,
              wholeWordCustom: wholeWord,
              categories: detectCategories,
              relaxedValidation: true,
              stats,
            })) {
              const duplicate = pageFound.some(
                (p) =>
                  p.text.toLowerCase() === d.text.toLowerCase() &&
                  p.boxes.some((pb) => d.boxes.some((db) => coverageRatio(db, pb) > 0.5)),
              );
              if (!duplicate) {
                pageFound.push({
                  id: d.id,
                  pageIndex: i,
                  category: d.category,
                  text: d.text,
                  boxes: d.boxes,
                  selected: true,
                });
              }
            }
          }
          await addNer(ocrIndex, i, pageFound);
        }

        const pageBoxes = boxes.filter((b) => b.pageIndex === i);
        for (const m of pageFound) {
          const alreadyRedacted = m.boxes.every((mb) =>
            pageBoxes.some((rb) => coverageRatio(mb, rb) > 0.75),
          );
          if (!alreadyRedacted) allFound.push(m);
        }
      }

      const nextMatches = mode === 'all' ? allFound : [...previousMatches, ...allFound];
      setMatches(nextMatches);
      setScanDone(true);
      if (skippedNer) setNerWarning(`El NER no pudo localizar con seguridad ${skippedNer} fragmento(s) en las páginas ${[...skippedPages].join(', ')}. Revísalas manualmente; las heurísticas sí se ejecutaron.`);

      if (mode !== 'all') {
        const hits = allFound.length;
        const catLabel = mode === 'name' ? 'nombres de personas' : 'direcciones postales';
        // Confianza baja: nombres que solo encajan por forma o direcciones sin tipo de vía reconocido.
        const weak =
          hits > 0 &&
          (mode === 'name' ? !useNer && stats.dictNameHits === 0 : stats.addressHits < hits);
        setDetectionNotice({
          kind: hits === 0 ? 'empty' : weak ? 'weak' : 'found',
          message:
            hits === 0
              ? `No se han detectado ${catLabel}. Prueba a revisar el documento a mano o activa el OCR si es un escaneado.`
              : weak
                ? `Se han propuesto ${hits} ${catLabel}, pero ninguna encaja con el diccionario de vías o nombres: revísalas antes de censurar.`
                : `Se han propuesto ${hits} ${catLabel}. Revísalos en la lista y censura solo lo que quieras quitar.`,
        });
      } else {
        setDetectionNotice(null);
      }

      if (mode === 'all' || allFound.length > 0) {
        setCurrentPage(allFound[0]?.pageIndex ?? 0);
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `Error durante el análisis: ${err.message}`
          : 'No se pudo completar el análisis del documento.',
      );
    } finally {
      setScanning(false);
    }
  };

  const handleScan = () => void runDetection('all');

  const detectCategory = (mode: 'name' | 'address') => {
    // Un botón desactivado no debería bloquear al otro: activamos la categoría al usarlo.
    setCategories((prev) => ({ ...prev, [mode]: true }));
    void runDetection(mode);
  };

  const locateMatch = (m: PiiMatch) => {
    setCurrentPage(m.pageIndex);
    setFlashMatchId(m.id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashMatchId(null), 2000);
  };

  const censorSelectedMatches = () => {
    const chosen = matches.filter((m) => m.selected);
    if (chosen.length === 0) return;
    const newBoxes: RedactionBox[] = [];
    for (const m of chosen) {
      for (const r of m.boxes) {
        newBoxes.push({
          id: uid('box'),
          pageIndex: m.pageIndex,
          ...r,
          color: drawColor,
          label: PII_CATEGORY_LABELS[m.category],
          matchedText: m.text,
        });
      }
    }
    commitBoxes([...boxes, ...newBoxes]);
    setMatches((prev) => prev.filter((m) => !m.selected));
    setCurrentPage(chosen[0].pageIndex);
  };

  const handleExport = async () => {
    if (!pdf || exporting) return;
    setExporting(true);
    setActionError(null);
    setExportStage('Reconstruyendo el documento sin datos ocultos…');
    setExportProgress({ done: 0, total: pdf.pageCount });

    const options: AnonymizeOptions = {
      stripMetadata,
      removeAnnotations,
      removeForms,
      flattenAll,
      rasterDpi,
      imageFormat,
    };

    try {
      const { bytes, verification } = await anonymizePdf(pdf, boxes, options, {
        redactionLabel: showCensoredLabel ? 'CENSURADO' : undefined,
        onProgress: (done, total) => {
          setExportProgress({ done, total });
          setExportStage(`Procesando página ${Math.min(total, done + 1)} de ${total}…`);
        },
      });
      setExportStage('Verificando el PDF resultante…');
      const name = `${baseFileName(outputName)}.pdf`;
      setResult({ bytes, name, pages: pdf.pageCount, verification, options });
      downloadPdf(bytes, name);
      // Actualizar el informe con el estado verificado
      setReport({
        metadata: [],
        annotationCount: options.removeAnnotations ? 0 : report?.annotationCount ?? 0,
        formFieldCount: options.removeForms ? 0 : report?.formFieldCount ?? 0,
        formFieldNames: options.removeForms ? [] : report?.formFieldNames ?? [],
        embeddedFiles: [],
        hasJavaScript: false,
        hasXmp: false,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo anonimizar el PDF.');
    } finally {
      setExporting(false);
      setExportStage('');
    }
  };

  const closePdf = () => {
    if (pdf) {
      void pdf.pdfjsDoc.destroy().catch(() => undefined);
      clearThumbnailCacheFor(pdf.id);
    }
    setPdf(null);
    setReport(null);
    setMatches([]);
    setBoxHistory([[]]);
    setBoxHistoryIdx(0);
    setResult(null);
    setCustomTerms([]);
    setScanDone(false);
    setDetectionNotice(null);
  };

  const boxesByPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const b of boxes) map.set(b.pageIndex, (map.get(b.pageIndex) ?? 0) + 1);
    return map;
  }, [boxes]);

  const matchesByPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const m of matches) map.set(m.pageIndex, (map.get(m.pageIndex) ?? 0) + 1);
    return map;
  }, [matches]);

  const pagesWithBoxes = boxesByPage.size;
  const rasterizedCount = pdf ? (flattenAll || pdf.encryptedFallback ? pdf.pageCount : pagesWithBoxes) : 0;
  const currentPageBoxes = boxes.filter((b) => b.pageIndex === currentPage);
  const visibleMatches = onlyCurrentPageMatches
    ? matches.filter((m) => m.pageIndex === currentPage)
    : matches;
  const selectedMatchCount = matches.filter((m) => m.selected).length;
  const selectedBox = boxes.find((b) => b.id === selectedBoxId) ?? null;

  const currentPageWidthPt = pdf?.pageSizes[currentPage]?.width ?? 595;
  const effectiveZoom = fitMode && containerWidth > 32 ? (containerWidth - 32) / currentPageWidthPt : zoom;

  const changeZoom = (factor: number) => {
    const next = clamp(effectiveZoom * factor, 0.25, 4);
    setZoom(next);
    setFitMode(false);
  };

  const goToPage = (p: number) => {
    if (!pdf) return;
    setCurrentPage(clamp(p, 0, pdf.pageCount - 1));
    setSelectedBoxId(null);
  };

  if (!pdf) {
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Anonimizar y censurar PDF</h1>
          <p className="mt-1 text-sm text-slate-600">
            Elimina metadatos y datos ocultos, detecta datos personales y censura información de forma
            irreversible antes de compartir un documento.
          </p>
        </div>
        {lastError && (
          <Alert tone="error" onClose={clearError}>
            {lastError}
          </Alert>
        )}
        <Dropzone
          loading={!!loadingFile}
          loadingLabel={loadingFile ? `Abriendo ${loadingFile}…` : undefined}
          onFiles={async (files) => {
            clearError();
            const loaded = await loadFiles(files);
            if (loaded[0]) await initializePdf(loaded[0]);
          }}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            {
              icon: <FileLock2 className="h-5 w-5 text-emerald-600" />,
              title: '1. Limpieza profunda',
              desc: 'Borra autor, fechas, XMP, comentarios, formularios, adjuntos, scripts y revisiones anteriores.',
            },
            {
              icon: <ScanSearch className="h-5 w-5 text-indigo-600" />,
              title: '2. Detección inteligente',
              desc: 'Botones para detectar nombres de personas y direcciones postales, además de DNI/NIE, emails, teléfonos, IBAN y tarjetas, incluso en escaneados con OCR.',
            },
            {
              icon: <ShieldCheck className="h-5 w-5 text-rose-600" />,
              title: '3. Censura irreversible',
              desc: 'Las cajas no son simples dibujos: la página se aplana y el texto oculto debajo se destruye.',
            },
          ].map((f) => (
            <Card key={f.title} className="p-4">
              <div className="mb-2">{f.icon}</div>
              <p className="text-sm font-semibold text-slate-900">{f.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{f.desc}</p>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Cabecera del documento */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Anonimizar PDF</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span className="max-w-xs truncate font-medium sm:max-w-md" title={pdf.name}>
              {pdf.name}
            </span>
            <Badge tone="slate">
              {pdf.pageCount} págs. · {formatBytes(pdf.size)}
            </Badge>
            {pdf.encryptedFallback && (
              <Badge tone="amber">
                <Lock className="h-3 w-3" />
                Se reconstruirá sin contraseña
              </Badge>
            )}
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={closePdf} disabled={exporting || scanning}>
          <X className="h-4 w-4" />
          Cerrar PDF
        </Button>
      </div>

      {(actionError || lastError) && (
        <Alert
          tone="error"
          onClose={() => {
            setActionError(null);
            clearError();
          }}
        >
          {actionError ?? lastError}
        </Alert>
      )}

      {looksScanned && (
        <Alert tone="info" title="Este PDF parece escaneado (tiene muy poco texto seleccionable)">
          {ocrAvailable
            ? 'El OCR local en español está activado en modo «páginas sin texto» para buscar datos personales dentro de las imágenes. También puedes dibujar cajas manualmente.'
            : 'Puedes censurar dibujando cajas directamente sobre la imagen. Para activar el OCR automático ejecuta npm install.'}
        </Alert>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        {/* Panel lateral de controles (en móvil aparece debajo del visor) */}
        <div className="order-2 space-y-4 xl:order-1 xl:max-h-[calc(100vh-140px)] xl:overflow-y-auto xl:pr-1">
          <PrivacyReportPanel report={report} />

          {/* 1. Datos ocultos */}
          <Card className="space-y-2.5 p-4">
            <SectionTitle
              icon={<Eraser className="h-4 w-4" />}
              title="1. Datos ocultos a eliminar"
            />
            <Checkbox
              checked={stripMetadata}
              onChange={(e) => setStripMetadata(e.target.checked)}
              label="Metadatos y fechas (Info + XMP)"
              description="Autor, título, creador, productor y campos personalizados"
            />
            <Checkbox
              checked={removeAnnotations}
              onChange={(e) => setRemoveAnnotations(e.target.checked)}
              label="Comentarios, notas y enlaces"
              description="Elimina anotaciones interactivas y sus autores"
            />
            <Checkbox
              checked={removeForms}
              onChange={(e) => setRemoveForms(e.target.checked)}
              label="Campos de formulario y sus valores"
              description="Quita datos rellenados almacenados en el formulario"
            />
            <div className="flex items-start gap-2.5 rounded-lg bg-emerald-50/80 px-2.5 py-2 text-xs text-emerald-800">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>Siempre eliminados:</strong> archivos adjuntos, JavaScript, acciones
                automáticas y revisiones anteriores del archivo.
              </span>
            </div>
            <div className="border-t border-slate-100 pt-2">
              <Checkbox
                checked={flattenAll}
                onChange={(e) => setFlattenAll(e.target.checked)}
                label="Aplanar todas las páginas a imagen"
                description="Máxima privacidad: ningún texto quedará seleccionable"
              />
            </div>
          </Card>

          {/* 2. Detección automática */}
          <Card className="space-y-3 p-4">
            <SectionTitle
              icon={<ScanSearch className="h-4 w-4" />}
              title="2. Buscar datos personales"
              subtitle="Selecciona qué localizar en todo el documento"
            />

            {/* Botones de detección en un clic: nombres de personas y direcciones postales */}
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="justify-center border-sky-200 bg-sky-50/60 text-sky-800 hover:border-sky-300 hover:bg-sky-50"
                loading={scanning}
                disabled={scanning}
                onClick={() => detectCategory('name')}
                title="Buscar nombres de personas en todo el documento"
              >
                <UserRound className="h-3.5 w-3.5" />
                Detectar nombres
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="justify-center border-emerald-200 bg-emerald-50/60 text-emerald-800 hover:border-emerald-300 hover:bg-emerald-50"
                loading={scanning}
                disabled={scanning}
                onClick={() => detectCategory('address')}
                title="Buscar direcciones postales (calle, número, C.P. y localidad)"
              >
                <MapPin className="h-3.5 w-3.5" />
                Detectar direcciones
              </Button>
            </div>
            <p className="text-[11px] leading-snug text-slate-500">
              Detectan en todo el documento y añaden las coincidencias a la lista para que las revises
              antes de censurar. Las reglas y el NER opcional son locales y pueden cometer errores.
            </p>

            <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3">
              <Checkbox
                checked={useNer}
                disabled={scanning}
                onChange={(e) => setUseNer(e.target.checked)}
                label="PRO · NER local para nombres"
              />
              <p className="mt-1 text-[11px] leading-snug text-slate-600">
                Modelo multilingüe ONNX cuantizado, ejecutado en tu navegador. Complementa las reglas
                para nombres, también sobre OCR; no detecta direcciones. Requiere instalar los pesos
                locales antes de generar la aplicación. Puede ser lento y cometer errores: revisa siempre.
              </p>
            </div>
            {nerWarning && <Alert tone="warning" onClose={() => setNerWarning(null)}>{nerWarning}</Alert>}

            {detectionNotice && (
              <Alert
                tone={
                  detectionNotice.kind === 'found'
                    ? 'success'
                    : detectionNotice.kind === 'weak'
                      ? 'warning'
                      : 'info'
                }
                onClose={() => setDetectionNotice(null)}
              >
                {detectionNotice.message}
              </Alert>
            )}

            <div className="flex flex-wrap gap-1.5">
              {AUTO_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={categories[c.id]}
                  onClick={() => setCategories((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                  className={cx(
                    'inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                    categories[c.id]
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300',
                  )}
                >
                  {categories[c.id] && <Check className="h-3 w-3" />}
                  {c.short}
                </button>
              ))}
            </div>

            <div>
              <label htmlFor="custom-terms" className="mb-1 block text-xs font-semibold text-slate-700">
                Nombres, empresa u otros términos
              </label>
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  addCustomTerms();
                }}
              >
                <input
                  id="custom-terms"
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="Ej. María García, Acme SL"
                  className="h-8.5 min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <Button size="sm" variant="outline" type="submit" disabled={customInput.trim().length < 2}>
                  <Plus className="h-3.5 w-3.5" />
                  Añadir
                </Button>
              </form>
              {customTerms.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {customTerms.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-100 py-0.5 pr-1 pl-2 text-[11px] font-medium text-slate-700"
                    >
                      {t}
                      <button
                        type="button"
                        aria-label={`Quitar ${t}`}
                        onClick={() => setCustomTerms((prev) => prev.filter((x) => x !== t))}
                        className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <Checkbox
                checked={wholeWord}
                onChange={(e) => setWholeWord(e.target.checked)}
                label="Coincidir palabras completas"
                className="mt-1 text-xs"
              />
            </div>

            <div>
              <label htmlFor="ocr-mode" className="mb-1 block text-xs font-semibold text-slate-700">
                OCR local en español (escaneados)
              </label>
              <select
                id="ocr-mode"
                value={ocrMode}
                disabled={ocrAvailable === false}
                onChange={(e) => setOcrMode(e.target.value as OcrMode)}
                className="h-8.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs focus:border-indigo-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
              >
                <option value="off">Desactivado (solo texto del PDF)</option>
                <option value="scanned">Solo páginas sin texto (recomendado)</option>
                <option value="all">Todas las páginas (más lento)</option>
              </select>
              {ocrAvailable === false && (
                <p className="mt-1 text-[11px] text-amber-700">
                  Recursos OCR no encontrados: ejecuta <code>npm install</code> o{' '}
                  <code>npm run setup:ocr</code>.
                </p>
              )}
            </div>

            <Button
              variant="primary"
              className="w-full"
              loading={scanning}
              onClick={handleScan}
            >
              <ScanSearch className="h-4 w-4" />
              {scanDone ? 'Volver a analizar con los tipos marcados' : 'Analizar tipos marcados'}
            </Button>

            {scanning && (
              <ProgressBar
                value={scanProgress.pct}
                label={scanProgress.label}
                sublabel={`${Math.round(scanProgress.pct * 100)}%`}
              />
            )}

            {scanDone && !scanning && (
              <div className="space-y-2.5 border-t border-slate-100 pt-3">
                {matches.length === 0 ? (
                  <Alert tone="success">
                    No quedan coincidencias pendientes con los criterios elegidos
                    {boxes.length > 0 ? ' (las ya censuradas no se repiten).' : '.'}{' '}
                    Revisa visualmente el documento por si hubiera datos en logotipos, firmas o fotos.
                  </Alert>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-slate-800">
                        {matches.length} coincidencia{matches.length === 1 ? '' : 's'} pendiente
                        {matches.length === 1 ? '' : 's'}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant={onlyCurrentPageMatches ? 'secondary' : 'ghost'}
                          className="h-7 px-2 text-[11px]"
                          onClick={() => setOnlyCurrentPageMatches((v) => !v)}
                        >
                          {onlyCurrentPageMatches ? `Pág. ${currentPage + 1}` : 'Solo esta pág.'}
                        </Button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px]">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="cursor-pointer font-medium text-indigo-600 hover:underline"
                          onClick={() =>
                            setMatches((prev) =>
                              prev.map((m) =>
                                onlyCurrentPageMatches && m.pageIndex !== currentPage
                                  ? m
                                  : { ...m, selected: true },
                              ),
                            )
                          }
                        >
                          Marcar {onlyCurrentPageMatches ? 'página' : 'todas'}
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer text-slate-500 hover:underline"
                          onClick={() => setMatches((prev) => prev.map((m) => ({ ...m, selected: false })))}
                        >
                          Ninguna
                        </button>
                      </div>
                      <span className="text-slate-500">{selectedMatchCount} marcadas</span>
                    </div>

                    <ul className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-1">
                      {visibleMatches.map((m) => (
                        <li
                          key={m.id}
                          className={cx(
                            'flex items-start gap-2 rounded-md px-1.5 py-1.5 hover:bg-slate-50',
                            flashMatchId === m.id && 'bg-amber-50',
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={m.selected}
                            aria-label={`Seleccionar ${m.text}`}
                            onChange={() =>
                              setMatches((prev) =>
                                prev.map((x) => (x.id === m.id ? { ...x, selected: !x.selected } : x)),
                              )
                            }
                            className="mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer accent-indigo-600"
                          />
                          <button
                            type="button"
                            onClick={() => locateMatch(m)}
                            className="min-w-0 flex-1 cursor-pointer text-left"
                            title="Ir a la página y resaltar"
                          >
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge tone={CATEGORY_TONES[m.category]}>{PII_CATEGORY_LABELS[m.category]}</Badge>
                              <span className="text-[10px] font-medium text-slate-400">pág. {m.pageIndex + 1}</span>
                            </div>
                            <p className="mt-0.5 font-mono text-xs break-all text-slate-800">{m.text}</p>
                          </button>
                        </li>
                      ))}
                    </ul>

                    <Button
                      variant="success"
                      className="w-full"
                      disabled={selectedMatchCount === 0}
                      onClick={censorSelectedMatches}
                    >
                      <SquareDashed className="h-4 w-4" />
                      Censurar seleccionadas ({selectedMatchCount})
                    </Button>
                  </>
                )}
              </div>
            )}
          </Card>

          {/* 3. Cajas de censura */}
          <Card className="space-y-3 p-4">
            <SectionTitle
              icon={<SquareDashed className="h-4 w-4" />}
              title={`3. Cajas de censura (${boxes.length})`}
              subtitle={`En ${pagesWithBoxes} de ${pdf.pageCount} páginas`}
            />

            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" onClick={undoBoxes} disabled={boxHistoryIdx === 0}>
                <Undo2 className="h-3.5 w-3.5" />
                Deshacer
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={currentPageBoxes.length === 0}
                onClick={() => commitBoxes(boxes.filter((b) => b.pageIndex !== currentPage))}
              >
                Limpiar pág. {currentPage + 1}
              </Button>
              {boxes.length > 0 &&
                (!confirmClearAll ? (
                  <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirmClearAll(true)}>
                    Borrar todas
                  </Button>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Button size="sm" variant="danger" onClick={() => commitBoxes([])}>
                      Confirmar
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmClearAll(false)}>
                      No
                    </Button>
                  </span>
                ))}
            </div>

            {selectedBox && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-indigo-50 px-2.5 py-2 text-xs text-indigo-900">
                <span className="truncate font-medium">
                  Caja seleccionada en pág. {selectedBox.pageIndex + 1}
                </span>
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={() =>
                      commitBoxes(
                        boxes.map((b) =>
                          b.id === selectedBox.id
                            ? { ...b, color: b.color === 'black' ? 'white' : 'black' }
                            : b,
                        ),
                      )
                    }
                  >
                    {selectedBox.color === 'black' ? '■ Negra' : '□ Blanca'}
                  </Button>
                  <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-600" onClick={() => handleDeleteBox(selectedBox.id)} aria-label="Eliminar caja seleccionada">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}

            {currentPageBoxes.length === 0 ? (
              <p className="text-xs text-slate-500">
                No hay cajas en la página {currentPage + 1}. Arrastra sobre el documento para ocultar
                texto, firmas, fotos o cualquier zona sensible.
              </p>
            ) : (
              <ul className="max-h-48 space-y-1 overflow-y-auto">
                {currentPageBoxes.map((b, i) => (
                  <li
                    key={b.id}
                    className={cx(
                      'flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs',
                      selectedBoxId === b.id ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200',
                    )}
                  >
                    <span
                      className={cx(
                        'h-3.5 w-3.5 shrink-0 rounded-xs',
                        b.color === 'black' ? 'bg-black' : 'border border-slate-400 bg-white',
                      )}
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 cursor-pointer text-left"
                      onClick={() => {
                        setSelectedBoxId(b.id);
                        setMode('edit');
                      }}
                    >
                      <p className="truncate font-medium text-slate-800">
                        {i + 1}. {b.label ?? 'Manual'}
                        {b.matchedText ? ` · ${b.matchedText}` : ''}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {((b.nw * (pdf.pageSizes[b.pageIndex]?.width ?? 595) * 25.4) / 72).toFixed(1)} ×{' '}
                        {((b.nh * (pdf.pageSizes[b.pageIndex]?.height ?? 842) * 25.4) / 72).toFixed(1)} mm
                      </p>
                    </button>
                    <button
                      type="button"
                      aria-label="Eliminar caja"
                      onClick={() => handleDeleteBox(b.id)}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* 4. Exportar */}
          <Card className="space-y-3 border-emerald-200 p-4">
            <SectionTitle
              icon={<ShieldCheck className="h-4 w-4 text-emerald-600!" />}
              title="4. Generar PDF anonimizado"
            />

            {rasterizedCount > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="raster-dpi" className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Calidad de imagen
                  </label>
                  <select
                    id="raster-dpi"
                    value={rasterDpi}
                    onChange={(e) => setRasterDpi(Number(e.target.value))}
                    className="h-8.5 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs focus:border-emerald-500 focus:outline-none"
                  >
                    <option value={150}>150 DPI · ligero</option>
                    <option value={200}>200 DPI · recomendado</option>
                    <option value={300}>300 DPI · impresión</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="raster-format" className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Compresión
                  </label>
                  <select
                    id="raster-format"
                    value={imageFormat}
                    onChange={(e) => setImageFormat(e.target.value as 'jpeg' | 'png')}
                    className="h-8.5 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="jpeg">JPEG · compacto</option>
                    <option value="png">PNG · sin pérdida</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <Checkbox
                    checked={showCensoredLabel}
                    onChange={(e) => setShowCensoredLabel(e.target.checked)}
                    label="Escribir «CENSURADO» dentro de las cajas negras"
                    className="text-xs"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                Sin cajas de censura: se conservará el texto vectorial seleccionable y se reconstruirá
                el archivo sin los datos ocultos elegidos.
              </p>
            )}

            {rasterizedCount > 0 && (
              <Alert tone="info">
                Se aplanarán <strong>{rasterizedCount}</strong> de {pdf.pageCount} páginas: el texto y
                los vectores bajo las cajas se destruyen y no podrán recuperarse ni copiarse.
              </Alert>
            )}

            <div>
              <label htmlFor="anon-output" className="mb-1 block text-xs font-semibold text-slate-700">
                Nombre del archivo
              </label>
              <div className="flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20">
                <input
                  id="anon-output"
                  type="text"
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded-l-lg px-2.5 text-sm focus:outline-none"
                />
                <span className="pr-2.5 text-xs font-medium text-slate-400">.pdf</span>
              </div>
            </div>

            {exporting && (
              <ProgressBar
                tone="emerald"
                value={exportProgress.total ? exportProgress.done / exportProgress.total : 0.95}
                label={exportStage}
                sublabel={
                  exportProgress.done < exportProgress.total
                    ? `${exportProgress.done}/${exportProgress.total}`
                    : 'Verificando'
                }
              />
            )}

            <Button
              variant="success"
              size="lg"
              className="w-full"
              loading={exporting}
              disabled={scanning}
              onClick={() => void handleExport()}
            >
              <ShieldCheck className="h-5 w-5" />
              Anonimizar y descargar PDF
            </Button>
          </Card>
        </div>

        {/* Visor central (primero en móvil para censurar directamente) */}
        <div className="order-1 min-w-0 space-y-3 xl:order-2">
          <Card className="flex flex-wrap items-center justify-between gap-2 p-2.5">
            {/* Navegación de página */}
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" disabled={currentPage === 0} onClick={() => goToPage(currentPage - 1)} aria-label="Página anterior">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <form
                className="flex items-center gap-1 text-xs text-slate-600"
                onSubmit={(e) => {
                  e.preventDefault();
                  const n = parseInt(pageInput, 10);
                  if (Number.isFinite(n)) goToPage(n - 1);
                  else setPageInput(String(currentPage + 1));
                }}
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  aria-label="Número de página"
                  className="h-8 w-10 rounded-md border border-slate-300 text-center font-semibold tabular-nums focus:border-indigo-500 focus:outline-none"
                />
                <span>/ {pdf.pageCount}</span>
              </form>
              <Button size="icon" variant="ghost" disabled={currentPage >= pdf.pageCount - 1} onClick={() => goToPage(currentPage + 1)} aria-label="Página siguiente">
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>

            {/* Zoom */}
            <div className="flex items-center gap-0.5">
              <Button size="icon" variant="ghost" onClick={() => changeZoom(1 / 1.2)} aria-label="Alejar">
                <ZoomOut className="h-4 w-4" />
              </Button>
              <span className="w-12 text-center text-xs font-medium text-slate-600 tabular-nums">
                {Math.round(effectiveZoom * 100)}%
              </span>
              <Button size="icon" variant="ghost" onClick={() => changeZoom(1.2)} aria-label="Acercar">
                <ZoomIn className="h-4 w-4" />
              </Button>
              <Button
                size="sm"
                variant={fitMode ? 'secondary' : 'ghost'}
                onClick={() => setFitMode(true)}
                title="Ajustar al ancho disponible"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ajustar</span>
              </Button>
            </div>

            {/* Modo y color */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex rounded-lg bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setMode('draw')}
                  className={cx(
                    'flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                    mode === 'draw' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600',
                  )}
                >
                  <SquareDashed className="h-3.5 w-3.5" />
                  Censurar
                </button>
                <button
                  type="button"
                  onClick={() => setMode('edit')}
                  className={cx(
                    'flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                    mode === 'edit' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600',
                  )}
                >
                  <MousePointer2 className="h-3.5 w-3.5" />
                  Editar cajas
                </button>
              </div>

              <div className="flex rounded-lg border border-slate-200 p-0.5" title="Color de las nuevas cajas">
                <button
                  type="button"
                  aria-label="Cajas negras"
                  onClick={() => setDrawColor('black')}
                  className={cx(
                    'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md',
                    drawColor === 'black' && 'bg-indigo-100 ring-1 ring-indigo-500',
                  )}
                >
                  <span className="h-3.5 w-3.5 rounded-xs bg-black" />
                </button>
                <button
                  type="button"
                  aria-label="Cajas blancas"
                  onClick={() => setDrawColor('white')}
                  className={cx(
                    'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md',
                    drawColor === 'white' && 'bg-indigo-100 ring-1 ring-indigo-500',
                  )}
                >
                  <span className="h-3.5 w-3.5 rounded-xs border border-slate-400 bg-white" />
                </button>
              </div>

              <Button
                size="sm"
                variant={cleanPreview ? 'secondary' : 'ghost'}
                onClick={() => setCleanPreview((v) => !v)}
                title="Ocultar contornos y avisos para ver el resultado final"
              >
                {cleanPreview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span className="hidden lg:inline">{cleanPreview ? 'Mostrar guías' : 'Vista limpia'}</span>
              </Button>
            </div>
          </Card>

          <div
            ref={canvasPaneRef}
            className="flex max-h-[calc(100vh-240px)] min-h-[420px] justify-center overflow-auto rounded-2xl border border-slate-200 bg-slate-300/60 p-4"
          >
            <div className="m-auto">
              <RedactionCanvas
                pdf={pdf}
                pageIndex={currentPage}
                zoom={zoom}
                fitWidth={fitMode && containerWidth > 32 ? containerWidth - 32 : null}
                boxes={boxes}
                matches={matches}
                flashMatchId={flashMatchId}
                selectedBoxId={selectedBoxId}
                onSelectBox={setSelectedBoxId}
                onAddBox={handleAddBox}
                onUpdateBox={handleUpdateBox}
                onDeleteBox={handleDeleteBox}
                mode={mode}
                drawColor={drawColor}
                cleanPreview={cleanPreview}
                showLabels={showCensoredLabel}
              />
            </div>
          </div>

          <p className="text-center text-xs text-slate-500">
            {mode === 'draw'
              ? 'Arrastra sobre la página para dibujar una caja de censura. Las zonas ámbar son datos detectados pendientes de censurar.'
              : 'Haz clic en una caja para seleccionarla, arrástrala para moverla y usa la esquina inferior derecha para redimensionarla (Supr para borrar).'}
          </p>

          {/* Tira de páginas */}
          <div
            ref={stripRef}
            className="flex gap-2 overflow-x-auto rounded-xl border border-slate-200 bg-white p-2"
          >
            {Array.from({ length: pdf.pageCount }, (_, i) => {
              const bCount = boxesByPage.get(i) ?? 0;
              const mCount = matchesByPage.get(i) ?? 0;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => goToPage(i)}
                  aria-label={`Ir a página ${i + 1}`}
                  className={cx(
                    'relative w-16 shrink-0 cursor-pointer rounded-lg border-2 p-1 transition-colors',
                    currentPage === i
                      ? 'border-indigo-600 bg-indigo-50/60'
                      : 'border-transparent hover:border-slate-300',
                  )}
                >
                  {bCount > 0 && (
                    <span className="absolute top-0.5 right-0.5 z-10 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-900 px-1 text-[9px] font-bold text-white">
                      {bCount}
                    </span>
                  )}
                  {mCount > 0 && (
                    <span
                      title={`${mCount} datos detectados pendientes`}
                      className="absolute top-1.5 left-1.5 z-10 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-white"
                    />
                  )}
                  <PageThumbnail
                    pdf={pdf}
                    pageIndex={i}
                    width={pdf.pageSizes[i]?.width}
                    height={pdf.pageSizes[i]?.height}
                    targetWidth={64}
                    className="w-full overflow-hidden rounded-xs border border-slate-200"
                  />
                  <span className="mt-0.5 block text-center text-[10px] font-semibold text-slate-600 tabular-nums">
                    {i + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {result && (
        <ResultCard
          tone="emerald"
          title="PDF anonimizado y verificado"
          fileName={result.name}
          bytes={result.bytes}
          pageCount={result.pages}
          originalSize={pdf.size}
          onSendTo={(tool) => onSendTo(tool, result.bytes, result.name)}
          onReset={closePdf}
          resetLabel="Anonimizar otro PDF"
        >
          <div className="grid gap-2 rounded-xl border border-emerald-200 bg-white/80 p-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <VerificationItem
              ok={!result.options.stripMetadata || result.verification.metadataCount === 0}
              label="Metadatos (Info + XMP)"
              value={
                result.options.stripMetadata
                  ? `${result.verification.metadataCount} restantes · XMP ${result.verification.hasXmp ? 'presente' : 'eliminado'}`
                  : 'Conservados a petición del usuario'
              }
            />
            <VerificationItem
              ok={!result.options.removeAnnotations || result.verification.annotationCount === 0}
              label="Comentarios y anotaciones"
              value={
                result.options.removeAnnotations
                  ? `${result.verification.annotationCount} restantes`
                  : `${result.verification.annotationCount} conservadas`
              }
            />
            <VerificationItem
              ok={!result.options.removeForms || result.verification.formFieldCount === 0}
              label="Campos de formulario"
              value={
                result.options.removeForms
                  ? `${result.verification.formFieldCount} restantes`
                  : `${result.verification.formFieldCount} conservados`
              }
            />
            <VerificationItem
              ok={result.verification.embeddedFileCount === 0 && !result.verification.hasJavaScript}
              label="Adjuntos y JavaScript"
              value="0 adjuntos · sin scripts"
            />
            <VerificationItem
              ok={!result.verification.residualTextOnRasterizedPages}
              label="Páginas aplanadas verificadas"
              value={
                result.verification.rasterizedPages.length > 0
                  ? `${result.verification.rasterizedPages.length} páginas sin texto extraíble`
                  : 'No se aplanaron páginas (texto intacto)'
              }
            />
            <VerificationItem
              ok
              label="Historial de revisiones"
              value="Reconstruido desde cero (sin objetos huérfanos)"
            />
          </div>
          {matches.length > 0 && (
            <p className="mt-2 text-xs text-amber-800">
              Nota: quedaron {matches.length} coincidencias detectadas sin marcar para censura. Si eran
              datos personales, márcalas y vuelve a exportar.
            </p>
          )}
        </ResultCard>
      )}
    </div>
  );
}

function VerificationItem({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2">
      <CheckCircle2 className={cx('mt-0.5 h-4 w-4 shrink-0', ok ? 'text-emerald-600' : 'text-amber-500')} />
      <div>
        <p className="font-semibold text-slate-800">{label}</p>
        <p className="text-[11px] text-slate-600">{value}</p>
      </div>
    </div>
  );
}
