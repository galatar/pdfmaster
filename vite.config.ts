import { existsSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { PAGE_CSP } from './server/policy.mjs';

/**
 * onnxruntime-web referencia su WASM con `new URL(..., import.meta.url)` y Vite lo copia a
 * `assets/` (21 MB). No se usa nunca: el worker del NER fija `wasmPaths` a `ner/wasm/`
 * antes de iniciar el motor. Si algún día faltara esa ruta, la carga fallaría (404) en vez
 * de ir a un CDN, que es lo que queremos.
 */
function omitUnusedOrtWasm(): Plugin {
  return {
    name: 'pdfmaster:omit-unused-ort-wasm',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const file of Object.keys(bundle)) {
        if (/ort-wasm-simd-threaded\.jsep-[\w-]+\.wasm$/.test(file)) delete bundle[file];
      }
    },
  };
}

/**
 * Escribe la prohibición de enviar datos dentro de la propia página. El servidor ya la manda
 * como cabecera; así viaja también con index.html aunque se sirva desde otro sitio.
 */
function lockUploads(): Plugin {
  return {
    name: 'pidefix:lock-uploads',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: PAGE_CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), omitUnusedOrtWasm(), lockUploads()],
  // La página no puede conectarse a nada, ni siquiera para mirar qué hay en el servidor:
  // qué motores opcionales van incluidos se decide al construirla.
  define: {
    __OCR_INCLUDED__: existsSync('public/ocr/lang/spa.traineddata.gz'),
    __NER_INCLUDED__: existsSync('public/ner/models/pdfmaster-ner/onnx/model_quantized.onnx'),
    // El aviso de privacidad cambia: Vercel guarda registro de las visitas (ver vercel.json).
    __HOSTED_ON_VERCEL__: process.env.PIDEFIX_HOST === 'vercel',
  },
  resolve: {
    alias: process.env.VITEST
      ? [
          {
            find: /^pdfjs-dist$/,
            replacement: 'pdfjs-dist/legacy/build/pdf.mjs',
          },
        ]
      : [],
  },
  // Desarrollo solo en este equipo: el servidor de Vite sirve también el código fuente.
  // Para probar desde el móvil: `npm run dev -- --host`.
  server: {
    host: 'localhost',
    port: 5173,
  },
  worker: { format: 'es', plugins: () => [omitUnusedOrtWasm()] },
  build: {
    // Carpeta propia: `dist/` es la de la versión local (rama main).
    outDir: 'dist-online',
    // El polyfill descarga los módulos con fetch(), que aquí está prohibido.
    modulePreload: { polyfill: false },
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/pdfjs-dist')) return 'pdfjs';
          if (id.includes('node_modules/pdf-lib') || id.includes('node_modules/@pdf-lib')) {
            return 'pdflib';
          }
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    testTimeout: 30000,
  },
});
