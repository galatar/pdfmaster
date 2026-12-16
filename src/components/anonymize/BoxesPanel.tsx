import { SquareDashed, Trash2, Undo2, X } from 'lucide-react';
import { Button, Card, SectionTitle, cx } from '../ui';
import type { RedactionBox } from '../../types';
import { HatchSwatch } from './ViewerToolbar';

export interface BoxesPanelProps {
  totalBoxes: number;
  pagesWithBoxes: number;
  pageCount: number;
  /** Tamaño de cada página en puntos, para mostrar las cajas en milímetros. */
  pageSizes: Array<{ width: number; height: number }>;
  currentPage: number;
  currentPageBoxes: RedactionBox[];
  selectedBox: RedactionBox | null;
  canUndo: boolean;
  onUndo: () => void;
  onClearPage: () => void;
  confirmClearAll: boolean;
  setConfirmClearAll: (value: boolean) => void;
  onClearAll: () => void;
  onToggleSelectedColor: () => void;
  onDeleteBox: (id: string) => void;
  /** Selecciona la caja y pasa el visor a modo edición. */
  onPickBox: (id: string) => void;
}

const ptToMm = (pt: number) => ((pt * 25.4) / 72).toFixed(1);

/** Paso 3 de Anonimizar: las cajas de censura de la página actual y sus acciones. */
export function BoxesPanel({
  totalBoxes,
  pagesWithBoxes,
  pageCount,
  pageSizes,
  currentPage,
  currentPageBoxes,
  selectedBox,
  canUndo,
  onUndo,
  onClearPage,
  confirmClearAll,
  setConfirmClearAll,
  onClearAll,
  onToggleSelectedColor,
  onDeleteBox,
  onPickBox,
}: BoxesPanelProps) {
  return (
    <Card className="space-y-3 p-4">
      <SectionTitle
        icon={<SquareDashed className="h-4 w-4" />}
        title={`3. Cajas de censura (${totalBoxes})`}
        subtitle={`En ${pagesWithBoxes} de ${pageCount} páginas`}
      />

      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" onClick={onUndo} disabled={!canUndo}>
          <Undo2 className="h-3.5 w-3.5" />
          Deshacer
        </Button>
        <Button size="sm" variant="outline" disabled={currentPageBoxes.length === 0} onClick={onClearPage}>
          Limpiar pág. {currentPage + 1}
        </Button>
        {totalBoxes > 0 &&
          (!confirmClearAll ? (
            <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirmClearAll(true)}>
              Borrar todas
            </Button>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Button size="sm" variant="danger" onClick={onClearAll}>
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
          <span className="truncate font-medium">Caja seleccionada en pág. {selectedBox.pageIndex + 1}</span>
          <div className="flex shrink-0 gap-1">
            <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={onToggleSelectedColor}>
              {selectedBox.color === 'black' ? '■ Negra' : selectedBox.color === 'white' ? '□ Blanca' : '▨ Rayada'}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 text-rose-600"
              onClick={() => onDeleteBox(selectedBox.id)}
              aria-label="Eliminar caja seleccionada"
            >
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
                selectedBox?.id === b.id ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200',
              )}
            >
              {b.color === 'hatch' ? (
                <HatchSwatch />
              ) : (
                <span
                  className={cx(
                    'h-3.5 w-3.5 shrink-0 rounded-xs',
                    b.color === 'black' ? 'bg-black' : 'border border-slate-400 bg-white',
                  )}
                />
              )}
              <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" onClick={() => onPickBox(b.id)}>
                <p className="truncate font-medium text-slate-800">
                  {i + 1}. {b.label ?? 'Manual'}
                  {b.matchedText ? ` · ${b.matchedText}` : ''}
                </p>
                <p className="text-[10px] text-slate-500">
                  {ptToMm(b.nw * (pageSizes[b.pageIndex]?.width ?? 595))} ×{' '}
                  {ptToMm(b.nh * (pageSizes[b.pageIndex]?.height ?? 842))} mm
                </p>
              </button>
              <button
                type="button"
                aria-label="Eliminar caja"
                onClick={() => onDeleteBox(b.id)}
                className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
