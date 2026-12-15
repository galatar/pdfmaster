import { Check, Plus, ScanSearch, SquareDashed, X } from 'lucide-react';
import { Alert, Badge, Button, Card, Checkbox, ProgressBar, SectionTitle, cx } from '../ui';
import type { OcrMode, ScanProgress } from '../../lib/detection';
import { PII_CATEGORY_LABELS } from '../../lib/pii';
import type { PiiCategory, PiiMatch } from '../../types';

export type AutoCategory = Exclude<PiiCategory, 'custom'>;

export const AUTO_CATEGORIES: Array<{ id: AutoCategory; short: string }> = [
  { id: 'name', short: 'Nombres' },
  { id: 'address', short: 'Direcciones' },
  { id: 'dni', short: 'DNI / NIE' },
  { id: 'email', short: 'Emails' },
  { id: 'phone', short: 'Teléfonos' },
  { id: 'iban', short: 'IBAN' },
  { id: 'card', short: 'Tarjetas' },
  { id: 'csv', short: 'Códigos de verificación' },
  { id: 'qr', short: 'Códigos QR' },
  { id: 'barcode', short: 'Códigos de barras' },
];

const CATEGORY_TONES: Record<PiiCategory, 'rose' | 'sky' | 'amber' | 'emerald' | 'indigo' | 'slate'> = {
  dni: 'rose',
  email: 'sky',
  phone: 'amber',
  iban: 'emerald',
  card: 'indigo',
  name: 'sky',
  address: 'emerald',
  csv: 'amber',
  qr: 'indigo',
  barcode: 'indigo',
  custom: 'slate',
};

export interface DetectionPanelProps {
  useNer: boolean;
  setUseNer: (value: boolean) => void;
  nerWarning: string | null;
  onDismissNerWarning: () => void;
  categories: Record<AutoCategory, boolean>;
  onToggleCategory: (id: AutoCategory) => void;
  detectionNotice: string | null;
  onDismissDetectionNotice: () => void;
  customInput: string;
  setCustomInput: (value: string) => void;
  customTerms: string[];
  onAddCustomTerms: () => void;
  onRemoveCustomTerm: (term: string) => void;
  wholeWord: boolean;
  setWholeWord: (value: boolean) => void;
  ocrMode: OcrMode;
  setOcrMode: (mode: OcrMode) => void;
  /** null mientras se comprueba si están los recursos del OCR. */
  ocrAvailable: boolean | null;
  scanning: boolean;
  scanDone: boolean;
  scanProgress: ScanProgress;
  onScan: () => void;
  /** Coincidencias pendientes (todas) y las que se muestran según el filtro de página. */
  matches: PiiMatch[];
  visibleMatches: PiiMatch[];
  selectedMatchCount: number;
  onlyCurrentPageMatches: boolean;
  onToggleOnlyCurrentPage: () => void;
  currentPage: number;
  flashMatchId: string | null;
  onLocateMatch: (match: PiiMatch) => void;
  onToggleMatch: (id: string) => void;
  /** Marca todas, o solo las de la página actual si el filtro está puesto. */
  onSelectAll: () => void;
  onSelectNone: () => void;
  onCensorSelected: () => void;
  /** Si ya hay cajas, el aviso de «sin coincidencias» explica que no se repiten. */
  hasBoxes: boolean;
}

/** Paso 2 de Anonimizar: qué buscar, el análisis y la lista de coincidencias para revisar. */
export function DetectionPanel(props: DetectionPanelProps) {
  const {
    useNer,
    setUseNer,
    nerWarning,
    onDismissNerWarning,
    categories,
    onToggleCategory,
    detectionNotice,
    onDismissDetectionNotice,
    customInput,
    setCustomInput,
    customTerms,
    onAddCustomTerms,
    onRemoveCustomTerm,
    wholeWord,
    setWholeWord,
    ocrMode,
    setOcrMode,
    ocrAvailable,
    scanning,
    scanDone,
    scanProgress,
    onScan,
    matches,
    visibleMatches,
    selectedMatchCount,
    onlyCurrentPageMatches,
    onToggleOnlyCurrentPage,
    currentPage,
    flashMatchId,
    onLocateMatch,
    onToggleMatch,
    onSelectAll,
    onSelectNone,
    onCensorSelected,
    hasBoxes,
  } = props;

  return (
    <Card className="space-y-3 p-4">
      <SectionTitle
        icon={<ScanSearch className="h-4 w-4" />}
        title="2. Buscar datos personales"
        subtitle="Selecciona qué localizar en todo el documento"
      />

      <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3">
        <Checkbox
          checked={useNer}
          disabled={scanning}
          onChange={(e) => setUseNer(e.target.checked)}
          label="PRO · NER local para nombres"
        />
        <p className="mt-1 text-[11px] leading-snug text-slate-600">
          Modelo multilingüe ONNX cuantizado, ejecutado en tu navegador. Complementa las reglas
          para nombres, también sobre OCR; no detecta direcciones. Requiere instalar los pesos
          locales antes de generar la aplicación. Puede ser lento y cometer errores: revisa siempre.
        </p>
      </div>
      {nerWarning && <Alert tone="warning" onClose={onDismissNerWarning}>{nerWarning}</Alert>}

      <div className="flex flex-wrap gap-1.5">
        {AUTO_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={categories[c.id]}
            onClick={() => onToggleCategory(c.id)}
            className={cx(
              'inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
              categories[c.id]
                ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300',
            )}
          >
            {categories[c.id] && <Check className="h-3 w-3" />}
            {c.short}
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-snug text-slate-500">
        Los nombres y direcciones también se localizan con reglas locales: revisa siempre las
        propuestas antes de censurar. Los códigos de verificación (CSV), sus URL y los códigos QR y de
        barras permiten descargar el documento original sin censurar.
      </p>

      {detectionNotice && (
        <Alert tone="warning" onClose={onDismissDetectionNotice}>
          {detectionNotice}
        </Alert>
      )}

      <div>
        <label htmlFor="custom-terms" className="mb-1 block text-xs font-semibold text-slate-700">
          Nombres, empresa u otros términos
        </label>
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            onAddCustomTerms();
          }}
        >
          <input
            id="custom-terms"
            type="text"
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            placeholder="Ej. María García, Acme SL"
            className="h-8.5 min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <Button size="sm" variant="outline" type="submit" disabled={customInput.trim().length < 2}>
            <Plus className="h-3.5 w-3.5" />
            Añadir
          </Button>
        </form>
        {customTerms.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {customTerms.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1 rounded-md bg-slate-100 py-0.5 pr-1 pl-2 text-[11px] font-medium text-slate-700"
              >
                {t}
                <button
                  type="button"
                  aria-label={`Quitar ${t}`}
                  onClick={() => onRemoveCustomTerm(t)}
                  className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <Checkbox
          checked={wholeWord}
          onChange={(e) => setWholeWord(e.target.checked)}
          label="Coincidir palabras completas"
          className="mt-1 text-xs"
        />
      </div>

      <div>
        <label htmlFor="ocr-mode" className="mb-1 block text-xs font-semibold text-slate-700">
          OCR local en español (escaneados)
        </label>
        <select
          id="ocr-mode"
          value={ocrMode}
          disabled={ocrAvailable === false}
          onChange={(e) => setOcrMode(e.target.value as OcrMode)}
          className="h-8.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs focus:border-indigo-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
        >
          <option value="off">Desactivado (solo texto del PDF)</option>
          <option value="scanned">Solo páginas sin texto (recomendado)</option>
          <option value="all">Todas las páginas (más lento)</option>
        </select>
        {ocrAvailable === false && (
          <p className="mt-1 text-[11px] text-amber-700">
            Recursos OCR no encontrados: ejecuta <code>npm install</code> o{' '}
            <code>npm run setup:ocr</code>.
          </p>
        )}
      </div>

      <Button variant="primary" className="w-full" loading={scanning} onClick={onScan}>
        <ScanSearch className="h-4 w-4" />
        {scanDone ? 'Volver a analizar con los tipos marcados' : 'Analizar tipos marcados'}
      </Button>

      {scanning && (
        <ProgressBar
          value={scanProgress.pct}
          label={scanProgress.label}
          sublabel={`${Math.round(scanProgress.pct * 100)}%`}
        />
      )}

      {scanDone && !scanning && (
        <div className="space-y-2.5 border-t border-slate-100 pt-3">
          {matches.length === 0 ? (
            <Alert tone="success">
              No quedan coincidencias pendientes con los criterios elegidos
              {hasBoxes ? ' (las ya censuradas no se repiten).' : '.'}{' '}
              Revisa visualmente el documento por si hubiera datos en logotipos, firmas o fotos.
            </Alert>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-semibold text-slate-800">
                  {matches.length} coincidencia{matches.length === 1 ? '' : 's'} pendiente
                  {matches.length === 1 ? '' : 's'}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant={onlyCurrentPageMatches ? 'secondary' : 'ghost'}
                    className="h-7 px-2 text-[11px]"
                    onClick={onToggleOnlyCurrentPage}
                  >
                    {onlyCurrentPageMatches ? `Pág. ${currentPage + 1}` : 'Solo esta pág.'}
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="cursor-pointer font-medium text-indigo-600 hover:underline"
                    onClick={onSelectAll}
                  >
                    Marcar {onlyCurrentPageMatches ? 'página' : 'todas'}
                  </button>
                  <button
                    type="button"
                    className="cursor-pointer text-slate-500 hover:underline"
                    onClick={onSelectNone}
                  >
                    Ninguna
                  </button>
                </div>
                <span className="text-slate-500">{selectedMatchCount} marcadas</span>
              </div>

              <ul className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-1">
                {visibleMatches.map((m) => (
                  <li
                    key={m.id}
                    className={cx(
                      'flex items-start gap-2 rounded-md px-1.5 py-1.5 hover:bg-slate-50',
                      flashMatchId === m.id && 'bg-amber-50',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={m.selected}
                      aria-label={`Seleccionar ${m.text}`}
                      onChange={() => onToggleMatch(m.id)}
                      className="mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer accent-indigo-600"
                    />
                    <button
                      type="button"
                      onClick={() => onLocateMatch(m)}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                      title="Ir a la página y resaltar"
                    >
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge tone={CATEGORY_TONES[m.category]}>{PII_CATEGORY_LABELS[m.category]}</Badge>
                        <span className="text-[10px] font-medium text-slate-400">pág. {m.pageIndex + 1}</span>
                      </div>
                      <p className="mt-0.5 font-mono text-xs break-all text-slate-800">{m.text}</p>
                    </button>
                  </li>
                ))}
              </ul>

              <Button
                variant="success"
                className="w-full"
                disabled={selectedMatchCount === 0}
                onClick={onCensorSelected}
              >
                <SquareDashed className="h-4 w-4" />
                Censurar seleccionadas ({selectedMatchCount})
              </Button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
