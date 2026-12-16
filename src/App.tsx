import { useCallback, useState } from 'react';
import {
  Cpu,
  FileStack,
  HelpCircle,
  LayoutGrid,
  ShieldCheck,
} from 'lucide-react';
import { PdfLoaderProvider } from './context/PdfLoaderContext';
import { AnonymizeTool } from './tools/AnonymizeTool';
import { MergeTool } from './tools/MergeTool';
import { PagesTool } from './tools/PagesTool';
import { Button, Modal, cx } from './components/ui';
import type { ToolId } from './types';

const TOOLS: Array<{
  id: ToolId;
  label: string;
  short: string;
  description: string;
  icon: typeof ShieldCheck;
}> = [
  {
    id: 'anonymize',
    label: 'Anonimizar',
    short: 'Anonimizar',
    description: 'Metadatos, censura y datos personales',
    icon: ShieldCheck,
  },
  {
    id: 'merge',
    label: 'Unir PDFs',
    short: 'Unir',
    description: 'Combina dos o más documentos',
    icon: FileStack,
  },
  {
    id: 'pages',
    label: 'Añadir / eliminar páginas',
    short: 'Páginas',
    description: 'Inserta, borra, gira y reordena',
    icon: LayoutGrid,
  },
];

type IncomingPayload = { bytes: Uint8Array; name: string; token: number } | null;

function AppShell() {
  const [activeTool, setActiveTool] = useState<ToolId>('anonymize');
  const [helpOpen, setHelpOpen] = useState(false);
  const [incoming, setIncoming] = useState<Record<ToolId, IncomingPayload>>({
    anonymize: null,
    merge: null,
    pages: null,
  });

  const handleSendTo = useCallback(async (tool: ToolId, bytes: Uint8Array, name: string) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    setIncoming((prev) => ({
      ...prev,
      [tool]: { bytes: copy, name, token: Date.now() + Math.random() },
    }));
    setActiveTool(tool);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Cabecera */}
      <header className="sticky top-0 z-30 border-b lg:hidden border-slate-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-18 max-w-[1920px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <img
              src={`${import.meta.env.BASE_URL}logo.png`}
              alt=""
              className="h-14 w-14 shrink-0 drop-shadow-sm"
            />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg leading-none font-bold tracking-tight text-slate-900">
                  Pidefix
                </span>
                <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-slate-600 uppercase sm:inline">
                  Local
                </span>
              </div>
              <p className="mt-0.5 hidden text-xs text-slate-500 sm:block">
                Privacidad y edición de PDFs sin servidores
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 ring-inset md:inline-flex">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Tus archivos nunca salen de tu dispositivo
            </div>
            <Button variant="outline" size="sm" onClick={() => setHelpOpen(true)}>
              <HelpCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Guía de uso</span>
              <span className="sm:hidden">Ayuda</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1920px] flex-col lg:flex-row">
        {/* Navegación lateral en escritorio */}
        <aside className="hidden w-52 shrink-0 border-r border-slate-200 bg-white/60 p-3 lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:gap-5 lg:self-start lg:overflow-y-auto">
          <div className="flex items-center gap-2.5 px-1 pt-1">
            <img
              src={`${import.meta.env.BASE_URL}logo.png`}
              alt=""
              className="h-11 w-11 shrink-0 drop-shadow-sm"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-lg leading-none font-bold tracking-tight text-slate-900">Pidefix</span>
                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-slate-600 uppercase">
                  Local
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-tight text-slate-500">PDFs sin servidores</p>
            </div>
          </div>

          <div className="space-y-5">
            <nav aria-label="Herramientas PDF" className="space-y-1.5">
              <p className="px-2 pb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                Herramientas
              </p>
              {TOOLS.map((tool) => {
                const Icon = tool.icon;
                const active = activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTool(tool.id)}
                    className={cx(
                      'flex w-full cursor-pointer items-start gap-2.5 rounded-xl border px-2.5 py-2.5 text-left transition-all',
                      active
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-900 shadow-2xs'
                        : 'border-transparent text-slate-700 hover:bg-slate-100',
                    )}
                  >
                    <span
                      className={cx(
                        'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                        active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500',
                      )}
                    >
                      <Icon className="h-4.5 w-4.5" />
                    </span>
                    <span className="min-w-0">
                      <span className={cx('block text-sm font-semibold', active && 'text-indigo-950')}>
                        {tool.label}
                      </span>
                      <span className={cx('mt-0.5 block text-xs leading-snug', active ? 'text-indigo-700/80' : 'text-slate-500')}>
                        {tool.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </nav>

            <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-3">
              <div className="flex items-center gap-2 text-emerald-800">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <span className="text-xs font-bold tracking-wide uppercase">Privacidad real</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-emerald-900/80">
                Todo el procesamiento ocurre en la memoria de tu navegador. No hay cuentas, subidas ni
                rastreadores: incluso puedes desconectarte de internet una vez cargada la página.
              </p>
              <div className="mt-3 flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                <Cpu className="h-3.5 w-3.5" />
                Motor local: PDF.js · pdf-lib · OCR WASM
              </div>
            </div>
          </div>

          <Button variant="outline" size="sm" className="mt-auto w-full" onClick={() => setHelpOpen(true)}>
            <HelpCircle className="h-4 w-4" />
            Guía de uso
          </Button>
        </aside>

        {/* Pestañas en móvil / tableta */}
        <div className="border-b border-slate-200 bg-white px-3 py-2 lg:hidden">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
            {TOOLS.map((tool) => {
              const Icon = tool.icon;
              const active = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => setActiveTool(tool.id)}
                  className={cx(
                    'flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors',
                    active ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600',
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {tool.short}
                </button>
              );
            })}
          </div>
        </div>

        {/* Contenido principal: las tres herramientas permanecen montadas para no perder el trabajo al cambiar */}
        <main className="min-w-0 flex-1 p-4 pb-12 sm:p-6">
          <div data-tool="anonymize" className={activeTool === 'anonymize' ? 'block' : 'hidden'}>
            <AnonymizeTool
              onSendTo={handleSendTo}
              incoming={incoming.anonymize}
              isActive={activeTool === 'anonymize'}
            />
          </div>
          <div data-tool="merge" className={activeTool === 'merge' ? 'block' : 'hidden'}>
            <MergeTool onSendTo={handleSendTo} incoming={incoming.merge} />
          </div>
          <div data-tool="pages" className={activeTool === 'pages' ? 'block' : 'hidden'}>
            <PagesTool onSendTo={handleSendTo} incoming={incoming.pages} isActive={activeTool === 'pages'} />
          </div>

          <footer className="mt-12 border-t border-slate-200 pt-5 text-center text-xs text-slate-400">
            Pidefix · Procesamiento 100% local en tu navegador. Revisa siempre visualmente el
            documento final antes de compartirlo.
          </footer>
        </main>
      </div>

      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} wide title="Guía rápida de Pidefix">
        <div className="space-y-5 text-sm text-slate-700">
          <section className="space-y-1.5">
            <h3 className="flex items-center gap-2 font-bold text-slate-900">
              <ShieldCheck className="h-4.5 w-4.5 text-emerald-600" />
              1. Anonimizar y censurar
            </h3>
            <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed sm:text-sm">
              <li>
                <strong>Limpieza de metadatos:</strong> elimina autor, título, fechas, programa de
                origen, XMP, comentarios, formularios, adjuntos y JavaScript. Además, el PDF se
                reconstruye desde cero para borrar revisiones anteriores del archivo.
              </li>
              <li>
                <strong>Detección automática:</strong> pulsa <em>Analizar documento</em> para localizar
                DNI/NIE (validando su letra), emails, teléfonos, IBAN (módulo 97) y tarjetas (Luhn).
                Añade nombres, apellidos o empresas en «otros términos» (ignora mayúsculas y tildes).
              </li>
              <li>
                <strong>PDFs escaneados:</strong> el OCR local en español lee las páginas sin texto
                directamente en tu navegador, sin subir imágenes a ningún servicio.
              </li>
              <li>
                <strong>Censura irreversible:</strong> dibujar un rectángulo negro en otros programas
                solo tapa el texto visualmente, pero este sigue pudiendo copiarse. Aquí, las páginas
                con cajas se convierten a imagen de alta resolución, destruyendo el contenido debajo.
              </li>
              <li>
                Usa <em>Vista limpia</em> para comprobar cómo quedará el documento antes de exportar.
              </li>
            </ul>
          </section>

          <section className="space-y-1.5">
            <h3 className="flex items-center gap-2 font-bold text-slate-900">
              <FileStack className="h-4.5 w-4.5 text-sky-600" />
              2. Unir PDFs
            </h3>
            <p className="pl-6 text-xs leading-relaxed sm:text-sm">
              Arrastra dos o más PDFs, ordénalos arrastrando o con las flechas y, si quieres, indica
              qué páginas tomar de cada uno (por ejemplo <code className="rounded bg-slate-100 px-1 font-mono text-xs">1-3, 5</code>;
              déjalo vacío para incluir todas).
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="flex items-center gap-2 font-bold text-slate-900">
              <LayoutGrid className="h-4.5 w-4.5 text-indigo-600" />
              3. Añadir o eliminar páginas
            </h3>
            <ul className="list-disc space-y-1 pl-9 text-xs leading-relaxed sm:text-sm">
              <li>
                <strong>Añadir:</strong> inserta páginas de otro PDF o páginas en blanco (A4, tamaño de
                la página actual o medidas en mm) al principio, al final, junto a la selección o
                usando el botón <strong>+</strong> sobre cualquier página.
              </li>
              <li>
                <strong>Eliminar / rotar / duplicar:</strong> selecciona una o varias páginas y usa la
                barra de acciones o el menú que aparece al pasar el ratón sobre cada miniatura.
              </li>
              <li>
                <strong>Atajos:</strong> <kbd className="rounded bg-slate-100 px-1">Ctrl/Cmd+A</kbd> todas,{' '}
                <kbd className="rounded bg-slate-100 px-1">Supr</kbd> eliminar,{' '}
                <kbd className="rounded bg-slate-100 px-1">Ctrl/Cmd+Z</kbd> deshacer.
              </li>
            </ul>
          </section>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
            <strong>Recomendación de seguridad:</strong> ningún detector automático es infalible.
            Revisa siempre todas las páginas con <em>Vista limpia</em> antes de compartir el PDF,
            especialmente firmas manuscritas, fotografías, sellos o datos escritos dentro de imágenes.
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function App() {
  return (
    <PdfLoaderProvider>
      <AppShell />
    </PdfLoaderProvider>
  );
}
