import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Expand,
  Maximize2,
  MousePointer2,
  RotateCcw,
  RotateCw,
  SquareDashed,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button, Card, cx } from '../ui';
import type { RedactionColor } from '../../types';
import { hatchBackground } from '../../lib/hatch';

export interface ViewerToolbarProps {
  currentPage: number;
  pageCount: number;
  /** Texto del campo de página (puede estar a medio escribir). */
  pageInput: string;
  setPageInput: (value: string) => void;
  goToPage: (pageIndex: number) => void;
  effectiveZoom: number;
  onZoom: (factor: number) => void;
  fitMode: boolean;
  onFit: () => void;
  mode: 'draw' | 'edit';
  setMode: (mode: 'draw' | 'edit') => void;
  drawColor: RedactionColor;
  setDrawColor: (color: RedactionColor) => void;
  cleanPreview: boolean;
  onToggleCleanPreview: () => void;
  onFullscreen: () => void;
  /** Giro de la página actual (0, 90, 180 o 270). */
  pageRotation: number;
  onRotate: (delta: 90 | -90) => void;
}

/** Barra sobre el visor: página, zoom, modo (censurar o editar), color y vista limpia. */
export function ViewerToolbar({
  currentPage,
  pageCount,
  pageInput,
  setPageInput,
  goToPage,
  effectiveZoom,
  onZoom,
  fitMode,
  onFit,
  mode,
  setMode,
  drawColor,
  setDrawColor,
  cleanPreview,
  onToggleCleanPreview,
  onFullscreen,
  pageRotation,
  onRotate,
}: ViewerToolbarProps) {
  const modeButton = (value: 'draw' | 'edit') =>
    cx(
      'flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
      mode === value ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600',
    );
  const colorButton = (value: RedactionColor) =>
    cx(
      'flex h-7 w-6 cursor-pointer items-center justify-center rounded-md',
      drawColor === value && 'bg-indigo-100 ring-1 ring-indigo-500',
    );

  return (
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
          <span>/ {pageCount}</span>
        </form>
        <Button size="icon" variant="ghost" disabled={currentPage >= pageCount - 1} onClick={() => goToPage(currentPage + 1)} aria-label="Página siguiente">
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>

      {/* Zoom */}
      <div className="flex items-center gap-0.5">
        <Button size="icon" variant="ghost" onClick={() => onZoom(1 / 1.2)} aria-label="Alejar">
          <ZoomOut className="h-4 w-4" />
        </Button>
        <span className="w-11 text-center text-xs font-medium text-slate-600 tabular-nums">
          {Math.round(effectiveZoom * 100)}%
        </span>
        <Button size="icon" variant="ghost" onClick={() => onZoom(1.2)} aria-label="Acercar">
          <ZoomIn className="h-4 w-4" />
        </Button>
        <Button size="sm" variant={fitMode ? 'secondary' : 'ghost'} onClick={onFit} title="Ajustar al ancho disponible" aria-label="Ajustar al ancho">
          <Maximize2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline lg:hidden 2xl:inline">Ajustar</span>
        </Button>
        <span className="mx-0.5 h-5 w-px bg-slate-200" aria-hidden="true" />
        <Button size="icon" variant="ghost" onClick={() => onRotate(-90)} aria-label="Girar la página a la izquierda" title="Girar esta página a la izquierda">
          <RotateCcw className="h-4 w-4" />
        </Button>
        <Button size="icon" variant="ghost" onClick={() => onRotate(90)} aria-label="Girar la página a la derecha" title="Girar esta página a la derecha">
          <RotateCw className="h-4 w-4" />
        </Button>
        {pageRotation !== 0 && (
          <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 tabular-nums" title="Esta página saldrá girada en el PDF exportado">
            {pageRotation}°
          </span>
        )}
        <span className="mx-0.5 h-5 w-px bg-slate-200" aria-hidden="true" />
        <Button size="icon" variant="ghost" onClick={onFullscreen} aria-label="Pantalla completa" title="Pantalla completa">
          <Expand className="h-4 w-4" />
        </Button>
      </div>

      {/* Modo y color */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex rounded-lg bg-slate-100 p-0.5">
          <button type="button" onClick={() => setMode('draw')} className={modeButton('draw')}>
            <SquareDashed className="h-3.5 w-3.5 lg:hidden 2xl:block" />
            Censurar
          </button>
          <button type="button" onClick={() => setMode('edit')} className={modeButton('edit')}>
            <MousePointer2 className="h-3.5 w-3.5 lg:hidden 2xl:block" />
            Editar
          </button>
        </div>

        <div className="flex rounded-lg border border-slate-200 p-0.5" title="Color de las nuevas cajas">
          <button type="button" aria-label="Cajas negras" onClick={() => setDrawColor('black')} className={colorButton('black')}>
            <span className="h-3.5 w-3.5 rounded-xs bg-black" />
          </button>
          <button type="button" aria-label="Cajas blancas" onClick={() => setDrawColor('white')} className={colorButton('white')}>
            <span className="h-3.5 w-3.5 rounded-xs border border-slate-400 bg-white" />
          </button>
          <button type="button" aria-label="Cajas rayadas" title="Rayado: blanco con líneas finas en diagonal" onClick={() => setDrawColor('hatch')} className={colorButton('hatch')}>
            <HatchSwatch />
          </button>
        </div>

        <Button
          size="sm"
          variant={cleanPreview ? 'secondary' : 'ghost'}
          onClick={onToggleCleanPreview}
          title="Ocultar contornos y avisos para ver el resultado final"
        >
          {cleanPreview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          <span className="hidden lg:inline">{cleanPreview ? 'Guías' : 'Limpiar'}</span>
        </Button>
      </div>
    </Card>
  );
}

/** Muestra del rayado: blanco con líneas finas en diagonal. */
export function HatchSwatch({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx('h-3.5 w-3.5 shrink-0 rounded-xs border border-slate-400', className)}
      style={{ backgroundImage: hatchBackground(1.1) }}
    />
  );
}
