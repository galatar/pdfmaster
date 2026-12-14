import { alignPersonTokens, nerWindows, type NerSpan, type NerToken } from './nerAlignment';

type Classifier = (text: string, options: { ignore_labels: string[] }) => Promise<NerToken[]>;
/** Promesa compartida: dos peticiones seguidas antes de cargar el modelo lo cargan una sola vez. */
let classifierPromise: Promise<Classifier> | null = null;

function loadClassifier(base: string): Promise<Classifier> {
  if (!classifierPromise) {
    classifierPromise = (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.useBrowserCache = false;
      env.localModelPath = new URL('ner/models/', base).href;
      env.backends.onnx.wasm!.wasmPaths = new URL('ner/wasm/', base).href;
      env.backends.onnx.wasm!.numThreads = 1;
      const makePipeline = pipeline as unknown as (task: string, model: string, options: object) => Promise<Classifier>;
      return makePipeline('token-classification', 'pdfmaster-ner', {
        dtype: 'q8', device: 'wasm', local_files_only: true,
      });
    })();
    // Si falla (modelo ausente), la siguiente petición vuelve a intentarlo.
    classifierPromise.catch(() => {
      classifierPromise = null;
    });
  }
  return classifierPromise;
}

self.onmessage = async (event: MessageEvent<{ id: number; text: string; base: string }>) => {
  const { id, text, base } = event.data;
  try {
    const classifier = await loadClassifier(base);
    const spans: NerSpan[] = [];
    let skipped = 0;
    for (const window of nerWindows(text)) {
      if (!window.text.trim()) continue;
      const tokens = await classifier(window.text, { ignore_labels: [] });
      const aligned = alignPersonTokens(window.text, tokens);
      if (!aligned) { skipped++; continue; }
      for (const span of aligned) {
        // Una entidad cortada por el borde se recuperará en la ventana solapada.
        if ((span.start === 0 && window.start > 0) ||
            (span.end === window.text.length && window.start + window.text.length < text.length)) continue;
        const start = span.start + window.start;
        const end = span.end + window.start;
        if (!spans.some((s) => s.start === start && s.end === end)) {
          spans.push({ start, end, text: text.slice(start, end) });
        }
      }
    }
    self.postMessage({ id, spans, skipped });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
