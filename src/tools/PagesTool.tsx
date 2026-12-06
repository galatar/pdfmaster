import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  Copy,
  Eye,
  FilePlus2,
  FileX,
  LayoutGrid,
  LockKeyhole,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import { Dropzone } from '../components/Dropzone';
import { PageThumbnail, clearThumbnailCacheFor } from '../components/PageThumbnail';
import { ResultCard } from '../components/ResultCard';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Modal,
  ProgressBar,
  SectionTitle,
  cx,
} from '../components/ui';
import { usePdfLoader } from '../context/PdfLoaderContext';
import {
  buildDocumentFromItems,
  createBlankPageItem,
  createPageItems,
  normalizeRotation,
} from '../lib/pdfOperations';
import {
  A4_LANDSCAPE,
  A4_PORTRAIT,
  baseFileName,
  downloadPdf,
  parsePageRange,
  uid,
} from '../lib/utils';
import type { LoadedPdf, PageItem, Rotation } from '../types';
import type { ToolSharedProps } from './MergeTool';

type InsertPosition = 'end' | 'start' | 'beforeSelection' | 'afterSelection' | 'slot';

interface InsertModalState {
  mode: 'pdf' | 'blank';
  slotIndex: number | null; // insertar antes de este índice
}

const MAX_HISTORY = 60;

export function PagesTool({ onSendTo, incoming, isActive = true }: ToolSharedProps & { isActive?: boolean }) {
  const { loadFiles, loadBytes, loadingFile, lastError, clearError } = usePdfLoader();

  const [sources, setSources] = useState<Map<string, LoadedPdf>>(new Map());
  const sourcesRef = useRef<Map<string, LoadedPdf>>(sources);
  sourcesRef.current = sources;

  const [history, setHistory] = useState<PageItem[][]>([[]]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const items = history[historyIndex] ?? [];

  const [mainName, setMainName] = useState<string>('documento.pdf');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorIndexRef = useRef<number | null>(null);

  const [stripMetadata, setStripMetadata] = useState(false);
  const [outputName, setOutputName] = useState('documento_editado');
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [actionError, setActionError] = useState<string | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; name: string; pages: number } | null>(null);

  const [rangeInput, setRangeInput] = useState('');
  const [insertModal, setInsertModal] = useState<InsertModalState | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [gridSize, setGridSize] = useState<'sm' | 'md' | 'lg'>('md');

  // Drag & drop de páginas
  const [dragIds, setDragIds] = useState<string[]>([]);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const handledToken = useRef<number>(0);
  const gridRef = useRef<HTMLDivElement>(null);

  const destroyAllSources = useCallback((map: Map<string, LoadedPdf>) => {
    for (const pdf of map.values()) {
      void pdf.pdfjsDoc.destroy().catch(() => undefined);
      clearThumbnailCacheFor(pdf.id);
    }
  }, []);

  useEffect(() => {
    const ref = sourcesRef;
    return () => {
      for (const pdf of ref.current.values()) {
        void pdf.pdfjsDoc.destroy().catch(() => undefined);
        clearThumbnailCacheFor(pdf.id);
      }
    };
  }, []);

  const loadIntoWorkspace = useCallback(
    (pdf: LoadedPdf) => {
      destroyAllSources(sourcesRef.current);
      const map = new Map<string, LoadedPdf>([[pdf.id, pdf]]);
      setSources(map);
      setHistory([createPageItems(pdf)]);
      setHistoryIndex(0);
      setSelected(new Set());
      anchorIndexRef.current = null;
      setMainName(pdf.name);
      setOutputName(`${baseFileName(pdf.name)}_editado`);
      setResult(null);
      setActionError(null);
      if (pdf.encryptedFallback) {
        setActionError(
          'Este PDF estaba protegido con contraseña: sus páginas se reconstruirán como imágenes nítidas sin contraseña al guardar.',
        );
      }
    },
    [destroyAllSources],
  );

  useEffect(() => {
    if (!incoming || incoming.token === handledToken.current) return;
    handledToken.current = incoming.token;
    void loadBytes(incoming.bytes, incoming.name).then((pdf) => loadIntoWorkspace(pdf)).catch(() => undefined);
  }, [incoming, loadBytes, loadIntoWorkspace]);

  const commit = useCallback(
    (next: PageItem[]) => {
      const sliced = history.slice(0, historyIndex + 1);
      const updated = [...sliced, next];
      const trimmed =
        updated.length > MAX_HISTORY ? updated.slice(updated.length - MAX_HISTORY) : updated;
      setHistory(trimmed);
      setHistoryIndex(trimmed.length - 1);
      setResult(null);
    },
    [history, historyIndex],
  );

  const undo = useCallback(() => {
    setHistoryIndex((i) => Math.max(0, i - 1));
    setResult(null);
  }, []);

  const redo = useCallback(() => {
    setHistoryIndex((i) => Math.min(history.length - 1, i + 1));
    setResult(null);
  }, [history.length]);

  const selectedIndices = useMemo(() => {
    const idx: number[] = [];
    items.forEach((it, i) => {
      if (selected.has(it.id)) idx.push(i);
    });
    return idx;
  }, [items, selected]);

  const deleteSelected = useCallback(() => {
    if (selected.size === 0) return;
    if (selected.size >= items.length) {
      setActionError('Un PDF debe conservar al menos una página. No puedes eliminarlas todas.');
      return;
    }
    setActionError(null);
    commit(items.filter((it) => !selected.has(it.id)));
    setSelected(new Set());
    anchorIndexRef.current = null;
  }, [commit, items, selected]);

  const rotateSelected = (delta: 90 | -90, onlyId?: string) => {
    const target = onlyId ? new Set([onlyId]) : selected;
    if (target.size === 0) return;
    commit(
      items.map((it) =>
        target.has(it.id) ? { ...it, rotation: normalizeRotation(it.rotation + delta) } : it,
      ),
    );
  };

  const duplicateSelected = (onlyIndex?: number) => {
    const indices = onlyIndex !== undefined ? [onlyIndex] : selectedIndices;
    if (indices.length === 0) return;
    const next = [...items];
    const newIds = new Set<string>();
    // Insertar cada duplicado justo detrás de su original (de atrás hacia delante)
    for (let k = indices.length - 1; k >= 0; k--) {
      const idx = indices[k];
      const copy: PageItem = { ...next[idx], id: uid('page') };
      newIds.add(copy.id);
      next.splice(idx + 1, 0, copy);
    }
    commit(next);
    setSelected(newIds);
  };

  const moveSelected = (delta: -1 | 1) => {
    if (selectedIndices.length === 0) return;
    const next = [...items];
    if (delta === -1) {
      if (selectedIndices[0] === 0) return;
      for (const idx of selectedIndices) {
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      }
      anchorIndexRef.current = Math.max(0, (anchorIndexRef.current ?? 1) - 1);
    } else {
      const last = selectedIndices[selectedIndices.length - 1];
      if (last >= next.length - 1) return;
      for (let k = selectedIndices.length - 1; k >= 0; k--) {
        const idx = selectedIndices[k];
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
      }
      anchorIndexRef.current = Math.min(next.length - 1, (anchorIndexRef.current ?? 0) + 1);
    }
    commit(next);
  };

  const handleCardClick = (e: ReactMouseEvent, index: number, id: string) => {
    if (e.shiftKey && anchorIndexRef.current !== null) {
      const [a, b] = [Math.min(anchorIndexRef.current, index), Math.max(anchorIndexRef.current, index)];
      const rangeIds = items.slice(a, b + 1).map((it) => it.id);
      setSelected(e.ctrlKey || e.metaKey ? new Set([...selected, ...rangeIds]) : new Set(rangeIds));
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelected(next);
      anchorIndexRef.current = index;
      return;
    }
    setSelected(new Set([id]));
    anchorIndexRef.current = index;
  };

  const toggleCheck = (index: number, id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    anchorIndexRef.current = index;
  };

  const applyRangeSelection = () => {
    try {
      const indices = parsePageRange(rangeInput, items.length);
      setSelected(new Set(indices.map((i) => items[i].id)));
      setActionError(null);
      setRangeInput('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rango no válido.');
    }
  };

  // Atajos de teclado cuando la herramienta está visible y no se está escribiendo en un campo
  useEffect(() => {
    if (!isActive || items.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inField || insertModal || previewIndex !== null) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelected(new Set(items.map((it) => it.id)));
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected.size > 0) {
          e.preventDefault();
          deleteSelected();
        }
      } else if (e.key === 'Escape') {
        setSelected(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isActive,
    items,
    insertModal,
    previewIndex,
    selected.size,
    deleteSelected,
    undo,
    redo,
  ]);

  const computeInsertIndex = (pos: InsertPosition, slotIndex: number | null): number => {
    switch (pos) {
      case 'start':
        return 0;
      case 'beforeSelection':
        return selectedIndices.length > 0 ? selectedIndices[0] : 0;
      case 'afterSelection':
        return selectedIndices.length > 0 ? selectedIndices[selectedIndices.length - 1] + 1 : items.length;
      case 'slot':
        return slotIndex ?? items.length;
      case 'end':
      default:
        return items.length;
    }
  };

  const insertItems = (newItems: PageItem[], pos: InsertPosition, slotIndex: number | null) => {
    if (newItems.length === 0) return;
    const at = computeInsertIndex(pos, slotIndex);
    const next = [...items.slice(0, at), ...newItems, ...items.slice(at)];
    commit(next);
    setSelected(new Set(newItems.map((it) => it.id)));
    anchorIndexRef.current = at;
    setInsertModal(null);
  };

  const handleDropOnCard = (e: React.DragEvent, targetIdx: number) => {
    e.preventDefault();
    if (dragIds.length === 0) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    let insertAt = after ? targetIdx + 1 : targetIdx;

    const moving = items.filter((it) => dragIds.includes(it.id));
    const remaining = items.filter((it) => !dragIds.includes(it.id));
    const removedBefore = items
      .slice(0, insertAt)
      .filter((it) => dragIds.includes(it.id)).length;
    insertAt -= removedBefore;
    insertAt = Math.max(0, Math.min(remaining.length, insertAt));

    const next = [...remaining.slice(0, insertAt), ...moving, ...remaining.slice(insertAt)];
    setDragIds([]);
    setDropIndex(null);
    if (next.every((it, i) => it.id === items[i]?.id)) return;
    commit(next);
    setSelected(new Set(moving.map((it) => it.id)));
  };

  const handleSave = async () => {
    if (items.length === 0 || working) return;
    setWorking(true);
    setActionError(null);
    setProgress({ done: 0, total: items.length });
    try {
      const bytes = await buildDocumentFromItems(items, sources, {
        stripMetadata,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      const name = `${baseFileName(outputName)}.pdf`;
      setResult({ bytes, name, pages: items.length });
      downloadPdf(bytes, name);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo generar el PDF.');
    } finally {
      setWorking(false);
    }
  };

  const closeWorkspace = () => {
    destroyAllSources(sources);
    setSources(new Map());
    setHistory([[]]);
    setHistoryIndex(0);
    setSelected(new Set());
    setResult(null);
    setActionError(null);
  };

  const defaultInsertPos: InsertPosition =
    insertModal?.slotIndex !== null && insertModal?.slotIndex !== undefined
      ? 'slot'
      : selectedIndices.length > 0
        ? 'afterSelection'
        : 'end';

  const gridCols = {
    sm: 'grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8',
    md: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6',
    lg: 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4',
  }[gridSize];

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Añadir o eliminar páginas</h1>
          <p className="mt-1 text-sm text-slate-600">
            Elimina páginas, añade páginas en blanco o de otros PDFs, reordénalas arrastrando y gíralas.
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
            if (loaded[0]) loadIntoWorkspace(loaded[0]);
          }}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { title: 'Eliminar y reordenar', desc: 'Selecciona varias páginas con Ctrl o Mayús y arrástralas a su nueva posición.' },
            { title: 'Insertar donde quieras', desc: 'Añade páginas en blanco o de otro PDF al principio, al final o entre dos páginas.' },
            { title: 'Sin miedo a equivocarte', desc: 'Historial completo de deshacer y rehacer (Ctrl+Z) antes de guardar.' },
          ].map((f) => (
            <Card key={f.title} className="p-4">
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Organizar páginas</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span className="max-w-xs truncate font-medium sm:max-w-md" title={mainName}>
              {mainName}
            </span>
            <Badge tone="indigo">{items.length} páginas</Badge>
            {[...sources.values()].some((s) => s.encryptedFallback) && (
              <Badge tone="amber">
                <LockKeyhole className="h-3 w-3" />
                Con reconstrucción por contraseña
              </Badge>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={closeWorkspace}>
            <X className="h-4 w-4" />
            Cerrar PDF
          </Button>
        </div>
      </div>

      {(actionError || lastError) && (
        <Alert
          tone={actionError?.includes('reconstruirán') ? 'info' : 'error'}
          onClose={() => {
            setActionError(null);
            clearError();
          }}
        >
          {actionError ?? lastError}
        </Alert>
      )}

      {/* Barra de herramientas */}
      <Card className="space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5">
            <Button size="icon" variant="ghost" onClick={undo} disabled={historyIndex === 0} title="Deshacer (Ctrl+Z)">
              <Undo2 className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={redo}
              disabled={historyIndex >= history.length - 1}
              title="Rehacer (Ctrl+Mayús+Z)"
            >
              <Redo2 className="h-4 w-4" />
            </Button>
          </div>

          <div className="h-6 w-px bg-slate-200" />

          <Button
            size="sm"
            variant="primary"
            onClick={() => setInsertModal({ mode: 'pdf', slotIndex: null })}
          >
            <FilePlus2 className="h-4 w-4" />
            Añadir de otro PDF
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setInsertModal({ mode: 'blank', slotIndex: null })}
          >
            <Plus className="h-4 w-4" />
            Página en blanco
          </Button>

          <div className="ml-auto flex items-center gap-1">
            <span className="mr-1 hidden text-xs text-slate-500 sm:inline">Tamaño:</span>
            {(['sm', 'md', 'lg'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setGridSize(s)}
                aria-label={`Miniaturas ${s === 'sm' ? 'pequeñas' : s === 'md' ? 'medianas' : 'grandes'}`}
                className={cx(
                  'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md',
                  gridSize === s ? 'bg-indigo-100 text-indigo-700' : 'text-slate-400 hover:bg-slate-100',
                )}
              >
                <LayoutGrid className={cx(s === 'sm' ? 'h-3 w-3' : s === 'md' ? 'h-3.5 w-3.5' : 'h-4.5 w-4.5')} />
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
          <Badge tone={selected.size > 0 ? 'indigo' : 'slate'} className="mr-1">
            {selected.size} seleccionada{selected.size === 1 ? '' : 's'}
          </Badge>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(items.map((it) => it.id)))}>
            <CheckSquare className="h-3.5 w-3.5" />
            Todas
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
            <Square className="h-3.5 w-3.5" />
            Ninguna
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const inverted = items.filter((it) => !selected.has(it.id)).map((it) => it.id);
              setSelected(new Set(inverted));
            }}
          >
            Invertir
          </Button>

          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              applyRangeSelection();
            }}
          >
            <input
              type="text"
              value={rangeInput}
              onChange={(e) => setRangeInput(e.target.value)}
              placeholder="Ej. 1-3, 7"
              aria-label="Seleccionar páginas por rango"
              className="h-8 w-24 rounded-lg border border-slate-300 px-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
            />
            <Button size="sm" variant="outline" type="submit" disabled={!rangeInput.trim()}>
              Seleccionar
            </Button>
          </form>

          <div className="mx-1 hidden h-6 w-px bg-slate-200 md:block" />

          <div className="flex flex-wrap items-center gap-1.5 md:ml-auto">
            <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => moveSelected(-1)} title="Mover a la izquierda">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Mover</span>
            </Button>
            <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => moveSelected(1)} title="Mover a la derecha">
              <ArrowRight className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Mover</span>
            </Button>
            <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => rotateSelected(-90)} title="Rotar 90° a la izquierda">
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => rotateSelected(90)} title="Rotar 90° a la derecha">
              <RotateCw className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => duplicateSelected()}>
              <Copy className="h-3.5 w-3.5" />
              Duplicar
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={selected.size === 0 || selected.size === items.length}
              onClick={deleteSelected}
              title={
                selected.size === items.length
                  ? 'El PDF debe conservar al menos una página'
                  : 'Eliminar páginas seleccionadas (Supr)'
              }
            >
              <FileX className="h-3.5 w-3.5" />
              Eliminar{selected.size > 0 ? ` (${selected.size})` : ''}
            </Button>
          </div>
        </div>
      </Card>

      {/* Rejilla de páginas */}
      <div
        ref={gridRef}
        className={cx('grid gap-3', gridCols)}
        onDragOver={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setDropIndex(items.length);
          }
        }}
        onDrop={(e) => {
          if (e.target === e.currentTarget && dragIds.length > 0) {
            e.preventDefault();
            const moving = items.filter((it) => dragIds.includes(it.id));
            const remaining = items.filter((it) => !dragIds.includes(it.id));
            commit([...remaining, ...moving]);
            setDragIds([]);
            setDropIndex(null);
          }
        }}
      >
        {items.map((item, index) => {
          const isSelected = selected.has(item.id);
          const isDragging = dragIds.includes(item.id);
          const srcPdf = sources.get(item.sourceId);

          return (
            <div key={item.id} className="relative">
              {dropIndex === index && (
                <div className="absolute top-0 -left-2 z-10 h-full w-1 rounded-full bg-indigo-600" />
              )}
              <div
                draggable
                onDragStart={(e) => {
                  const ids = isSelected ? items.filter((it) => selected.has(it.id)).map((it) => it.id) : [item.id];
                  setDragIds(ids);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', item.id);
                }}
                onDragEnd={() => {
                  setDragIds([]);
                  setDropIndex(null);
                }}
                onDragOver={(e) => {
                  if (dragIds.length === 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const after = e.clientX > rect.left + rect.width / 2;
                  setDropIndex(after ? index + 1 : index);
                }}
                onDrop={(e) => {
                  e.stopPropagation();
                  handleDropOnCard(e, index);
                }}
                onClick={(e) => handleCardClick(e, index, item.id)}
                onDoubleClick={() => setPreviewIndex(index)}
                className={cx(
                  'group relative cursor-pointer overflow-hidden rounded-xl border-2 bg-white transition-all select-none',
                  isSelected
                    ? 'border-indigo-600 ring-2 ring-indigo-600/15'
                    : 'border-slate-200 hover:border-slate-300 hover:shadow-md',
                  isDragging && 'opacity-40',
                )}
              >
                <div className="flex items-center justify-between gap-1 border-b border-slate-100 px-2 py-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleCheck(index, item.id)}
                      aria-label={`Seleccionar página ${index + 1}`}
                      className="h-3.5 w-3.5 cursor-pointer rounded accent-indigo-600"
                    />
                    <span className="text-xs font-bold text-slate-800 tabular-nums">#{index + 1}</span>
                  </div>
                  {item.rotation !== 0 && (
                    <Badge tone="sky" className="px-1.5 text-[10px]">
                      {item.rotation}°
                    </Badge>
                  )}
                </div>

                <div className="checkerboard relative p-2">
                  <PageThumbnail
                    pdf={srcPdf}
                    pageIndex={item.sourcePageIndex}
                    width={item.width}
                    height={item.height}
                    rotation={item.rotation}
                    isBlank={item.isBlank}
                    targetWidth={gridSize === 'lg' ? 280 : gridSize === 'sm' ? 120 : 190}
                    className="mx-auto w-full max-w-full shadow-xs"
                  />

                  {/* Acciones rápidas al pasar el ratón */}
                  <div className="absolute inset-x-1.5 bottom-1.5 flex justify-center gap-0.5 rounded-lg bg-slate-900/85 p-1 opacity-0 backdrop-blur-xs transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      title="Vista previa grande"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewIndex(index);
                      }}
                      className="cursor-pointer rounded p-1 text-white hover:bg-white/20"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Insertar página después de esta"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInsertModal({ mode: 'pdf', slotIndex: index + 1 });
                      }}
                      className="cursor-pointer rounded p-1 text-white hover:bg-white/20"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Rotar 90°"
                      onClick={(e) => {
                        e.stopPropagation();
                        rotateSelected(90, item.id);
                      }}
                      className="cursor-pointer rounded p-1 text-white hover:bg-white/20"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Duplicar"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateSelected(index);
                      }}
                      className="cursor-pointer rounded p-1 text-white hover:bg-white/20"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    {items.length > 1 && (
                      <button
                        type="button"
                        title="Eliminar esta página"
                        onClick={(e) => {
                          e.stopPropagation();
                          commit(items.filter((it) => it.id !== item.id));
                          const nextSel = new Set(selected);
                          nextSel.delete(item.id);
                          setSelected(nextSel);
                        }}
                        className="cursor-pointer rounded p-1 text-rose-300 hover:bg-rose-500/30"
                      >
                        <FileX className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="truncate px-2 py-1.5 text-center text-[10px] text-slate-500" title={item.sourceName}>
                  {item.isBlank
                    ? 'Página en blanco'
                    : items.every((it) => it.sourceId === item.sourceId)
                      ? `Original pág. ${item.sourcePageIndex + 1}`
                      : `${item.sourceName.replace(/\.pdf$/i, '')} · p.${item.sourcePageIndex + 1}`}
                </div>
              </div>
              {dropIndex === index + 1 && (
                <div className="absolute top-0 -right-2 z-10 h-full w-1 rounded-full bg-indigo-600" />
              )}
            </div>
          );
        })}
      </div>

      <p className="text-center text-xs text-slate-500">
        Consejo: haz clic para seleccionar, <kbd className="rounded bg-slate-200 px-1 font-sans">Ctrl</kbd>+clic para varias,{' '}
        <kbd className="rounded bg-slate-200 px-1 font-sans">Mayús</kbd>+clic para un tramo y arrastra para reordenar. Doble clic para ampliar.
      </p>

      {/* Barra de exportación */}
      <Card className="space-y-4 p-4">
        <div className="grid gap-4 md:grid-cols-2 md:items-end">
          <div>
            <label htmlFor="pages-output" className="mb-1.5 block text-xs font-semibold text-slate-700">
              Nombre del archivo final
            </label>
            <div className="flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
              <input
                id="pages-output"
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
            label="Eliminar metadatos del documento"
            description="Recomendado si vas a compartir el PDF fuera de tu organización"
          />
        </div>

        {working && (
          <ProgressBar
            value={progress.total ? progress.done / progress.total : 0}
            label="Generando el nuevo PDF…"
            sublabel={`${progress.done} / ${progress.total} páginas`}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            El archivo original no se modifica: se crea una copia nueva con {items.length}{' '}
            {items.length === 1 ? 'página' : 'páginas'}.
          </p>
          <Button variant="primary" size="lg" loading={working} onClick={() => void handleSave()}>
            <Save className="h-4.5 w-4.5" />
            Guardar y descargar PDF
          </Button>
        </div>
      </Card>

      {result && (
        <ResultCard
          fileName={result.name}
          bytes={result.bytes}
          pageCount={result.pages}
          onSendTo={(tool) => onSendTo(tool, result.bytes, result.name)}
        />
      )}

      {/* Modal de inserción */}
      {insertModal && (
        <InsertPagesModal
          mode={insertModal.mode}
          items={items}
          defaultPos={defaultInsertPos}
          slotIndex={insertModal.slotIndex}
          hasSelection={selectedIndices.length > 0}
          referenceItem={
            insertModal.slotIndex !== null
              ? items[Math.max(0, Math.min(items.length - 1, insertModal.slotIndex - 1))]
              : selectedIndices.length > 0
                ? items[selectedIndices[selectedIndices.length - 1]]
                : items[items.length - 1]
          }
          onClose={() => setInsertModal(null)}
          onInsertPdf={(pdf, range, pos) => {
            const indices = parsePageRange(range, pdf.pageCount);
            const newItems = createPageItems(pdf, indices);
            setSources((prev) => {
              const next = new Map(prev);
              next.set(pdf.id, pdf);
              return next;
            });
            insertItems(newItems, pos, insertModal.slotIndex);
          }}
          onInsertBlank={(w, h, count, pos) => {
            const blanks = Array.from({ length: count }, () => createBlankPageItem(w, h));
            insertItems(blanks, pos, insertModal.slotIndex);
          }}
        />
      )}

      {/* Modal de vista previa */}
      <Modal
        open={previewIndex !== null}
        onClose={() => setPreviewIndex(null)}
        wide
        title={previewIndex !== null ? `Página ${previewIndex + 1} de ${items.length}` : ''}
      >
        {previewIndex !== null && items[previewIndex] && (
          <div className="checkerboard flex max-h-[70vh] items-center justify-center overflow-auto rounded-xl p-4">
            <PageThumbnail
              pdf={sources.get(items[previewIndex].sourceId)}
              pageIndex={items[previewIndex].sourcePageIndex}
              width={items[previewIndex].width}
              height={items[previewIndex].height}
              rotation={items[previewIndex].rotation}
              isBlank={items[previewIndex].isBlank}
              targetWidth={720}
              className="w-full max-w-xl shadow-lg"
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

function InsertPagesModal({
  mode: initialMode,
  items,
  defaultPos,
  slotIndex,
  hasSelection,
  referenceItem,
  onClose,
  onInsertPdf,
  onInsertBlank,
}: {
  mode: 'pdf' | 'blank';
  items: PageItem[];
  defaultPos: InsertPosition;
  slotIndex: number | null;
  hasSelection: boolean;
  referenceItem?: PageItem;
  onClose: () => void;
  onInsertPdf: (pdf: LoadedPdf, range: string, pos: InsertPosition) => void;
  onInsertBlank: (w: number, h: number, count: number, pos: InsertPosition) => void;
}) {
  const { loadFiles, loadingFile } = usePdfLoader();
  const [mode, setMode] = useState<'pdf' | 'blank'>(initialMode);
  const [pos, setPos] = useState<InsertPosition>(defaultPos);
  const [pickedPdf, setPickedPdf] = useState<LoadedPdf | null>(null);
  const [range, setRange] = useState('');
  const [sizeMode, setSizeMode] = useState<'a4p' | 'a4l' | 'same' | 'custom'>('a4p');
  const [customW, setCustomW] = useState('210');
  const [customH, setCustomH] = useState('297');
  const [count, setCount] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const insertedRef = useRef(false);
  const pickedRef = useRef<LoadedPdf | null>(null);
  pickedRef.current = pickedPdf;

  useEffect(() => {
    return () => {
      if (!insertedRef.current && pickedRef.current) {
        void pickedRef.current.pdfjsDoc.destroy().catch(() => undefined);
        clearThumbnailCacheFor(pickedRef.current.id);
      }
    };
  }, []);

  const mmToPt = (mm: number) => (mm * 72) / 25.4;

  const handleConfirm = () => {
    setError(null);
    if (mode === 'pdf') {
      if (!pickedPdf) {
        setError('Selecciona primero el PDF del que quieres añadir páginas.');
        return;
      }
      try {
        // Validar antes de marcar como insertado
        parsePageRange(range, pickedPdf.pageCount);
        insertedRef.current = true;
        onInsertPdf(pickedPdf, range, pos);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Rango no válido.');
      }
      return;
    }

    let w = A4_PORTRAIT[0];
    let h = A4_PORTRAIT[1];
    if (sizeMode === 'a4l') {
      [w, h] = A4_LANDSCAPE;
    } else if (sizeMode === 'same' && referenceItem) {
      const rot = referenceItem.rotation % 180 !== 0;
      w = rot ? referenceItem.height : referenceItem.width;
      h = rot ? referenceItem.width : referenceItem.height;
    } else if (sizeMode === 'custom') {
      const mmW = parseFloat(customW.replace(',', '.'));
      const mmH = parseFloat(customH.replace(',', '.'));
      if (!Number.isFinite(mmW) || !Number.isFinite(mmH) || mmW < 20 || mmH < 20 || mmW > 2000 || mmH > 2000) {
        setError('Introduce unas medidas válidas en milímetros (entre 20 y 2000 mm).');
        return;
      }
      w = mmToPt(mmW);
      h = mmToPt(mmH);
    }

    const n = parseInt(count, 10);
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      setError('Puedes añadir entre 1 y 100 páginas en blanco de una vez.');
      return;
    }
    onInsertBlank(w, h, n, pos);
  };

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title="Añadir páginas al documento"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" onClick={handleConfirm} loading={!!loadingFile}>
            <Plus className="h-4 w-4" />
            Insertar páginas
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode('pdf')}
            className={cx(
              'flex cursor-pointer items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-colors',
              mode === 'pdf' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900',
            )}
          >
            <FilePlus2 className="h-4 w-4" />
            Desde otro PDF
          </button>
          <button
            type="button"
            onClick={() => setMode('blank')}
            className={cx(
              'flex cursor-pointer items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-colors',
              mode === 'blank' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900',
            )}
          >
            <Plus className="h-4 w-4" />
            Páginas en blanco
          </button>
        </div>

        {mode === 'pdf' ? (
          !pickedPdf ? (
            <Dropzone
              compact
              loading={!!loadingFile}
              loadingLabel={loadingFile ? `Abriendo ${loadingFile}…` : undefined}
              onFiles={async (files) => {
                const loaded = await loadFiles(files);
                if (loaded[0]) {
                  setPickedPdf(loaded[0]);
                  setError(null);
                }
              }}
              title="Elige el PDF del que extraer páginas"
            />
          ) : (
            <div className="space-y-3 rounded-xl border border-slate-200 p-3">
              <div className="flex items-center gap-3">
                <div className="h-16 w-12 shrink-0 overflow-hidden rounded border border-slate-200">
                  <PageThumbnail
                    pdf={pickedPdf}
                    pageIndex={0}
                    width={pickedPdf.pageSizes[0]?.width}
                    height={pickedPdf.pageSizes[0]?.height}
                    targetWidth={80}
                    className="h-full w-full"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">{pickedPdf.name}</p>
                  <p className="text-xs text-slate-500">{pickedPdf.pageCount} páginas disponibles</p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void pickedPdf.pdfjsDoc.destroy().catch(() => undefined);
                    clearThumbnailCacheFor(pickedPdf.id);
                    setPickedPdf(null);
                  }}
                >
                  Cambiar
                </Button>
              </div>
              <div>
                <label htmlFor="insert-range" className="mb-1 block text-xs font-semibold text-slate-700">
                  Páginas a insertar
                </label>
                <input
                  id="insert-range"
                  type="text"
                  value={range}
                  onChange={(e) => setRange(e.target.value)}
                  placeholder={`Todas (1-${pickedPdf.pageCount}) o ej. 1-3, 5`}
                  className="h-9.5 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          )
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="blank-size" className="mb-1 block text-xs font-semibold text-slate-700">
                Tamaño de página
              </label>
              <select
                id="blank-size"
                value={sizeMode}
                onChange={(e) => setSizeMode(e.target.value as typeof sizeMode)}
                className="h-9.5 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="a4p">A4 vertical (210 × 297 mm)</option>
                <option value="a4l">A4 horizontal (297 × 210 mm)</option>
                {referenceItem && (
                  <option value="same">
                    Igual que la página de referencia ({Math.round(((referenceItem.rotation % 180 !== 0 ? referenceItem.height : referenceItem.width) * 25.4) / 72)} ×{' '}
                    {Math.round(((referenceItem.rotation % 180 !== 0 ? referenceItem.width : referenceItem.height) * 25.4) / 72)} mm)
                  </option>
                )}
                <option value="custom">Medidas personalizadas (mm)</option>
              </select>
            </div>
            <div>
              <label htmlFor="blank-count" className="mb-1 block text-xs font-semibold text-slate-700">
                Número de páginas
              </label>
              <input
                id="blank-count"
                type="number"
                min={1}
                max={100}
                value={count}
                onChange={(e) => setCount(e.target.value)}
                className="h-9.5 w-full rounded-lg border border-slate-300 px-3 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            {sizeMode === 'custom' && (
              <div className="grid grid-cols-2 gap-3 sm:col-span-2">
                <div>
                  <label htmlFor="custom-w" className="mb-1 block text-xs font-semibold text-slate-700">
                    Ancho (mm)
                  </label>
                  <input
                    id="custom-w"
                    type="text"
                    inputMode="decimal"
                    value={customW}
                    onChange={(e) => setCustomW(e.target.value)}
                    className="h-9.5 w-full rounded-lg border border-slate-300 px-3 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="custom-h" className="mb-1 block text-xs font-semibold text-slate-700">
                    Alto (mm)
                  </label>
                  <input
                    id="custom-h"
                    type="text"
                    inputMode="decimal"
                    value={customH}
                    onChange={(e) => setCustomH(e.target.value)}
                    className="h-9.5 w-full rounded-lg border border-slate-300 px-3 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          <label htmlFor="insert-pos" className="mb-1 block text-xs font-semibold text-slate-700">
            Posición de inserción
          </label>
          <select
            id="insert-pos"
            value={pos}
            onChange={(e) => setPos(e.target.value as InsertPosition)}
            className="h-9.5 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none"
          >
            {slotIndex !== null && (
              <option value="slot">
                {slotIndex === 0
                  ? 'Antes de la página 1'
                  : slotIndex >= items.length
                    ? 'Al final del documento'
                    : `Después de la página ${slotIndex} (antes de la ${slotIndex + 1})`}
              </option>
            )}
            {hasSelection && <option value="afterSelection">Después de la selección</option>}
            {hasSelection && <option value="beforeSelection">Antes de la selección</option>}
            <option value="end">Al final del documento</option>
            <option value="start">Al principio del documento</option>
          </select>
        </div>

        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
