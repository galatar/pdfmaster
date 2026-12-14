/** Diálogo de Organizar páginas para insertar páginas de otro PDF o páginas en blanco. */
import { useEffect, useRef, useState } from 'react';
import { FilePlus2, Plus } from 'lucide-react';
import { Dropzone } from './Dropzone';
import { PageThumbnail, clearThumbnailCacheFor } from './PageThumbnail';
import { Alert, Button, Modal, cx } from './ui';
import { usePdfLoader } from '../context/PdfLoaderContext';
import { A4_LANDSCAPE, A4_PORTRAIT, parsePageRange } from '../lib/utils';
import type { LoadedPdf, PageItem } from '../types';

export type InsertPosition = 'end' | 'start' | 'beforeSelection' | 'afterSelection' | 'slot';

export function InsertPagesModal({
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
