import { memo, useEffect, useRef, useState } from 'react';
import { FileWarning } from 'lucide-react';
import type { LoadedPdf, Rotation } from '../types';
import { cx } from './ui';

const thumbCache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();
const MAX_CACHE = 400;
const MAX_CONCURRENT = 3;
let activeJobs = 0;
const jobQueue: Array<() => Promise<void>> = [];

function pumpQueue() {
  while (activeJobs < MAX_CONCURRENT && jobQueue.length > 0) {
    const job = jobQueue.shift()!;
    activeJobs += 1;
    void job().finally(() => {
      activeJobs -= 1;
      pumpQueue();
    });
  }
}

function schedule<T>(task: () => Promise<T>, isCancelled: () => boolean): Promise<T | null> {
  return new Promise((resolve) => {
    jobQueue.push(async () => {
      if (isCancelled()) {
        resolve(null);
        return;
      }
      try {
        resolve(await task());
      } catch {
        resolve(null);
      }
    });
    pumpQueue();
  });
}

function cacheSet(key: string, value: string) {
  if (thumbCache.has(key)) thumbCache.delete(key);
  thumbCache.set(key, value);
  if (thumbCache.size > MAX_CACHE) {
    const oldest = thumbCache.keys().next().value;
    if (oldest) thumbCache.delete(oldest);
  }
}

function renderThumb(pdf: LoadedPdf, pageIndex: number, targetWidth: number): Promise<string> {
  const widthBucket = Math.round(targetWidth / 40) * 40;
  const key = `${pdf.id}:${pageIndex}:${widthBucket}`;
  const cached = thumbCache.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const page = await pdf.pdfjsDoc.getPage(pageIndex + 1);
    const baseVp = page.getViewport({ scale: 1 });
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const scale = (widthBucket * dpr) / baseVp.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Sin contexto 2D');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
      background: '#ffffff',
    } as Parameters<typeof page.render>[0]).promise;
    const url = canvas.toDataURL('image/jpeg', 0.82);
    canvas.width = 1;
    canvas.height = 1;
    cacheSet(key, url);
    return url;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, promise);
  return promise;
}

export interface PageThumbnailProps {
  pdf?: LoadedPdf;
  pageIndex?: number;
  width?: number;
  height?: number;
  rotation?: Rotation;
  targetWidth?: number;
  isBlank?: boolean;
  className?: string;
}

export const PageThumbnail = memo(function PageThumbnail({
  pdf,
  pageIndex = 0,
  width = 595,
  height = 842,
  rotation = 0,
  targetWidth = 180,
  isBlank = false,
  className,
}: PageThumbnailProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const swapped = rotation % 180 !== 0;
  const visualW = swapped ? height : width;
  const visualH = swapped ? width : height;

  useEffect(() => {
    if (isBlank || !pdf) return;
    const widthBucket = Math.round(targetWidth / 40) * 40;
    const key = `${pdf.id}:${pageIndex}:${widthBucket}`;
    const cached = thumbCache.get(key);
    if (cached) {
      setSrc(cached);
      return;
    }

    let cancelled = false;
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void schedule(
          () => renderThumb(pdf, pageIndex, targetWidth),
          () => cancelled,
        ).then((url) => {
          if (cancelled) return;
          if (url) setSrc(url);
          else setFailed(true);
        });
      },
      { rootMargin: '400px' },
    );
    observer.observe(el);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [pdf, pageIndex, targetWidth, isBlank]);

  return (
    <div
      ref={containerRef}
      className={cx('relative flex items-center justify-center overflow-hidden', className)}
      style={{ aspectRatio: `${visualW} / ${visualH}` }}
    >
      {isBlank ? (
        <div
          className="relative flex h-full w-full items-center justify-center border border-slate-200 bg-white"
          style={{ transform: `rotate(${rotation}deg)` }}
        >
          <div className="absolute inset-3 rounded-sm border border-dashed border-slate-200" />
          <span className="text-[10px] font-medium tracking-wide text-slate-400 uppercase">En blanco</span>
        </div>
      ) : src ? (
        <div
          className="flex shrink-0 items-center justify-center bg-white shadow-xs transition-transform duration-200"
          style={{
            // Al rotar 90°/270°, la caja sin rotar mide H_c × W_c para encajar tras girar
            width: swapped ? `${(width / height) * 100}%` : '100%',
            aspectRatio: `${width} / ${height}`,
            transform: `rotate(${rotation}deg)`,
          }}
        >
          <img
            src={src}
            alt={`Miniatura de página ${pageIndex + 1}`}
            draggable={false}
            className="block h-full w-full object-contain"
          />
        </div>
      ) : failed ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-slate-100 text-slate-400">
          <FileWarning className="h-5 w-5" />
          <span className="text-[10px]">Sin vista previa</span>
        </div>
      ) : (
        <div className="h-full w-full animate-pulse bg-slate-200/80">
          <div className="mx-auto mt-4 h-2 w-3/4 rounded bg-slate-300/60" />
          <div className="mx-auto mt-2 h-2 w-5/6 rounded bg-slate-300/50" />
          <div className="mx-auto mt-2 h-2 w-2/3 rounded bg-slate-300/40" />
        </div>
      )}
    </div>
  );
});

export function clearThumbnailCacheFor(sourceId: string) {
  for (const key of thumbCache.keys()) {
    if (key.startsWith(`${sourceId}:`)) thumbCache.delete(key);
  }
}
