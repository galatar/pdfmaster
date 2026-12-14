import { ShieldCheck } from 'lucide-react';
import { Alert, Button, Card, Checkbox, ProgressBar, SectionTitle } from '../ui';

export interface ExportPanelProps {
  /** Páginas que se convertirán en imagen (con cajas, o todas si se aplana o venía cifrado). */
  rasterizedCount: number;
  pageCount: number;
  rasterDpi: number;
  setRasterDpi: (value: number) => void;
  imageFormat: 'jpeg' | 'png';
  setImageFormat: (value: 'jpeg' | 'png') => void;
  showCensoredLabel: boolean;
  setShowCensoredLabel: (value: boolean) => void;
  outputName: string;
  setOutputName: (value: string) => void;
  exporting: boolean;
  exportStage: string;
  exportProgress: { done: number; total: number };
  /** Desactiva el botón (por ejemplo, durante un análisis). */
  disabled: boolean;
  onExport: () => void;
}

/** Paso 4 de Anonimizar: calidad de las páginas censuradas, nombre del archivo y exportación. */
export function ExportPanel({
  rasterizedCount,
  pageCount,
  rasterDpi,
  setRasterDpi,
  imageFormat,
  setImageFormat,
  showCensoredLabel,
  setShowCensoredLabel,
  outputName,
  setOutputName,
  exporting,
  exportStage,
  exportProgress,
  disabled,
  onExport,
}: ExportPanelProps) {
  return (
    <Card className="space-y-3 border-emerald-200 p-4">
      <SectionTitle
        icon={<ShieldCheck className="h-4 w-4 text-emerald-600!" />}
        title="4. Generar PDF anonimizado"
      />

      {rasterizedCount > 0 ? (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="raster-dpi" className="mb-1 block text-[11px] font-semibold text-slate-600">
              Calidad de imagen
            </label>
            <select
              id="raster-dpi"
              value={rasterDpi}
              onChange={(e) => setRasterDpi(Number(e.target.value))}
              className="h-8.5 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs focus:border-emerald-500 focus:outline-none"
            >
              <option value={150}>150 DPI · ligero</option>
              <option value={200}>200 DPI · recomendado</option>
              <option value={300}>300 DPI · impresión</option>
            </select>
          </div>
          <div>
            <label htmlFor="raster-format" className="mb-1 block text-[11px] font-semibold text-slate-600">
              Compresión
            </label>
            <select
              id="raster-format"
              value={imageFormat}
              onChange={(e) => setImageFormat(e.target.value as 'jpeg' | 'png')}
              className="h-8.5 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs focus:border-emerald-500 focus:outline-none"
            >
              <option value="jpeg">JPEG · compacto</option>
              <option value="png">PNG · sin pérdida</option>
            </select>
          </div>
          <div className="col-span-2">
            <Checkbox
              checked={showCensoredLabel}
              onChange={(e) => setShowCensoredLabel(e.target.checked)}
              label="Escribir «CENSURADO» dentro de las cajas negras"
              className="text-xs"
            />
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-600">
          Sin cajas de censura: se conservará el texto vectorial seleccionable y se reconstruirá
          el archivo sin los datos ocultos elegidos.
        </p>
      )}

      {rasterizedCount > 0 && (
        <Alert tone="info">
          Se aplanarán <strong>{rasterizedCount}</strong> de {pageCount} páginas: el texto y
          los vectores bajo las cajas se destruyen y no podrán recuperarse ni copiarse.
        </Alert>
      )}

      <div>
        <label htmlFor="anon-output" className="mb-1 block text-xs font-semibold text-slate-700">
          Nombre del archivo
        </label>
        <div className="flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20">
          <input
            id="anon-output"
            type="text"
            value={outputName}
            onChange={(e) => setOutputName(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-l-lg px-2.5 text-sm focus:outline-none"
          />
          <span className="pr-2.5 text-xs font-medium text-slate-400">.pdf</span>
        </div>
      </div>

      {exporting && (
        <ProgressBar
          tone="emerald"
          value={exportProgress.total ? exportProgress.done / exportProgress.total : 0.95}
          label={exportStage}
          sublabel={
            exportProgress.done < exportProgress.total
              ? `${exportProgress.done}/${exportProgress.total}`
              : 'Verificando'
          }
        />
      )}

      <Button
        variant="success"
        size="lg"
        className="w-full"
        loading={exporting}
        disabled={disabled}
        onClick={onExport}
      >
        <ShieldCheck className="h-5 w-5" />
        Anonimizar y descargar PDF
      </Button>
    </Card>
  );
}
