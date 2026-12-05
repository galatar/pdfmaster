import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  FileStack,
  GripVertical,
  LockKeyhole,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Dropzone } from '../components/Dropzone';
import { PageThumbnail, clearThumbnailCacheFor } from '../components/PageThumbnail';
import { ResultCard } from '../components/ResultCard';
import { Alert, Badge, Button, Card, Checkbox, ProgressBar, cx } from '../components/ui';
import { usePdfLoader } from '../context/PdfLoaderContext';
import { mergePdfs } from '../lib/pdfOperations';
import { baseFileName, downloadPdf, formatBytes, parsePageRange, uid } from '../lib/utils';
import type { LoadedPdf, ToolId } from '../types';

interface MergeItem {
  key: string;
  pdf: LoadedPdf;
  range: string;
}

export interface ToolSharedProps {
  onSendTo: (tool: ToolId, bytes: Uint8Array, name: string) => Promise<void>;
  incoming?: { bytes: Uint8Array; name: string; token: number } | null;
}

export function MergeTool({ onSendTo, incoming }: ToolSharedProps) {
  const { loadFiles, loadBytes, loadingFile, lastError, clearError } = usePdfLoader();
  const [items, setItems] = useState<MergeItem[]>([]);
  const itemsRef = useRef<MergeItem[]>([]);
  itemsRef.current = items;

  const [stripMetadata, setStripMetadata] = useState(true);
  const [outputName, setOutputName] = useState('PDFMaster_unido');
  const [rangeErrors, setRangeErrors] = useState<Record<string, string>>({});
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [actionError, setActionError] = useState<string | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; name: string; pages: number } | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const handledToken = useRef<number>(0);

  useEffect(() => {
    return () => {
      for (const it of itemsRef.current) {
        void it.pdf.pdfjsDoc.destroy().catch(() => undefined);
        clearThumbnailCacheFor(it.pdf.id);
      }
    };
  }, []);

  useEffect(() => {
    if (!incoming || incoming.token === handledToken.current) return;
    handledToken.current = incoming.token;
    void (async () => {
      const pdf = await loadBytes(incoming.bytes, incoming.name);
      setItems((prev) => [...prev, { key: uid('merge'), pdf, range: '' }]);
      setResult(null);
      setOutputName(`${baseFileName(incoming.name)}_unido`);
    })();
  }, [incoming, loadBytes]);

  const addFiles = async (files: File[]) => {
    clearError();
    setActionError(null);
    const loaded = await loadFiles(files);
    if (loaded.length > 0) {
      setItems((prev) => [
        ...prev,
        ...loaded.map((pdf) => ({ key: uid('merge'), pdf, range: '' })),
      ]);
      setResult(null);
    }
  };

  const destroyItem = (item: MergeItem) => {
    void item.pdf.pdfjsDoc.destroy().catch(() => undefined);
    clearThumbnailCacheFor(item.pdf.id);
  };

  const removeItem = (key: string) => {
    setItems((prev) => {
      const found = prev.find((it) => it.key === key);
      if (found) destroyItem(found);
      return prev.filter((it) => it.key !== key);
    });
    setResult(null);
  };

  const moveItem = (index: number, delta: number) => {
    setItems((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setResult(null);
  };

  const clearAll = () => {
    for (const it of items) destroyItem(it);
    setItems([]);
    setResult(null);
    setRangeErrors({});
    setActionError(null);
    setOutputName('PDFMaster_unido');
  };

  const parsedSelection = useMemo(() => {
    let totalPages = 0;
    let valid = true;
    for (const it of items) {
      try {
        totalPages += parsePageRange(it.range, it.pdf.pageCount).length;
      } catch {
        valid = false;
      }
    }
    return { totalPages, valid };
  }, [items]);

  const handleMerge = async () => {
    if (items.length < 2 || working) return;
    setActionError(null);
    const errors: Record<string, string> = {};
    const entries: Array<{ pdf: LoadedPdf; indices: number[] }> = [];

    for (const it of items) {
      try {
        const indices = parsePageRange(it.range, it.pdf.pageCount);
        entries.push({ pdf: it.pdf, indices });
      } catch (err) {
        errors[it.key] = err instanceof Error ? err.message : 'Rango no válido';
      }
    }
    setRangeErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setWorking(true);
    setProgress({ done: 0, total: parsedSelection.totalPages });
    try {
      const total = entries.reduce((acc, e) => acc + e.indices.length, 0);
      const bytes = await mergePdfs(entries, {
        stripMetadata,
        onProgress: (done, t) => setProgress({ done, total: t }),
      });
      const name = `${baseFileName(outputName)}.pdf`;
      setResult({ bytes, name, pages: total });
      downloadPdf(bytes, name);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudieron unir los PDFs.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Unir PDFs</h1>
        <p className="mt-1 text-sm text-slate-600">
          Combina dos o más documentos en uno solo. Reordénalos y elige qué páginas incluir de cada uno.
        </p>
      </div>

      {(lastError || actionError) && (
        <Alert
          tone="error"
          title="No se pudo completar la operación"
          onClose={() => {
            clearError();
            setActionError(null);
          }}
        >
          {actionError ?? lastError}
        </Alert>
      )}

      <Dropzone
        multiple
        compact={items.length > 0}
        loading={!!loadingFile}
        loadingLabel={loadingFile ? `Abriendo ${loadingFile}…` : undefined}
        onFiles={(files) => void addFiles(files)}
        title={
          items.length > 0
            ? 'Añade más PDFs arrastrándolos aquí o haz clic'
            : undefined
        }
      />

      {items.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex items-center gap-2">
              <FileStack className="h-4.5 w-4.5 text-indigo-600" />
              <span className="text-sm font-semibold text-slate-800">
                {items.length} {items.length === 1 ? 'archivo' : 'archivos'}
              </span>
              {parsedSelection.valid && (
                <Badge tone="indigo">{parsedSelection.totalPages} páginas en total</Badge>
              )}
            </div>
            <Button size="sm" variant="ghost" onClick={clearAll} disabled={working}>
              <Trash2 className="h-3.5 w-3.5" />
              Limpiar lista
            </Button>
          </div>

          <ul className="divide-y divide-slate-100">
            {items.map((item, index) => (
              <li
                key={item.key}
                draggable={!working}
                onDragStart={(e) => {
                  setDragKey(item.key);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', item.key);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragKey && dragKey !== item.key) setDropTargetKey(item.key);
                }}
                onDragLeave={() => {
                  if (dropTargetKey === item.key) setDropTargetKey(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const sourceKey = dragKey || e.dataTransfer.getData('text/plain');
                  setDragKey(null);
                  setDropTargetKey(null);
                  if (!sourceKey || sourceKey === item.key) return;
                  setItems((prev) => {
                    const from = prev.findIndex((x) => x.key === sourceKey);
                    const to = prev.findIndex((x) => x.key === item.key);
                    if (from < 0 || to < 0) return prev;
                    const next = [...prev];
                    const [moved] = next.splice(from, 1);
                    next.splice(to, 0, moved);
                    return next;
                  });
                  setResult(null);
                }}
                onDragEnd={() => {
                  setDragKey(null);
                  setDropTargetKey(null);
                }}
                className={cx(
                  'flex flex-col gap-3 p-3.5 transition-colors sm:flex-row sm:items-center',
                  dropTargetKey === item.key && 'bg-indigo-50/80',
                  dragKey === item.key && 'opacity-50',
                )}
              >
                <div className="flex items-center gap-2 sm:w-auto">
                  <button
                    type="button"
                    aria-label="Arrastrar para reordenar"
                    className="cursor-grab rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 active:cursor-grabbing"
                  >
                    <GripVertical className="h-5 w-5" />
                  </button>
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600 tabular-nums">
                    {index + 1}
                  </span>
                  <div className="h-16 w-12 shrink-0 overflow-hidden rounded border border-slate-200 bg-white shadow-2xs">
                    <PageThumbnail
                      pdf={item.pdf}
                      pageIndex={0}
                      width={item.pdf.pageSizes[0]?.width}
                      height={item.pdf.pageSizes[0]?.height}
                      targetWidth={80}
                      className="h-full w-full"
                    />
                  </div>
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900" title={item.pdf.name}>
                    {item.pdf.name}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <span>
                      {item.pdf.pageCount} {item.pdf.pageCount === 1 ? 'página' : 'páginas'} ·{' '}
                      {formatBytes(item.pdf.size)}
                    </span>
                    {item.pdf.encryptedFallback && (
                      <Badge tone="amber">
                        <LockKeyhole className="h-3 w-3" />
                        Protegido: se reconstruirá
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-2 sm:flex-nowrap">
                  <div className="w-full sm:w-36">
                    <label
                      htmlFor={`range-${item.key}`}
                      className="mb-1 block text-[11px] font-medium text-slate-500"
                    >
                      Páginas (vacío = todas)
                    </label>
                    <input
                      id={`range-${item.key}`}
                      type="text"
                      value={item.range}
                      disabled={working}
                      placeholder={`1-${item.pdf.pageCount}`}
                      onChange={(e) => {
                        const val = e.target.value;
                        setItems((prev) =>
                          prev.map((x) => (x.key === item.key ? { ...x, range: val } : x)),
                        );
                        setRangeErrors((prev) => {
                          if (!prev[item.key]) return prev;
                          const next = { ...prev };
                          delete next[item.key];
                          return next;
                        });
                        setResult(null);
                      }}
                      className={cx(
                        'h-8.5 w-full rounded-lg border px-2.5 font-mono text-xs focus:ring-2 focus:outline-none',
                        rangeErrors[item.key]
                          ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                          : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-500/20',
                      )}
                    />
                    {rangeErrors[item.key] && (
                      <p className="mt-1 text-[11px] leading-tight text-rose-600">{rangeErrors[item.key]}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-0.5">
                    <Button
                      size="icon"
                      variant="ghost"
                      title="Subir"
                      aria-label={`Subir ${item.pdf.name}`}
                      disabled={index === 0 || working}
                      onClick={() => moveItem(index, -1)}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      title="Bajar"
                      aria-label={`Bajar ${item.pdf.name}`}
                      disabled={index === items.length - 1 || working}
                      onClick={() => moveItem(index, 1)}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      title="Quitar de la lista"
                      aria-label={`Quitar ${item.pdf.name}`}
                      disabled={working}
                      onClick={() => removeItem(item.key)}
                      className="text-rose-500 hover:bg-rose-50 hover:text-rose-700"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="space-y-4 border-t border-slate-200 bg-slate-50/60 p-4">
            <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
              <div>
                <label htmlFor="merge-output" className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Nombre del archivo unido
                </label>
                <div className="flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
                  <input
                    id="merge-output"
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    className="h-9.5 min-w-0 flex-1 rounded-l-lg px-3 text-sm focus:outline-none"
                  />
                  <span className="pr-3 text-xs font-medium text-slate-400">.pdf</span>
                </div>
              </div>

              <Checkbox
                checked={stripMetadata}
                onChange={(e) => setStripMetadata(e.target.checked)}
                label="Eliminar metadatos del resultado"
                description="Quita autor, fechas y programa de origen del PDF final"
              />
            </div>

            {working && (
              <ProgressBar
                value={progress.total ? progress.done / progress.total : 0}
                label="Uniendo documentos en tu navegador…"
                sublabel={`${progress.done} / ${progress.total} páginas`}
              />
            )}

            {items.length < 2 && (
              <p className="text-xs text-amber-700">
                Añade al menos un segundo PDF para poder unirlos.
              </p>
            )}

            <div className="flex justify-end">
              <Button
                variant="primary"
                size="lg"
                loading={working}
                disabled={items.length < 2 || !parsedSelection.valid}
                onClick={() => void handleMerge()}
              >
                <Sparkles className="h-4.5 w-4.5" />
                Unir {items.length >= 2 ? `${items.length} PDFs` : 'PDFs'}
                {parsedSelection.valid && items.length >= 2 && ` (${parsedSelection.totalPages} págs.)`}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {result && (
        <ResultCard
          fileName={result.name}
          bytes={result.bytes}
          pageCount={result.pages}
          onSendTo={(tool) => onSendTo(tool, result.bytes, result.name)}
          onReset={clearAll}
          resetLabel="Unir otros PDFs"
        />
      )}
    </div>
  );
}
