import { useEffect, useState, type ReactNode } from 'react';
import { AppWindow, FileDown, FolderOpen, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { OTHER_SITE, checkUploadLock, isUploadBlocked, type UploadLock } from '../lib/uploadLock';
import { Alert, Button, Modal, cx } from './ui';

/** Estado del bloqueo de envíos, comprobado de verdad al abrir la página. */
export function useUploadLock(): UploadLock {
  const [lock, setLock] = useState<UploadLock>('checking');
  useEffect(() => {
    // El servidor de desarrollo no lleva CSP (la recarga en caliente necesita conectarse).
    if (import.meta.env.DEV) return;
    let active = true;
    void checkUploadLock().then((blocked) => {
      if (active) setLock(blocked ? 'locked' : 'unprotected');
    });
    return () => {
      active = false;
    };
  }, []);
  return lock;
}

/** Tarjeta fija de la barra lateral: siempre a la vista, también con un PDF abierto. */
export function PrivacyCard({ lock, onOpenProof }: { lock: UploadLock; onOpenProof: () => void }) {
  if (lock === 'unprotected') return null;
  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3">
      <div className="flex items-center gap-2 text-emerald-900">
        <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-emerald-600" />
        <span className="text-sm font-bold">Tus PDF no se suben</span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-emerald-900/90">
        Este servidor solo entrega la aplicación. Tus documentos se abren y se procesan aquí, en tu
        equipo: no los recibe nadie, tampoco nosotros.
      </p>
      {lock === 'locked' && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug font-semibold text-emerald-800">
          <Lock className="mt-px h-3.5 w-3.5 shrink-0" />
          Comprobado: tu navegador bloquea cualquier envío desde esta página.
        </p>
      )}
      <Button variant="outline" size="sm" className="mt-3 w-full" onClick={onOpenProof}>
        Compruébalo tú
      </Button>
    </div>
  );
}

/** Sustituye a las herramientas si el navegador no confirma el bloqueo. */
export function UnprotectedNotice() {
  return (
    <div role="alert" className="mx-auto mt-10 max-w-xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950">
      <h1 className="flex items-center gap-2 text-lg font-bold">
        <ShieldAlert className="h-5.5 w-5.5 shrink-0 text-rose-600" />
        No abras tus PDF en esta copia
      </h1>
      <p className="mt-3 text-sm leading-relaxed">
        Al abrirse, Pidefix comprueba que el navegador bloquea cualquier envío de datos. Esta vez no
        lo ha confirmado, así que no podemos garantizar que tus documentos se queden en tu equipo y
        hemos desactivado las herramientas.
      </p>
      <p className="mt-3 text-sm leading-relaxed">
        Prueba con un navegador actualizado. Si sigue igual, avisa a quien administra esta página.
      </p>
    </div>
  );
}

function Step({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="font-semibold text-slate-900">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-slate-600 sm:text-sm">{children}</p>
      </div>
    </li>
  );
}

type TestResult = 'pending' | 'blocked' | 'sent';

function TestRow({ label, result }: { label: string; result: TestResult }) {
  return (
    <li className="flex items-center justify-between gap-3 py-1.5">
      <span>{label}</span>
      <span
        className={cx(
          'shrink-0 font-semibold',
          result === 'blocked' && 'text-emerald-700',
          result === 'sent' && 'text-rose-700',
          result === 'pending' && 'text-slate-400',
        )}
      >
        {result === 'blocked' ? 'Bloqueado' : result === 'sent' ? 'Sin confirmar' : 'Probando…'}
      </span>
    </li>
  );
}

export function PrivacyProofModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [results, setResults] = useState<{ server: TestResult; other: TestResult } | null>(null);
  const testing = results !== null && (results.server === 'pending' || results.other === 'pending');

  const runTest = async () => {
    setResults({ server: 'pending', other: 'pending' });
    const server = (await isUploadBlocked(window.location.href)) ? 'blocked' : 'sent';
    setResults({ server, other: 'pending' });
    const other = (await isUploadBlocked(OTHER_SITE)) ? 'blocked' : 'sent';
    setResults({ server, other });
  };

  return (
    <Modal open={open} onClose={onClose} wide title="Tus PDF no se suben: cómo funciona">
      <div className="space-y-6 text-sm text-slate-700">
        <ol className="space-y-4">
          <Step icon={<AppWindow className="h-4.5 w-4.5" />} title="El servidor te entrega la aplicación">
            Al entrar, tu navegador descarga el programa. Es lo único que viaja por la red, y va del
            servidor a tu equipo.
          </Step>
          <Step icon={<FolderOpen className="h-4.5 w-4.5" />} title="Tú abres el PDF en tu equipo">
            Elegir o arrastrar un archivo solo lo lee en la memoria de esta pestaña, como haría un
            programa instalado. Las contraseñas y el texto reconocido tampoco salen de ahí.
          </Step>
          <Step icon={<FileDown className="h-4.5 w-4.5" />} title="El resultado va a tu carpeta de descargas">
            Al cerrar la pestaña desaparece todo lo demás. No hay cuentas, cookies ni estadísticas. Tu
            dirección IP se mira al entrar, para saber si está autorizada
            {__HOSTED_ON_VERCEL__
              ? '. Vercel, la empresa que aloja esta página, registra las visitas: tu IP, la hora y qué archivos de la aplicación descargas. Tus PDF no le llegan.'
              : ', y Pidefix no la guarda.'}
          </Step>
        </ol>

        <section className="space-y-2">
          <h3 className="font-bold text-slate-900">Por qué no se puede enviar nada</h3>
          <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed sm:text-sm">
            <li>
              Tu navegador tiene prohibido enviar datos desde esta página a cualquier sitio, incluido
              este servidor.
            </li>
            <li>El servidor rechaza los envíos: solo sabe entregar los archivos de la aplicación.</li>
            <li>Si el navegador no confirma el bloqueo al entrar, las herramientas no se abren.</li>
          </ul>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="font-bold text-slate-900">Compruébalo</h3>
          <div>
            <p className="text-xs leading-relaxed sm:text-sm">
              <strong>Intenta un envío.</strong> El botón trata de mandar una frase de prueba, nunca
              tus documentos.
            </p>
            <Button variant="primary" size="sm" className="mt-2" loading={testing} onClick={() => void runTest()}>
              Intentar un envío de prueba
            </Button>
            {results && (
              <ul className="mt-2 divide-y divide-slate-200 text-xs sm:text-sm" aria-live="polite">
                <TestRow label="A este servidor" result={results.server} />
                <TestRow label="A otra página web" result={results.other} />
              </ul>
            )}
            {results && !testing && (results.server === 'sent' || results.other === 'sent') && (
              <Alert tone="error" className="mt-2" title="El navegador no ha confirmado el bloqueo">
                No abras tus PDF aquí y avisa a quien administra esta página.
              </Alert>
            )}
          </div>
          <p className="text-xs leading-relaxed sm:text-sm">
            <strong>Desconecta la red.</strong> Con esta página abierta, apaga la wifi o quita el cable
            y trabaja con un PDF: funciona igual. El OCR y el detector de nombres se descargan la
            primera vez que los usas, así que pruébalos una vez antes de desconectar.
          </p>
        </section>
      </div>
    </Modal>
  );
}
