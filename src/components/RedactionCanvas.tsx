import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { PDFPageProxy } from '../lib/pdfjs';
import type {
  LoadedPdf,
  NormalizedRect,
  PiiMatch,
  RedactionBox,
  RedactionColor,
  Rotation,
} from '../types';
import { clamp, uid } from '../lib/utils';
import { hatchBackground } from '../lib/hatch';
import { cx } from './ui';

export interface RedactionCanvasProps {
  pdf: LoadedPdf;
  pageIndex: number;
  /** Escala absoluta (1 = 100%, tamaño real en puntos CSS). */
  zoom: number;
  /** Si se indica, tiene prioridad sobre zoom (ancho disponible en px CSS). */
  fitWidth: number | null;
  boxes: RedactionBox[];
  matches: PiiMatch[];
  flashMatchId: string | null;
  selectedBoxId: string | null;
  onSelectBox: (id: string | null) => void;
  onAddBox: (box: RedactionBox) => void;
  onUpdateBox: (id: string, rect: NormalizedRect) => void;
  onDeleteBox: (id: string) => void;
  mode: 'draw' | 'edit';
  drawColor: RedactionColor;
  cleanPreview: boolean;
  showLabels: boolean;
  onViewportSize?: (w: number, h: number) => void;
  /**
   * La herramienta sigue montada aunque su pestaña esté oculta. Sin esta señal, `Supr` o las
   * flechas pulsadas en otra herramienta borrarían o moverían la caja seleccionada aquí.
   */
  isActive?: boolean;
  /**
   * Giro de la vista (en sentido horario). Las cajas se siguen guardando en el sistema de la
   * página sin girar: el lienzo se gira con CSS y los punteros se traducen al revés.
   */
  rotation?: Rotation;
}

type DragState =
  | {
      kind: 'draw';
      pointerId: number;
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
    }
  | {
      kind: 'move' | 'resize';
      pointerId: number;
      boxId: string;
      startX: number;
      startY: number;
      orig: NormalizedRect;
    };

export function RedactionCanvas({
  pdf,
  pageIndex,
  zoom,
  fitWidth,
  boxes,
  matches,
  flashMatchId,
  selectedBoxId,
  onSelectBox,
  onAddBox,
  onUpdateBox,
  onDeleteBox,
  mode,
  drawColor,
  cleanPreview,
  showLabels,
  onViewportSize,
  isActive = true,
  rotation = 0,
}: RedactionCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(null);
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [liveRect, setLiveRect] = useState<NormalizedRect | null>(null);

  const swapped = rotation % 180 !== 0;
  const scale = useMemo(() => {
    if (!baseSize) return 1;
    // fitWidth es el ancho visible: con la vista girada 90°/270° corresponde al alto de la página
    const visibleBaseWidth = swapped ? baseSize.height : baseSize.width;
    return fitWidth ? Math.max(0.15, fitWidth / visibleBaseWidth) : zoom;
  }, [baseSize, fitWidth, zoom, swapped]);

  // Tamaño de la página sin girar (sistema de las cajas) y tamaño que ocupa en pantalla
  const dispW = baseSize ? baseSize.width * scale : 0;
  const dispH = baseSize ? baseSize.height * scale : 0;
  const viewW = swapped ? dispH : dispW;
  const viewH = swapped ? dispW : dispH;

  // Obtener dimensiones base de la página (con su rotación ya aplicada)
  useEffect(() => {
    let cancelled = false;
    setBaseSize(null);
    setRenderError(null);
    void pdf.pdfjsDoc
      .getPage(pageIndex + 1)
      .then((page: PDFPageProxy) => {
        if (cancelled) return;
        const vp = page.getViewport({ scale: 1 });
        setBaseSize({ width: vp.width, height: vp.height });
      })
      .catch((err: unknown) => {
        if (!cancelled) setRenderError(err instanceof Error ? err.message : 'Error al abrir la página');
      });
    return () => {
      cancelled = true;
    };
  }, [pdf, pageIndex]);

  useEffect(() => {
    onViewportSize?.(dispW, dispH);
  }, [dispW, dispH, onViewportSize]);

  // Renderizar la página en canvas con resolución adaptada al devicePixelRatio
  useEffect(() => {
    if (!baseSize || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    setRendering(true);
    void (async () => {
      try {
        const page = await pdf.pdfjsDoc.getPage(pageIndex + 1);
        if (cancelled || !canvasRef.current) return;

        const dpr = Math.min(2.5, window.devicePixelRatio || 1);
        let renderScale = scale * dpr;
        const maxDim = 4096;
        if (Math.max(baseSize.width, baseSize.height) * renderScale > maxDim) {
          renderScale = maxDim / Math.max(baseSize.width, baseSize.height);
        }

        const viewport = page.getViewport({ scale: renderScale });
        const canvas = canvasRef.current;
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          background: '#ffffff',
        } as Parameters<PDFPageProxy['render']>[0]) as unknown as {
          cancel: () => void;
          promise: Promise<void>;
        };

        await renderTask.promise;
        if (!cancelled) setRendering(false);
      } catch (err: unknown) {
        if (cancelled) return;
        const name = (err as { name?: string })?.name;
        if (name === 'RenderingCancelledException') return;
        setRenderError(err instanceof Error ? err.message : 'No se pudo renderizar la página.');
        setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdf, pageIndex, baseSize, scale]);

  const pageBoxes = useMemo(
    () => boxes.filter((b) => b.pageIndex === pageIndex),
    [boxes, pageIndex],
  );
  const pageMatches = useMemo(
    () => matches.filter((m) => m.pageIndex === pageIndex),
    [matches, pageIndex],
  );

  /** Punto de pantalla → coordenadas de la página sin girar (en px CSS). */
  const localPoint = (clientX: number, clientY: number) => {
    const el = overlayRef.current!;
    const rect = el.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const [ux, uy] = unrotate(
      clientX - (rect.left + rect.width / 2),
      clientY - (rect.top + rect.height / 2),
      rotation,
    );
    return {
      x: clamp(ux + w / 2, 0, w),
      y: clamp(uy + h / 2, 0, h),
      w,
      h,
    };
  };

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !overlayRef.current) return;
    if (mode !== 'draw') {
      onSelectBox(null);
      return;
    }
    e.preventDefault();
    const p = localPoint(e.clientX, e.clientY);
    overlayRef.current.setPointerCapture(e.pointerId);
    setDrag({
      kind: 'draw',
      pointerId: e.pointerId,
      startX: p.x,
      startY: p.y,
      currentX: p.x,
      currentY: p.y,
    });
  };

  const handleBoxPointerDown = (
    e: React.PointerEvent,
    box: RedactionBox,
    kind: 'move' | 'resize',
  ) => {
    if (mode !== 'edit' || e.button !== 0 || !overlayRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    onSelectBox(box.id);
    const p = localPoint(e.clientX, e.clientY);
    overlayRef.current.setPointerCapture(e.pointerId);
    setDrag({
      kind,
      pointerId: e.pointerId,
      boxId: box.id,
      startX: p.x,
      startY: p.y,
      orig: { nx: box.nx, ny: box.ny, nw: box.nw, nh: box.nh },
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag || drag.pointerId !== e.pointerId || !overlayRef.current) return;
    const p = localPoint(e.clientX, e.clientY);

    if (drag.kind === 'draw') {
      setDrag({ ...drag, currentX: p.x, currentY: p.y });
      return;
    }

    const dx = (p.x - drag.startX) / p.w;
    const dy = (p.y - drag.startY) / p.h;
    const minSize = 4 / Math.max(1, p.w);

    if (drag.kind === 'move') {
      const nx = clamp(drag.orig.nx + dx, 0, 1 - drag.orig.nw);
      const ny = clamp(drag.orig.ny + dy, 0, 1 - drag.orig.nh);
      setLiveRect({ ...drag.orig, nx, ny });
    } else {
      const nw = clamp(drag.orig.nw + dx, minSize, 1 - drag.orig.nx);
      const nh = clamp(drag.orig.nh + dy, minSize, 1 - drag.orig.ny);
      setLiveRect({ ...drag.orig, nw, nh });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag || drag.pointerId !== e.pointerId || !overlayRef.current) return;
    const p = localPoint(e.clientX, e.clientY);
    if (overlayRef.current.hasPointerCapture(e.pointerId)) {
      overlayRef.current.releasePointerCapture(e.pointerId);
    }

    if (drag.kind === 'draw') {
      const x = Math.min(drag.startX, p.x);
      const y = Math.min(drag.startY, p.y);
      const w = Math.abs(p.x - drag.startX);
      const h = Math.abs(p.y - drag.startY);
      if (w >= 4 && h >= 4 && p.w > 0 && p.h > 0) {
        onAddBox({
          id: uid('box'),
          pageIndex,
          nx: x / p.w,
          ny: y / p.h,
          nw: w / p.w,
          nh: h / p.h,
          color: drawColor,
          label: 'Manual',
        });
      }
    } else if (liveRect) {
      onUpdateBox(drag.boxId, liveRect);
    }

    setDrag(null);
    setLiveRect(null);
  };

  // Atajos para la caja seleccionada en modo edición
  useEffect(() => {
    if (!isActive || mode !== 'edit' || !selectedBoxId) return;
    const box = pageBoxes.find((b) => b.id === selectedBoxId);
    if (!box) return;

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onDeleteBox(box.id);
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        // La flecha va en la dirección que se ve en pantalla, aunque la vista esté girada
        const px = e.shiftKey ? 10 : 1;
        const sx = e.key === 'ArrowLeft' ? -px : e.key === 'ArrowRight' ? px : 0;
        const sy = e.key === 'ArrowUp' ? -px : e.key === 'ArrowDown' ? px : 0;
        const [ux, uy] = unrotate(sx, sy, rotation);
        const dx = ux / Math.max(1, dispW);
        const dy = uy / Math.max(1, dispH);
        onUpdateBox(box.id, {
          nx: clamp(box.nx + dx, 0, 1 - box.nw),
          ny: clamp(box.ny + dy, 0, 1 - box.nh),
          nw: box.nw,
          nh: box.nh,
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, mode, selectedBoxId, pageBoxes, dispW, dispH, rotation, onDeleteBox, onUpdateBox]);

  const draftRect =
    drag?.kind === 'draw' && dispW > 0 && dispH > 0
      ? {
          left: Math.min(drag.startX, drag.currentX),
          top: Math.min(drag.startY, drag.currentY),
          width: Math.abs(drag.currentX - drag.startX),
          height: Math.abs(drag.currentY - drag.startY),
        }
      : null;

  return (
    <div
      className="relative inline-block bg-white shadow-xl ring-1 ring-slate-900/10"
      style={{
        width: viewW > 0 ? `${viewW}px` : '595px',
        height: viewH > 0 ? `${viewH}px` : '842px',
      }}
    >
      {/* Página sin girar, centrada y girada con CSS */}
      <div
        className="absolute top-1/2 left-1/2"
        style={{
          width: dispW > 0 ? `${dispW}px` : '595px',
          height: dispH > 0 ? `${dispH}px` : '842px',
          transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
        }}
      >
        <canvas ref={canvasRef} className="block h-full w-full" />

        {dispW > 0 && (
          <div
            ref={overlayRef}
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              setDrag(null);
              setLiveRect(null);
            }}
            className={cx(
              'absolute inset-0 touch-none select-none',
              mode === 'draw' ? 'cursor-crosshair' : 'cursor-default',
            )}
          >
            {/* Coincidencias pendientes de censurar */}
            {!cleanPreview &&
              pageMatches.map((m) =>
                m.boxes.map((r, i) => (
                  <div
                    key={`${m.id}_${i}`}
                    title={`${m.text} (pendiente de censurar)`}
                    className={cx(
                      'pointer-events-none absolute rounded-[2px] border border-amber-500 bg-amber-400/35',
                      flashMatchId === m.id && 'flash-highlight bg-amber-400/60',
                    )}
                    style={{
                      left: `${r.nx * 100}%`,
                      top: `${r.ny * 100}%`,
                      width: `${r.nw * 100}%`,
                      height: `${r.nh * 100}%`,
                    }}
                  />
                )),
              )}

            {/* Cajas de censura */}
            {pageBoxes.map((box) => {
              const r = liveRect && drag && drag.kind !== 'draw' && drag.boxId === box.id ? liveRect : box;
              const isSelected = selectedBoxId === box.id && mode === 'edit';
              return (
                <div
                  key={box.id}
                  onPointerDown={(e) => handleBoxPointerDown(e, box, 'move')}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onSelectBox(box.id);
                  }}
                  style={{
                    left: `${r.nx * 100}%`,
                    top: `${r.ny * 100}%`,
                    width: `${r.nw * 100}%`,
                    height: `${r.nh * 100}%`,
                    backgroundColor: box.color === 'black' ? '#000000' : '#ffffff',
                    backgroundImage: box.color === 'hatch' ? hatchBackground(scale) : undefined,
                    pointerEvents: mode === 'edit' ? 'auto' : 'none',
                    cursor:
                      mode === 'edit'
                        ? drag && drag.kind !== 'draw' && drag.boxId === box.id
                          ? 'grabbing'
                          : 'move'
                        : undefined,
                  }}
                  className={cx(
                    'group absolute',
                    box.color === 'white' && 'border border-slate-300',
                    !cleanPreview && !isSelected && box.color !== 'white' && 'ring-1 ring-indigo-400/40',
                    !cleanPreview && isSelected && 'z-20 outline-2 outline-indigo-500',
                  )}
                >
                  {!cleanPreview && (box.label || box.matchedText) && (
                    <span
                      className={cx(
                        'pointer-events-none absolute -top-6 left-0 z-30 max-w-56 truncate rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-white shadow-md',
                        isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                      )}
                    >
                      {box.label ? `${box.label}: ` : ''}
                      {box.matchedText ?? ''}
                    </span>
                  )}

                  {!cleanPreview && showLabels && box.color === 'black' && r.nh * dispH >= 14 && (
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden px-1 text-[9px] font-semibold tracking-wider text-zinc-300">
                      CENSURADO
                    </span>
                  )}

                  {!cleanPreview && isSelected && (
                    <div
                      onPointerDown={(e) => handleBoxPointerDown(e, box, 'resize')}
                      className="absolute -right-1.5 -bottom-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border-2 border-white bg-indigo-600 shadow"
                      aria-label="Redimensionar caja"
                    />
                  )}
                </div>
              );
            })}

            {/* Goma de dibujo en curso */}
            {draftRect && (
              <div
                className={cx(
                  'pointer-events-none absolute z-30',
                  drawColor === 'black'
                    ? 'border-2 border-indigo-500 bg-black/80'
                    : 'border-2 border-indigo-500 bg-white/95',
                )}
                style={{
                  left: draftRect.left,
                  top: draftRect.top,
                  width: draftRect.width,
                  height: draftRect.height,
                }}
              />
            )}
          </div>
        )}
      </div>

      {renderError && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/95 p-6 text-center text-sm text-rose-600">
          {renderError}
        </div>
      )}

      {(rendering || !baseSize) && !renderError && (
        <div className="absolute top-3 right-3 flex items-center gap-1.5 rounded-full bg-slate-900/80 px-2.5 py-1 text-xs text-white backdrop-blur-xs">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Renderizando…
        </div>
      )}
    </div>
  );
}

/**
 * Deshace un giro horario de CSS (`rotate(θ)`) sobre un vector de pantalla, con el eje y hacia
 * abajo: devuelve el vector en el sistema de la página sin girar.
 */
export function unrotate(x: number, y: number, rotation: Rotation): [number, number] {
  switch (rotation) {
    case 90:
      return [y, -x];
    case 180:
      return [-x, -y];
    case 270:
      return [-y, x];
    default:
      return [x, y];
  }
}
