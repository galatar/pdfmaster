import { useCallback, useRef, useState, type ReactNode } from 'react';
import { FileUp, FolderOpen, Loader2, ShieldCheck } from 'lucide-react';
import { cx } from './ui';

export interface DropzoneProps {
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  compact?: boolean;
  loading?: boolean;
  loadingLabel?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function Dropzone({
  onFiles,
  multiple = false,
  compact = false,
  loading = false,
  loadingLabel,
  title,
  subtitle,
  disabled = false,
  className,
}: DropzoneProps) {
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const handleFiles = useCallback(
    (list: FileList | null) => {
      if (!list || list.length === 0) return;
      const files = multiple ? Array.from(list) : [list[0]];
      onFiles(files);
    },
    [multiple, onFiles],
  );

  return (
    <div
      role="button"
      tabIndex={disabled || loading ? -1 : 0}
      aria-label="Seleccionar o arrastrar archivos PDF"
      onClick={() => {
        if (!disabled && !loading) inputRef.current?.click();
      }}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !disabled && !loading) {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepth.current += 1;
        if (!disabled && !loading) setDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragOver(false);
        if (disabled || loading) return;
        handleFiles(e.dataTransfer.files);
      }}
      className={cx(
        'relative flex w-full cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed text-center transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500',
        compact ? 'gap-2 px-4 py-4' : 'gap-3 px-6 py-10 sm:py-14',
        dragOver
          ? 'border-indigo-500 bg-indigo-50 ring-4 ring-indigo-500/10'
          : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/80',
        (disabled || loading) && 'pointer-events-none opacity-70',
        className,
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {loading ? (
        <>
          <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
          <p className="max-w-full truncate text-sm font-medium text-slate-700">
            {loadingLabel ?? 'Abriendo PDF…'}
          </p>
        </>
      ) : (
        <>
          <div
            className={cx(
              'flex items-center justify-center rounded-2xl',
              compact ? 'h-9 w-9 bg-indigo-50 text-indigo-600' : 'h-14 w-14 bg-indigo-100 text-indigo-600',
            )}
          >
            {compact ? <FileUp className="h-5 w-5" /> : <FolderOpen className="h-7 w-7" />}
          </div>
          <div>
            <p className={cx('font-semibold text-slate-900', compact ? 'text-sm' : 'text-base sm:text-lg')}>
              {title ?? (
                <>
                  Arrastra {multiple ? 'tus PDFs' : 'tu PDF'} aquí o{' '}
                  <span className="text-indigo-600 underline underline-offset-2">selecciónalo{multiple ? 's' : ''}</span>
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              {subtitle ??
                (multiple
                  ? 'Puedes elegir varios archivos PDF a la vez'
                  : 'Soporta PDFs normales, escaneados y protegidos con contraseña')}
            </p>
          </div>
          {!compact && (
            <div className="mt-2 flex max-w-lg items-start gap-2.5 rounded-xl bg-emerald-50 px-4 py-3 text-left text-emerald-900 ring-1 ring-emerald-200 ring-inset">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <p className="text-xs leading-relaxed sm:text-sm">
                <strong>{multiple ? 'Tus PDF no se suben' : 'Tu PDF no se sube'} a ningún sitio.</strong>{' '}
                {multiple ? 'Se abren y se procesan' : 'Se abre y se procesa'} en este equipo, dentro de
                tu navegador. El servidor solo te ha entregado la aplicación.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
