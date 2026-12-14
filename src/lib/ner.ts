import type { NerSpan } from './nerAlignment';

let worker: Worker | null = null;
let sequence = 0;
const pending = new Map<number, { resolve: (result: NerResult) => void; reject: (error: Error) => void }>();
export interface NerResult { spans: NerSpan[]; skipped: number }

export function detectPeopleLocal(text: string): Promise<NerResult> {
  if (!worker) {
    worker = new Worker(new URL('./ner.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ id: number; spans: NerSpan[]; skipped: number; error?: string }>) => {
      const task = pending.get(event.data.id);
      if (!task) return;
      pending.delete(event.data.id);
      if (event.data.error) task.reject(new Error(`NER local no disponible. Comprueba los archivos del modelo y WASM (consulta README). ${event.data.error}`));
      else task.resolve({ spans: event.data.spans, skipped: event.data.skipped });
    };
    worker.onerror = () => terminateNer('Error al iniciar el motor NER local.');
  }
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, text, base: document.baseURI });
  });
}

export function terminateNer(reason = 'Análisis NER interrumpido.'): void {
  worker?.terminate();
  worker = null;
  for (const task of pending.values()) task.reject(new Error(reason));
  pending.clear();
}
