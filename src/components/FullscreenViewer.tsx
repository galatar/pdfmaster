import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import type { PDFPageProxy } from '../lib/pdfjs';
import type { LoadedPdf, Rotation } from '../types';
import { clamp } from '../lib/utils';
import { cx } from './ui';

export interface FitArea {
  width: number;
  height: number;
}

export interface FullscreenViewerProps {
  pageCount: number;
  pageIndex: number;
  onPageChange: (pageIndex: number) => void;
  onClose: () => void;
  title?: ReactNode;
  /** Botones extra en la barra superior (por ejemplo, «Vista limpia»). */
  actions?: ReactNode;
  /** Pinta la página dentro del área disponible (en px CSS). */
  renderPage: (pageIndex: number, area: FitArea) => ReactNode;
}

const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Escape']);

/**
 * Vista previa a pantalla completa: una página cada vez, ajustada a la pantalla, con flechas y
 * teclado (← → RePág AvPág Inicio Fin, Esc para salir). Pide el modo de pantalla completa del
 * navegador; si no lo concede, se queda como capa sobre toda la ventana.
 */
export function FullscreenViewer({
  pageCount,
  pageIndex,
  onPageChange,
  onClose,
  title,
  actions,
  renderPage,
}: FullscreenViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<FitArea>({ width: 0, height: 0 });
  const [pageInput, setPageInput] = useState(String(pageIndex + 1));

  // Las funciones cambian en cada render del padre: se leen por referencia para no
  // volver a registrar los listeners (ni salir de pantalla completa) en cada cambio.
  const latest = useRef({ pageIndex, pageCount, onPageChange, onClose });
  latest.current = { pageIndex, pageCount, onPageChange, onClose };

  useEffect(() => setPageInput(String(pageIndex + 1)), [pageIndex]);

  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const measure = () => setArea({ width: el.clientWidth, height: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  // Teclado en fase de captura: las flechas pasan página aquí y no llegan a la herramienta de
  // debajo (que las usaría para mover la caja seleccionada).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!NAV_KEYS.has(e.key)) return;
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Escape' && t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const { pageIndex: p, pageCount: n, onPageChange: go, onClose: close } = latest.current;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(clamp(p - 1, 0, n - 1));
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') go(clamp(p + 1, 0, n - 1));
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(n - 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Pantalla completa del navegador. Si el usuario sale de ella (Esc la consume el navegador),
  // se cierra también el visor.
  useEffect(() => {
    const el = rootRef.current;
    let entered = false;
    const onChange = () => {
      if (document.fullscreenElement === el) entered = true;
      else if (entered) {
        entered = false;
        latest.current.onClose();
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    if (el?.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen().catch(() => undefined);
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.body.style.overflow = prevOverflow;
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const go = (p: number) => onPageChange(clamp(p, 0, pageCount - 1));
  const navButton =
    'absolute top-1/2 z-10 flex h-14 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-xl bg-white/10 text-white transition-colors hover:bg-white/25 disabled:cursor-default disabled:opacity-25 disabled:hover:bg-white/10';

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Vista previa a pantalla completa"
      className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-white"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
        <div className="min-w-0 truncate text-sm font-medium text-slate-200">{title}</div>
        <div className="flex items-center gap-2">
          {actions}
          <form
            className="flex items-center gap-1.5 text-sm text-slate-300"
            onSubmit={(e) => {
              e.preventDefault();
              const n = parseInt(pageInput, 10);
              if (Number.isFinite(n)) go(n - 1);
              else setPageInput(String(pageIndex + 1));
              (document.activeElement as HTMLElement | null)?.blur();
            }}
          >
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              aria-label="Número de página"
              className="h-8 w-12 rounded-md border border-white/20 bg-white/10 text-center font-semibold text-white tabular-nums focus:border-indigo-400 focus:outline-none"
            />
            <span className="tabular-nums">/ {pageCount}</span>
          </form>
          <button
            type="button"
            onClick={onClose}
            aria-label="Salir de pantalla completa"
            title="Salir (Esc)"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 px-16 py-4">
        <button
          type="button"
          className={cx(navButton, 'left-3')}
          disabled={pageIndex === 0}
          onClick={() => go(pageIndex - 1)}
          aria-label="Página anterior"
        >
          <ChevronLeft className="h-7 w-7" />
        </button>
        <div ref={areaRef} className="flex h-full w-full items-center justify-center overflow-auto">
          {area.width > 0 && area.height > 0 && renderPage(pageIndex, area)}
        </div>
        <button
          type="button"
          className={cx(navButton, 'right-3')}
          disabled={pageIndex >= pageCount - 1}
          onClick={() => go(pageIndex + 1)}
          aria-label="Página siguiente"
        >
          <ChevronRight className="h-7 w-7" />
        </button>
      </div>

      <p className="shrink-0 pb-2 text-center text-[11px] text-slate-500">
        ← → para pasar páginas · Inicio / Fin · Esc para salir
      </p>
    </div>
  );
}

/** Tamaño que ocupa una página de `w × h` puntos dentro de `area` sin deformarse. */
export function fitPage(w: number, h: number, area: FitArea): { width: number; height: number } {
  const scale = Math.max(0.05, Math.min(area.width / w, area.height / h));
  return { width: w * scale, height: h * scale };
}

/**
 * Página de un PDF pintada en canvas al tamaño que cabe en `area`, con giro adicional opcional.
 * No guarda caché: a este tamaño las imágenes pesan demasiado para la de las miniaturas.
 */
export function PdfPageView({
  pdf,
  pageIndex,
  rotation = 0,
  area,
}: {
  pdf: LoadedPdf;
  pageIndex: number;
  rotation?: Rotation;
  area: FitArea;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    setError(false);
    void (async () => {
      try {
        const page: PDFPageProxy = await pdf.pdfjsDoc.getPage(pageIndex + 1);
        if (cancelled) return;
        const rot = (((page.rotate + rotation) % 360) + 360) % 360;
        const base = page.getViewport({ scale: 1, rotation: rot });
        const fit = fitPage(base.width, base.height, area);
        setSize(fit);
        const dpr = Math.min(2.5, window.devicePixelRatio || 1);
        let renderScale = (fit.width / base.width) * dpr;
        const maxDim = 4096;
        if (Math.max(base.width, base.height) * renderScale > maxDim) {
          renderScale = maxDim / Math.max(base.width, base.height);
        }
        const viewport = page.getViewport({ scale: renderScale, rotation: rot });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        task = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          background: '#ffffff',
        } as Parameters<PDFPageProxy['render']>[0]) as unknown as {
          cancel: () => void;
          promise: Promise<void>;
        };
        await task.promise;
      } catch (err: unknown) {
        const name = (err as { name?: string } | null)?.name;
        if (!cancelled && name !== 'RenderingCancelledException') setError(true);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, pageIndex, rotation, area]);

  if (error) {
    return <p className="text-sm text-slate-400">No se pudo mostrar esta página.</p>;
  }
  return (
    <div className="relative shrink-0 bg-white shadow-2xl" style={size ?? { width: 1, height: 1 }}>
      <canvas ref={canvasRef} className="block h-full w-full" />
      {!size && <Loader2 className="absolute top-1/2 left-1/2 h-6 w-6 -translate-1/2 animate-spin text-slate-400" />}
    </div>
  );
}

/** Página en blanco del tamaño que cabe en `area`. */
export function BlankPageView({ width, height, area }: { width: number; height: number; area: FitArea }) {
  return (
    <div className="flex shrink-0 items-center justify-center bg-white shadow-2xl" style={fitPage(width, height, area)}>
      <span className="text-xs font-medium tracking-wide text-slate-400 uppercase">En blanco</span>
    </div>
  );
}
