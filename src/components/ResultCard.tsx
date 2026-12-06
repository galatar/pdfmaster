import type { ReactNode } from 'react';
import { CheckCircle2, Download, Files, LayoutGrid, RotateCcw, ShieldCheck } from 'lucide-react';
import type { ToolId } from '../types';
import { downloadPdf, formatBytes } from '../lib/utils';
import { Button, cx } from './ui';

export interface ResultCardProps {
  fileName: string;
  bytes: Uint8Array;
  pageCount: number;
  originalSize?: number;
  title?: string;
  children?: ReactNode;
  onSendTo?: (tool: ToolId) => void;
  onReset?: () => void;
  resetLabel?: string;
  tone?: 'indigo' | 'emerald';
}

export function ResultCard({
  fileName,
  bytes,
  pageCount,
  originalSize,
  title = '¡Tu PDF está listo!',
  children,
  onSendTo,
  onReset,
  resetLabel = 'Empezar de nuevo',
  tone = 'indigo',
}: ResultCardProps) {
  const diff = originalSize !== undefined ? bytes.byteLength - originalSize : null;

  return (
    <div
      className={cx(
        'rounded-2xl border p-4 sm:p-5',
        tone === 'emerald' ? 'border-emerald-200 bg-emerald-50/70' : 'border-indigo-200 bg-indigo-50/60',
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div
            className={cx(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
              tone === 'emerald' ? 'bg-emerald-100 text-emerald-700' : 'bg-indigo-100 text-indigo-700',
            )}
          >
            <CheckCircle2 className="h-5.5 w-5.5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">{title}</h3>
            <p className="mt-0.5 truncate text-sm font-medium text-slate-700" title={fileName}>
              {fileName}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              {pageCount} {pageCount === 1 ? 'página' : 'páginas'} · {formatBytes(bytes.byteLength)}
              {diff !== null && (
                <span className="ml-1 text-slate-500">
                  ({diff <= 0 ? '−' : '+'}
                  {formatBytes(Math.abs(diff))} respecto al original)
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          <Button
            variant={tone === 'emerald' ? 'success' : 'primary'}
            size="lg"
            onClick={() => downloadPdf(bytes, fileName)}
          >
            <Download className="h-4.5 w-4.5" />
            Descargar PDF
          </Button>
        </div>
      </div>

      {children && <div className="mt-4">{children}</div>}

      {(onSendTo || onReset) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-900/8 pt-3">
          {onSendTo && (
            <>
              <span className="mr-1 text-xs font-medium text-slate-600">Seguir trabajando con este PDF:</span>
              <Button size="sm" variant="outline" onClick={() => onSendTo('anonymize')}>
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                Anonimizar
              </Button>
              <Button size="sm" variant="outline" onClick={() => onSendTo('pages')}>
                <LayoutGrid className="h-3.5 w-3.5 text-indigo-600" />
                Organizar páginas
              </Button>
              <Button size="sm" variant="outline" onClick={() => onSendTo('merge')}>
                <Files className="h-3.5 w-3.5 text-sky-600" />
                Unir con más
              </Button>
            </>
          )}
          {onReset && (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5" />
              {resetLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
