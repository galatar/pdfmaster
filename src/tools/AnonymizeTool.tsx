import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CheckCircle2,
  RotateCcw,
  RotateCw,
  FileLock2,
  Lock,
  ScanSearch,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Dropzone } from '../components/Dropzone';
import { FullscreenViewer, fitPage } from '../components/FullscreenViewer';
import { PageThumbnail, clearThumbnailCacheFor } from '../components/PageThumbnail';
import { PrivacyReportPanel } from '../components/PrivacyReport';
import { RedactionCanvas } from '../components/RedactionCanvas';
import { BoxesPanel } from '../components/anonymize/BoxesPanel';
import {
  AUTO_CATEGORIES,
  DetectionPanel,
  type AutoCategory,
} from '../components/anonymize/DetectionPanel';
import { ExportPanel } from '../components/anonymize/ExportPanel';
import { HiddenDataPanel } from '../components/anonymize/HiddenDataPanel';
import { ViewerToolbar } from '../components/anonymize/ViewerToolbar';
import { ResultCard } from '../components/ResultCard';
import {
  Alert,
  Badge,
  Button,
  Card,
  cx,
} from '../components/ui';
import { usePdfLoader } from '../context/PdfLoaderContext';
import { checkOcrAvailability, terminateOcr } from '../lib/ocr';
import { anonymizePdf } from '../lib/pdfOperations';
import {
  SCANNED_PAGE_MAX_CHARS,
  lowConfidenceNotice,
  nerWarningFor,
  scanDocument,
  type OcrMode,
} from '../lib/detection';
import { terminateNer } from '../lib/ner';
import { inspectPdf } from '../lib/pdfSecurity';
import { PII_CATEGORY_LABELS } from '../lib/pii';
import {
  buildPageTextIndex,
  type PageTextIndex,
} from '../lib/textGeometry';
import { baseFileName, clamp, downloadPdf, formatBytes, uid } from '../lib/utils';
import type {
  AnonymizeOptions,
  AnonymizeVerification,
  LoadedPdf,
  NormalizedRect,
  PiiMatch,
  PrivacyReport,
  RedactionBox,
  RedactionColor,
  Rotation,
  ToolSharedProps,
} from '../types';

/** Orden al pulsar el botón de color de la caja seleccionada. */
const NEXT_COLOR: Record<RedactionColor, RedactionColor> = { black: 'white', white: 'hatch', hatch: 'black' };

interface ExportResult {
  bytes: Uint8Array;
  name: string;
  pages: number;
  verification: AnonymizeVerification;
  options: AnonymizeOptions;
}

const MAX_BOX_HISTORY = 60;
/** Margen (px) que deja «Ajustar» entre la página y el borde del visor; cubre una barra de scroll clásica. */
const FIT_GUTTER = 16;

export function AnonymizeTool({
  onSendTo,
  incoming,
  isActive = true,
}: ToolSharedProps & { isActive?: boolean }) {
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
  const [categories, setCategories] = useState<Record<AutoCategory, boolean>>({
    name: true,
    address: true,
    dni: true,
    email: true,
    phone: true,
    iban: true,
    card: true,
    csv: true,
    qr: true,
    barcode: true,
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
  const [detectionNotice, setDetectionNotice] = useState<string | null>(null);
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
  const [fullscreen, setFullscreen] = useState(false);
  /** Giro de cada página (índice 0-based); se aplica también al PDF exportado. */
  const [pageRotations, setPageRotations] = useState<Record<number, Rotation>>({});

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
    setPageRotations({});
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
      if (chars < SCANNED_PAGE_MAX_CHARS) setLooksScanned(true);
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
   * Busca en todo el documento los tipos de dato marcados en las etiquetas de la sección 2
   * (nombres, direcciones, DNI, emails…) y los términos propios, y deja las coincidencias
   * en la lista para revisarlas antes de censurar.
   */
  const runDetection = async () => {
    if (!pdf || scanning) return;
    const activeCats = AUTO_CATEGORIES.filter((c) => categories[c.id]).map((c) => c.id);
    const includeCustom = customTerms.length > 0;
    if (activeCats.length === 0 && !includeCustom) {
      setActionError('Activa al menos un tipo de dato o añade un nombre/término personalizado para buscar.');
      return;
    }

    setActionError(null);
    setNerWarning(null);
    setScanning(true);
    try {
      const result = await scanDocument(pdf, {
        categories: [...activeCats, ...(includeCustom ? (['custom'] as const) : [])],
        customTerms,
        wholeWord,
        ocrMode,
        ocrAvailable: ocrAvailable === true,
        useNer,
        existingBoxes: boxes,
        textCache: textCache.current,
        ocrCache: ocrCache.current,
        onProgress: setScanProgress,
      });
      setMatches(result.matches);
      setScanDone(true);
      setNerWarning(nerWarningFor(result));
      setDetectionNotice(lowConfidenceNotice(result));
      if (result.matches.length > 0) setCurrentPage(result.matches[0].pageIndex);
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

  const handleScan = () => void runDetection();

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
      pageRotations,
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
      // El panel «Informe del PDF original» sigue describiendo el original. Lo que queda en
      // el PDF exportado lo dice la verificación real de la tarjeta de resultado.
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
    setPageRotations({});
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

  const rotationOf = (i: number): Rotation => pageRotations[i] ?? 0;
  /** Tamaño de la página tal como se ve, con su giro aplicado. */
  const visualSize = (i: number) => {
    const size = pdf?.pageSizes[i] ?? { width: 595, height: 842 };
    return rotationOf(i) % 180 === 0 ? size : { width: size.height, height: size.width };
  };
  const currentPageWidthPt = visualSize(currentPage).width;

  const rotateCurrentPage = (delta: 90 | -90) => {
    setPageRotations((prev) => ({
      ...prev,
      [currentPage]: ((((prev[currentPage] ?? 0) + delta) % 360) + 360) % 360 as Rotation,
    }));
  };
  const effectiveZoom = fitMode && containerWidth > 32 ? (containerWidth - FIT_GUTTER) / currentPageWidthPt : zoom;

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <h1 className="max-w-xs truncate text-base font-semibold text-slate-900 sm:max-w-md" title={pdf.name}>
              <span className="sr-only">Anonimizar: </span>
              {pdf.name}
            </h1>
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

      <div className="grid items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
        {/* Panel lateral de controles (en móvil aparece debajo del visor) */}
        <div className="order-2 space-y-4 xl:order-1 xl:max-h-[calc(100vh-100px)] xl:overflow-y-auto xl:pr-1">
          <PrivacyReportPanel report={report} />

          {/* 1. Datos ocultos */}
          <HiddenDataPanel
            stripMetadata={stripMetadata}
            setStripMetadata={setStripMetadata}
            removeAnnotations={removeAnnotations}
            setRemoveAnnotations={setRemoveAnnotations}
            removeForms={removeForms}
            setRemoveForms={setRemoveForms}
            flattenAll={flattenAll}
            setFlattenAll={setFlattenAll}
          />

          {/* 2. Detección automática */}
          <DetectionPanel
            useNer={useNer}
            setUseNer={setUseNer}
            nerWarning={nerWarning}
            onDismissNerWarning={() => setNerWarning(null)}
            categories={categories}
            onToggleCategory={(id) => setCategories((prev) => ({ ...prev, [id]: !prev[id] }))}
            detectionNotice={detectionNotice}
            onDismissDetectionNotice={() => setDetectionNotice(null)}
            customInput={customInput}
            setCustomInput={setCustomInput}
            customTerms={customTerms}
            onAddCustomTerms={addCustomTerms}
            onRemoveCustomTerm={(t) => setCustomTerms((prev) => prev.filter((x) => x !== t))}
            wholeWord={wholeWord}
            setWholeWord={setWholeWord}
            ocrMode={ocrMode}
            setOcrMode={setOcrMode}
            ocrAvailable={ocrAvailable}
            scanning={scanning}
            scanDone={scanDone}
            scanProgress={scanProgress}
            onScan={handleScan}
            matches={matches}
            visibleMatches={visibleMatches}
            selectedMatchCount={selectedMatchCount}
            onlyCurrentPageMatches={onlyCurrentPageMatches}
            onToggleOnlyCurrentPage={() => setOnlyCurrentPageMatches((v) => !v)}
            currentPage={currentPage}
            flashMatchId={flashMatchId}
            onLocateMatch={locateMatch}
            onToggleMatch={(id) =>
              setMatches((prev) => prev.map((x) => (x.id === id ? { ...x, selected: !x.selected } : x)))
            }
            onSelectAll={() =>
              setMatches((prev) =>
                prev.map((m) =>
                  onlyCurrentPageMatches && m.pageIndex !== currentPage ? m : { ...m, selected: true },
                ),
              )
            }
            onSelectNone={() => setMatches((prev) => prev.map((m) => ({ ...m, selected: false })))}
            onCensorSelected={censorSelectedMatches}
            hasBoxes={boxes.length > 0}
          />

          {/* 3. Cajas de censura */}
          <BoxesPanel
            totalBoxes={boxes.length}
            pagesWithBoxes={pagesWithBoxes}
            pageCount={pdf.pageCount}
            pageSizes={pdf.pageSizes}
            currentPage={currentPage}
            currentPageBoxes={currentPageBoxes}
            selectedBox={selectedBox}
            canUndo={boxHistoryIdx > 0}
            onUndo={undoBoxes}
            onClearPage={() => commitBoxes(boxes.filter((b) => b.pageIndex !== currentPage))}
            confirmClearAll={confirmClearAll}
            setConfirmClearAll={setConfirmClearAll}
            onClearAll={() => commitBoxes([])}
            onToggleSelectedColor={() => {
              if (!selectedBox) return;
              commitBoxes(
                boxes.map((b) =>
                  b.id === selectedBox.id ? { ...b, color: NEXT_COLOR[b.color] } : b,
                ),
              );
            }}
            onDeleteBox={handleDeleteBox}
            onPickBox={(id) => {
              setSelectedBoxId(id);
              setMode('edit');
            }}
          />

          {/* 4. Exportar */}
          <ExportPanel
            rasterizedCount={rasterizedCount}
            pageCount={pdf.pageCount}
            rasterDpi={rasterDpi}
            setRasterDpi={setRasterDpi}
            imageFormat={imageFormat}
            setImageFormat={setImageFormat}
            showCensoredLabel={showCensoredLabel}
            setShowCensoredLabel={setShowCensoredLabel}
            outputName={outputName}
            setOutputName={setOutputName}
            exporting={exporting}
            exportStage={exportStage}
            exportProgress={exportProgress}
            disabled={scanning}
            onExport={() => void handleExport()}
          />
        </div>

        {/* Visor central (primero en móvil para censurar directamente) */}
        <div className="order-1 min-w-0 space-y-3 xl:order-2">
          <ViewerToolbar
            currentPage={currentPage}
            pageCount={pdf.pageCount}
            pageInput={pageInput}
            setPageInput={setPageInput}
            goToPage={goToPage}
            effectiveZoom={effectiveZoom}
            onZoom={changeZoom}
            fitMode={fitMode}
            onFit={() => setFitMode(true)}
            mode={mode}
            setMode={setMode}
            drawColor={drawColor}
            setDrawColor={setDrawColor}
            cleanPreview={cleanPreview}
            onToggleCleanPreview={() => setCleanPreview((v) => !v)}
            onFullscreen={() => {
              setSelectedBoxId(null);
              setFullscreen(true);
            }}
            pageRotation={rotationOf(currentPage)}
            onRotate={rotateCurrentPage}
          />

          <div
            ref={canvasPaneRef}
            className="flex max-h-[calc(100vh-240px)] min-h-[420px] lg:max-h-[calc(100vh-160px)] justify-center overflow-auto rounded-2xl border border-slate-200 bg-slate-300/60 p-2"
          >
            <div className="m-auto">
              <RedactionCanvas
                pdf={pdf}
                pageIndex={currentPage}
                zoom={zoom}
                fitWidth={fitMode && containerWidth > 32 ? containerWidth - FIT_GUTTER : null}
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
                isActive={isActive && !fullscreen}
                rotation={rotationOf(currentPage)}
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
                    rotation={rotationOf(i)}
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

      {fullscreen && isActive && (
        <FullscreenViewer
          pageCount={pdf.pageCount}
          pageIndex={currentPage}
          onPageChange={goToPage}
          onClose={() => setFullscreen(false)}
          title={pdf.name}
          actions={
            <>
              <button
                type="button"
                onClick={() => rotateCurrentPage(-90)}
                aria-label="Girar la página a la izquierda"
                title="Girar esta página a la izquierda"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-slate-300 hover:bg-white/15 hover:text-white"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => rotateCurrentPage(90)}
                aria-label="Girar la página a la derecha"
                title="Girar esta página a la derecha"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-slate-300 hover:bg-white/15 hover:text-white"
              >
                <RotateCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setCleanPreview((v) => !v)}
                title="Ocultar contornos y avisos para ver el resultado final"
                className={cx(
                  'flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium',
                  cleanPreview ? 'bg-white/20 text-white' : 'text-slate-300 hover:bg-white/15',
                )}
              >
                {cleanPreview ? 'Guías' : 'Limpiar'}
              </button>
            </>
          }
          renderPage={(i, area) => {
            const size = visualSize(i);
            return (
              <div className="shrink-0 shadow-2xl">
                <RedactionCanvas
                  pdf={pdf}
                  pageIndex={i}
                  zoom={1}
                  fitWidth={fitPage(size.width, size.height, area).width}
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
                  isActive={isActive}
                  rotation={rotationOf(i)}
                />
              </div>
            );
          }}
        />
      )}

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
              ok={result.verification.orphanObjectCount === 0}
              label="Restos ocultos en el archivo"
              value={
                result.verification.orphanObjectCount === 0
                  ? 'Reconstruido desde cero: sin historial ni objetos huérfanos'
                  : Number.isFinite(result.verification.orphanObjectCount)
                    ? `${result.verification.orphanObjectCount} objetos huérfanos: no compartas este PDF`
                    : 'No se pudo comprobar el archivo: no compartas este PDF'
              }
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
