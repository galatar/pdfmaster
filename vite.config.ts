import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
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
  // La vista previa sí se abre a la red local (solo sirve la app ya construida), para
  // usarla desde otros dispositivos. Sin `allowedHosts: true`: Vite solo acepta localhost
  // y direcciones IP, que es la protección contra DNS rebinding.
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
  worker: { format: 'es' },
  build: {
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
    include: ['src/**/*.test.ts'],
    testTimeout: 30000,
  },
});
