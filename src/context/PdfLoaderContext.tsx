import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { KeyRound, Lock } from 'lucide-react';
import { InvalidPasswordError, PasswordRequiredError } from '../lib/pdfjs';
import { loadPdf } from '../lib/pdfOperations';
import type { LoadedPdf } from '../types';
import { Alert, Button, Modal } from '../components/ui';

/** Lo que muestra el diálogo. La promesa pendiente vive solo en `pendingRef`. */
interface PasswordRequest {
  fileName: string;
  isRetry: boolean;
}

interface PendingPassword {
  bytes: Uint8Array;
  name: string;
  isRetry: boolean;
  resolve: (pdf: LoadedPdf | null) => void;
  /** Errores de la carga en curso: se muestran todos juntos al terminar. */
  errors: string[];
}

interface PdfLoaderContextValue {
  loadFiles: (files: File[]) => Promise<LoadedPdf[]>;
  loadBytes: (bytes: Uint8Array, name: string) => Promise<LoadedPdf>;
  loadingFile: string | null;
  lastError: string | null;
  clearError: () => void;
}

const PdfLoaderContext = createContext<PdfLoaderContextValue | null>(null);

async function readFileBytes(file: File): Promise<Uint8Array> {
  const buf = await file.arrayBuffer();
  return new Uint8Array(buf);
}

function looksLikePdf(file: File): boolean {
  return /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
}

/** Un mensaje con todos los errores de una carga de varios archivos. */
function joinErrors(errors: string[]): string | null {
  if (errors.length === 0) return null;
  if (errors.length === 1) return errors[0];
  return `No se pudieron abrir ${errors.length} archivos. ${errors.join(' · ')}`;
}

export function PdfLoaderProvider({ children }: { children: ReactNode }) {
  const [loadingFile, setLoadingFile] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [passwordRequest, setPasswordRequest] = useState<PasswordRequest | null>(null);
  const [passwordValue, setPasswordValue] = useState('');
  const [checkingPassword, setCheckingPassword] = useState(false);
  const checkingRef = useRef(false);
  const pendingRef = useRef<PendingPassword | null>(null);

  const loadSingle = useCallback(
    async (bytes: Uint8Array, name: string, errors: string[]): Promise<LoadedPdf | null> => {
      setLoadingFile(name);
      try {
        const pdf = await loadPdf(bytes, name);
        return pdf;
      } catch (err) {
        if (err instanceof PasswordRequiredError || err instanceof InvalidPasswordError) {
          return new Promise<LoadedPdf | null>((resolve) => {
            const isRetry = err instanceof InvalidPasswordError;
            pendingRef.current = { bytes, name, isRetry, resolve, errors };
            setPasswordValue('');
            setPasswordRequest({ fileName: name, isRetry });
          });
        }
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`No se pudo abrir «${name}»: ${msg}`);
        return null;
      } finally {
        setLoadingFile(null);
      }
    },
    [],
  );

  const submitPassword = useCallback(async () => {
    const pending = pendingRef.current;
    if (!pending || checkingRef.current) return;
    checkingRef.current = true;
    setCheckingPassword(true);
    try {
      const pdf = await loadPdf(pending.bytes, pending.name, passwordValue);
      pendingRef.current = null;
      setPasswordRequest(null);
      setPasswordValue('');
      pending.resolve(pdf);
    } catch (err) {
      if (err instanceof InvalidPasswordError || err instanceof PasswordRequiredError) {
        pendingRef.current = { ...pending, isRetry: true };
        setPasswordRequest({ fileName: pending.name, isRetry: true });
        setPasswordValue('');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        pending.errors.push(`No se pudo abrir «${pending.name}»: ${msg}`);
        pendingRef.current = null;
        setPasswordRequest(null);
        pending.resolve(null);
      }
    } finally {
      checkingRef.current = false;
      setCheckingPassword(false);
    }
  }, [passwordValue]);

  const cancelPassword = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    setPasswordRequest(null);
    setPasswordValue('');
    pending?.resolve(null);
  }, []);

  useEffect(() => {
    return () => {
      // Si el proveedor se desmonta con un diálogo pendiente, liberar la promesa
      pendingRef.current?.resolve(null);
      pendingRef.current = null;
    };
  }, []);

  const loadFiles = useCallback(
    async (files: File[]): Promise<LoadedPdf[]> => {
      setLastError(null);
      const loaded: LoadedPdf[] = [];
      const errors: string[] = [];
      for (const file of files) {
        if (!looksLikePdf(file)) {
          errors.push(`«${file.name}» no es un archivo PDF.`);
          continue;
        }
        if (file.size === 0) {
          errors.push(`«${file.name}» está vacío.`);
          continue;
        }
        const bytes = await readFileBytes(file);
        const pdf = await loadSingle(bytes, file.name, errors);
        if (pdf) loaded.push(pdf);
      }
      setLastError(joinErrors(errors));
      return loaded;
    },
    [loadSingle],
  );

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string): Promise<LoadedPdf> => {
      setLastError(null);
      const errors: string[] = [];
      const pdf = await loadSingle(bytes, name, errors);
      setLastError(joinErrors(errors));
      if (!pdf) throw new Error(errors[0] ?? `No se pudo cargar «${name}».`);
      return pdf;
    },
    [loadSingle],
  );

  return (
    <PdfLoaderContext.Provider
      value={{ loadFiles, loadBytes, loadingFile, lastError, clearError: () => setLastError(null) }}
    >
      {children}
      <Modal open={!!passwordRequest} onClose={cancelPassword} title="PDF protegido con contraseña">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPassword();
          }}
          className="space-y-4"
        >
          <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
              <Lock className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">{passwordRequest?.fileName}</p>
              <p className="text-xs text-slate-500">
                La contraseña solo se usa en tu navegador para descifrar el archivo.
              </p>
            </div>
          </div>

          {passwordRequest?.isRetry && (
            <Alert tone="error">La contraseña no es correcta. Inténtalo de nuevo.</Alert>
          )}

          <div>
            <label htmlFor="pdf-password" className="mb-1.5 block text-sm font-medium text-slate-700">
              Contraseña del documento
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                id="pdf-password"
                type="password"
                autoFocus
                value={passwordValue}
                onChange={(e) => setPasswordValue(e.target.value)}
                placeholder="Introduce la contraseña"
                className="h-10 w-full rounded-lg border border-slate-300 pr-3 pl-9 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              />
            </div>
          </div>

          <Alert tone="info">
            Al exportar un PDF protegido se reconstruirán sus páginas ya descifradas; el archivo
            resultante no pedirá contraseña.
          </Alert>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={cancelPassword} disabled={checkingPassword}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" loading={checkingPassword}>
              Desbloquear PDF
            </Button>
          </div>
        </form>
      </Modal>
    </PdfLoaderContext.Provider>
  );
}

export function usePdfLoader(): PdfLoaderContextValue {
  const ctx = useContext(PdfLoaderContext);
  if (!ctx) throw new Error('usePdfLoader debe usarse dentro de PdfLoaderProvider');
  return ctx;
}
