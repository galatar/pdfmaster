import { useState } from 'react';
import {
  Braces,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileWarning,
  MessageSquare,
  Paperclip,
  ScanEye,
} from 'lucide-react';
import type { PrivacyReport as PrivacyReportData } from '../types';
import { Badge, cx } from './ui';

export function PrivacyReportPanel({ report }: { report: PrivacyReportData | null }) {
  const [open, setOpen] = useState(false);

  if (!report) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
        Analizando datos ocultos del documento…
      </div>
    );
  }

  const issues =
    report.metadata.length +
    report.annotationCount +
    report.formFieldCount +
    report.embeddedFiles.length +
    (report.hasXmp ? 1 : 0) +
    (report.hasJavaScript ? 1 : 0);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 bg-slate-50 px-3 py-2.5 text-left hover:bg-slate-100"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <ScanEye className="h-4 w-4 text-indigo-600" />
          Informe del PDF original
        </span>
        <span className="flex items-center gap-1.5">
          {issues > 0 ? (
            <Badge tone="amber">{issues} elemento{issues === 1 ? '' : 's'}</Badge>
          ) : (
            <Badge tone="emerald">Limpio</Badge>
          )}
          {open ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
        </span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-slate-200 bg-white p-3 text-xs">
          {issues === 0 && (
            <p className="flex items-center gap-1.5 text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              No se detectaron metadatos ni elementos ocultos. Aun así, el PDF se reconstruirá limpio.
            </p>
          )}

          {report.metadata.length > 0 && (
            <div>
              <p className="mb-1 font-semibold text-slate-700">Metadatos encontrados</p>
              <dl className="divide-y divide-slate-100 rounded-lg border border-slate-100">
                {report.metadata.map((m, i) => (
                  <div key={`${m.key}_${i}`} className="grid grid-cols-[110px_1fr] gap-2 px-2 py-1.5">
                    <dt className="text-slate-500">{m.key}</dt>
                    <dd className="font-medium break-words text-slate-800">{m.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          <div className="grid grid-cols-1 gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-slate-600">
                <FileWarning className="h-3.5 w-3.5 text-slate-400" />
                Metadatos XMP incrustados
              </span>
              <Badge tone={report.hasXmp ? 'amber' : 'emerald'}>{report.hasXmp ? 'Sí' : 'No'}</Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-slate-600">
                <MessageSquare className="h-3.5 w-3.5 text-slate-400" />
                Anotaciones (notas, enlaces, widgets)
              </span>
              <Badge tone={report.annotationCount > 0 ? 'amber' : 'emerald'}>{report.annotationCount}</Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-slate-600">
                <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                Archivos adjuntos
              </span>
              <Badge tone={report.embeddedFiles.length > 0 ? 'amber' : 'emerald'}>
                {report.embeddedFiles.length}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-slate-600">
                <Braces className="h-3.5 w-3.5 text-slate-400" />
                JavaScript / acciones automáticas
              </span>
              <Badge tone={report.hasJavaScript ? 'rose' : 'emerald'}>
                {report.hasJavaScript ? 'Detectado' : 'No'}
              </Badge>
            </div>
          </div>

          {report.formFieldCount > 0 && (
            <div className="rounded-lg bg-amber-50 p-2 text-amber-900">
              <p className="font-semibold">
                {report.formFieldCount} campo{report.formFieldCount === 1 ? '' : 's'} de formulario:
              </p>
              <p className="mt-0.5 font-mono text-[11px] break-words">
                {report.formFieldNames.join(', ')}
                {report.formFieldCount > report.formFieldNames.length && '…'}
              </p>
            </div>
          )}

          {report.embeddedFiles.length > 0 && (
            <div className="rounded-lg bg-amber-50 p-2 text-amber-900">
              <p className="font-semibold">Adjuntos que se eliminarán:</p>
              <p className="mt-0.5 break-words">{report.embeddedFiles.join(', ')}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export { cx };
