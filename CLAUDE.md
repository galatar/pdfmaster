# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es PDFMaster

Herramienta web de Galatar para **anonimizar y censurar PDFs, unirlos y organizar sus páginas**, todo dentro del navegador. Repo git propio (`github.com/galatar/pdfmaster`, rama `main`), dentro de la carpeta `galatar/`; el contexto general del proyecto está en `../CLAUDE.md`.

## Regla que no se rompe: todo es local

Ningún archivo, contraseña ni imagen sale del navegador. No hay backend, cuentas, analítica, cookies de seguimiento ni CDNs: cada recurso (worker de PDF.js, motor y modelo del OCR) se sirve desde la propia app. Una dependencia o un cambio que haga una petición a otro dominio rompe la promesa del producto; si hace falta algo así, se pregunta antes.

## Comandos

Node 22 (`.nvmrc`; mínimo 20.19).

```bash
npm install        # también ejecuta scripts/setup-ocr.mjs (postinstall)
npm run dev        # http://localhost:5173
npm test           # Vitest, una pasada (src/**/*.test.ts)
npm run test:watch
npm run build      # tsc --noEmit + vite build → dist/
npm run preview    # sirve dist/ en http://localhost:4173
npm run setup:ocr  # regenera public/ocr/ si se borra
```

Un solo test: `npx vitest run src/lib/pii.test.ts` (o `-t "nombre del test"`).

`public/ocr/` (worker, núcleo WASM y modelo `spa` de Tesseract, unos 22 MB) **no está en git**: lo genera `setup-ocr.mjs` al instalar. Sin esa carpeta el OCR se desactiva solo (`checkOcrAvailability`). La app hay que servirla por `http://localhost`, nunca con `file://`, porque los navegadores bloquean ahí los Web Workers.

## Stack y convenciones

- Vite 7 + React 19 + TypeScript estricto + Tailwind 4 (plugin de Vite, sin `tailwind.config`). Iconos de `lucide-react`.
- PDF.js (`pdfjs-dist`, versión fijada) para leer, renderizar y extraer texto; `pdf-lib` para construir los PDF de salida; `tesseract.js` (versión fijada) para el OCR.
- **Idioma:** interfaz, mensajes de error y comentarios en español; identificadores en inglés (`anonymizePdf`, `MergeTool`). Esto se aparta de la regla general de Galatar: en este repo se mantiene el inglés en el código para no mezclar.
- `base: './'` en Vite: las rutas de recursos son relativas para que `dist/` funcione servido desde cualquier carpeta.
- `onnxruntime-node` y `sharp` (dependencias de transformers.js que solo sirven en Node) se sustituyen por los paquetes vacíos de `stubs/` mediante `overrides`. `onnxruntime-common` va fijado a la versión que usa `onnxruntime-web`: al actualizar transformers.js, revisa las dos cosas.

## Arquitectura

- `src/App.tsx` — cabecera, pestañas y el flujo entre herramientas: «Seguir trabajando con este PDF» pasa los bytes a otra herramienta con `handleSendTo` sin descargar ni volver a subir. Las tres herramientas siguen montadas para no perder su estado al cambiar de pestaña.
- `src/tools/` — una herramienta por archivo: `AnonymizeTool`, `MergeTool`, `PagesTool`. `ToolId` y `ToolSharedProps` están en `src/types.ts`. Los paneles que se han ido separando viven en `src/components/` (`anonymize/` con un componente por paso de Anonimizar y la barra del visor; `InsertPagesModal`). El estado vive en la herramienta; esos componentes solo pintan y avisan con callbacks.
- TypeScript tiene activados `noUnusedLocals` y `noUnusedParameters`: el build falla con código sin usar.
- `src/context/PdfLoaderContext.tsx` — carga de PDFs y el diálogo global de contraseña (`usePdfLoader`).
- `src/lib/` — el motor, sin React:
  - `pdfjs.ts` — configura el worker de PDF.js (en Node usa la build `legacy`) y `openPdfjs`, que **siempre abre una copia** del buffer: PDF.js transfiere el `ArrayBuffer` al worker y lo deja inservible para `pdf-lib`.
  - `pdfOperations.ts` — cargar, rasterizar, construir el documento desde `PageItem`s, unir, anonimizar (`anonymizePdf`) y la verificación independiente del resultado (`verifyAnonymized`).
  - `pdfSecurity.ts` — informe de privacidad (`inspectPdf`) y limpieza de metadatos, XMP, anotaciones, formularios, adjuntos, JavaScript y acciones.
  - `pii.ts` — detectores de DNI/NIE, IBAN, tarjetas, correos, teléfonos y términos propios, con validación (letra de control, módulo 97, Luhn). Incluye también las **heurísticas locales de nombres de persona y direcciones postales** (diccionarios de nombres/apellidos y de tipos de vía, forma del dato, etiquetas de contexto y listas de palabras no personales `DOC_WORDS`/`ORG_HEADS`), expuestas como `detectPersonNamesInText` y `detectPostalAddressesInText`; las lanzan las etiquetas de categoría de la herramienta y son siempre propuestas a revisar. Las heurísticas de nombres son deliberadamente conservadoras (diccionario, etiqueta o repetición en la página) para no llenar la lista de falsos positivos. Al tocar estos regex, cuidado con el backtracking catastrófico y con las banderas de `RegExp` (una `g` ausente en un bucle `exec` cuelga la app).
  - `textGeometry.ts` — índice de texto por página y paso de coincidencias a rectángulos normalizados (también en páginas giradas).
  - `ocr.ts` — worker de Tesseract perezoso y conversión de bloques OCR al mismo `PageTextIndex`.
  - `detection.ts` — `scanDocument`: el recorrido de detección de todo el documento (capa de texto, OCR, NER y descarte de lo ya censurado), sin React. El OCR y el NER se pueden inyectar, que es como se prueba en Node.
- **Cómo funciona la censura:** las páginas con cajas se renderizan a imagen (150/200/300 DPI) con las cajas quemadas en los píxeles, así el texto de debajo desaparece de verdad. El documento de salida se reconstruye desde cero, sin revisiones incrementales ni objetos huérfanos. Cualquier cambio en `anonymizePdf` tiene que seguir pasando `verifyAnonymized` y los tests de extremo a extremo.

## Tests

`src/lib/*.test.ts` en entorno Node: generan PDFs reales en memoria (fixtures cifrados e incrementales en `src/test-utils/fixtures.ts`) y comprueban píxeles, texto extraíble y metadatos tras anonimizar. Durante los tests, `vite.config.ts` redirige `pdfjs-dist` a su build `legacy`. Antes de dar por bueno un cambio: `npm test` y `npm run build`.
