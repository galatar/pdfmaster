# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es Pidefix (antes PDFMaster)

Herramienta web de Galatar para **anonimizar y censurar PDFs, unirlos y organizar sus páginas**, todo dentro del navegador. Repo git propio (`github.com/galatar/pdfmaster`, rama `main`), dentro de la carpeta `galatar/`; el contexto general del proyecto está en `../CLAUDE.md`.

## Regla que no se rompe: todo es local

Ningún archivo, contraseña ni imagen sale del navegador. No hay backend, cuentas, analítica, cookies de seguimiento ni CDNs: cada recurso (worker de PDF.js, motor y modelo del OCR) se sirve desde la propia app. Una dependencia o un cambio que haga una petición a otro dominio rompe la promesa del producto; si hace falta algo así, se pregunta antes.

## Rama `online`

Esta rama es la versión servida desde un servidor a las IP autorizadas. Vive en paralelo a `main` (la versión local) y no se fusiona en ella: los cambios de la app se hacen en `main` y se traen aquí con `git merge main`. Aquí solo se toca lo propio de servirla. Guía completa en `docs/online.md`.

- **La página no puede conectarse a nada**, ni a su propio servidor: `server/policy.mjs` define la CSP (`connect-src 'none'`), que va en la cabecera y en un `<meta>` de `index.html`. Solo los workers del OCR y del NER tienen `connect-src 'self'`, para descargar su modelo. No la relajes para que algo funcione: si un cambio necesita red desde la página, se pregunta antes.
- `src/lib/uploadLock.ts` intenta un envío de prueba al abrir; si el navegador no confirma que lo bloquea, `App.tsx` no monta las herramientas. Es el único archivo que puede usar `fetch` (lo vigila `noNetwork.test.ts`).
- `src/components/PrivacyProof.tsx` — tarjeta, diálogo «Compruébalo tú» y aviso de copia sin protección.
- `server/` — servidor en Node sin dependencias (`app.mjs`, `ip.mjs`, `server.mjs`): solo GET y HEAD de los archivos inventariados al arrancar, sin registro de visitas. `server/allowed-ips.txt` tiene las IP reales y no va a Git (el repo es público).
- `vercel.json` — la misma app en Vercel, sin `server/`: cabeceras iguales a las de `policy.mjs` (lo vigila `server/vercel.test.ts`) e IP en el firewall del proyecto. Se publica con `vercel deploy --prod` desde una copia limpia (un push no publica mientras el proyecto no esté conectado a GitHub). Vercel registra las visitas: el build lleva `PIDEFIX_HOST=vercel` para que la app lo diga.
- PDF.js usa un único worker compartido (`getSharedWorker` en `pdfjs.ts`) para poder seguir trabajando sin red.
- `npm run build` genera `dist-online/` (no `dist/`), `npm run preview` la abre solo en este equipo y `npm start` arranca el servidor de verdad. `npm run dev` no lleva CSP: lo que toque a la carga de recursos se prueba con `npm run preview`.

## Comandos

Node 22 (`.nvmrc`; mínimo 20.19).

```bash
npm install        # también ejecuta scripts/setup-ocr.mjs (postinstall)
npm run dev        # http://localhost:5173
npm test           # Vitest, una pasada (src/**/*.test.ts)
npm run test:watch
npm run build      # tsc --noEmit + vite build → dist-online/
npm run preview    # sirve dist-online/ en http://localhost:4173, solo en este equipo
npm start          # servidor online, para las IP de server/allowed-ips.txt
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
- `src/tools/` — una herramienta por archivo: `AnonymizeTool`, `MergeTool`, `PagesTool`. `ToolId` y `ToolSharedProps` están en `src/types.ts`. Los paneles que se han ido separando viven en `src/components/` (`anonymize/` con un componente por paso de Anonimizar y la barra del visor; `InsertPagesModal`). El estado vive en la herramienta; esos componentes solo pintan y avisan con callbacks. `FullscreenViewer` es la vista previa a pantalla completa (una página, flechas y teclado) que usan Anonimizar, con el `RedactionCanvas` editable, y Páginas, con `PdfPageView`.
- TypeScript tiene activados `noUnusedLocals` y `noUnusedParameters`: el build falla con código sin usar.
- `src/context/PdfLoaderContext.tsx` — carga de PDFs y el diálogo global de contraseña (`usePdfLoader`).
- `src/lib/` — el motor, sin React:
  - `pdfjs.ts` — configura el worker de PDF.js (en Node usa la build `legacy`) y `openPdfjs`, que **siempre abre una copia** del buffer: PDF.js transfiere el `ArrayBuffer` al worker y lo deja inservible para `pdf-lib`.
  - `pdfOperations.ts` — cargar, rasterizar, construir el documento desde `PageItem`s, unir, anonimizar (`anonymizePdf`) y la verificación independiente del resultado (`verifyAnonymized`).
  - `pdfSecurity.ts` — informe de privacidad (`inspectPdf`) y limpieza de metadatos, XMP, anotaciones, formularios, adjuntos, JavaScript y acciones.
  - `pii.ts` — detectores de DNI/NIE, IBAN, tarjetas, correos, teléfonos y términos propios, con validación (letra de control, módulo 97, Luhn). Incluye también las **heurísticas locales de nombres de persona y direcciones postales** (diccionarios de nombres/apellidos y de tipos de vía, forma del dato, etiquetas de contexto y listas de palabras no personales `DOC_WORDS`/`ORG_HEADS`), expuestas como `detectPersonNamesInText` y `detectPostalAddressesInText`; las lanzan las etiquetas de categoría de la herramienta y son siempre propuestas a revisar. Las heurísticas de nombres son deliberadamente conservadoras (diccionario, etiqueta o repetición en la página) para no llenar la lista de falsos positivos. Al tocar estos regex, cuidado con el backtracking catastrófico y con las banderas de `RegExp` (una `g` ausente en un bucle `exec` cuelga la app).
  - `verification.ts` — códigos que llevan al documento original (categoría `csv`): el código seguro de verificación tras su etiqueta («CSV», «Código seguro de verificación», «Cód. de validación»...), también en base64 (`+`, `/`, `=`); las URL de verificación, que se tapan enteras (con palabra clave y un código en la ruta o la consulta, ya descodificada: `%2B` → `+`; de `run.gob.es`; o presentadas por el texto de justo antes, «Dirección de validación», «Puede verificar...»); los números de registro `REGAGE…`, y cualquier otra aparición de un código ya conocido. Conservador: un código sin etiqueta solo se marca si ya se conoce por la etiqueta o por un QR.
  - `qr.ts` — `detectCodesOnPage` renderiza la página a 200 ppp (a 150 no se leían los QR de 1,5 cm de la US) y busca QR (categoría `qr`) y códigos de barras (`barcode`); sirve para códigos de imagen y vectoriales. Para los QR, una pasada barata busca los patrones de esquina 1:1:3:1:1 (en fila y columna) y jsQR solo se lanza sobre recortes a su alrededor; la página completa y las zonas solapadas quedan de reserva, porque jsQR falla si hay dos QR en la imagen. Cada QR leído se borra de la imagen. Su contenido aporta códigos a `verification.ts`.
  - `barcode.ts` — localiza códigos de barras lineales, horizontales o girados, sin descodificarlos: grupos de al menos 15 barras alineadas, de anchuras variadas, con los espacios limpios y mucho más largas que su separación; luego se extiende el grupo hacia los lados por si las barras de los extremos tocan algo. Esas condiciones descartan texto, tablas, cabeceras con texto claro sobre fondo oscuro y cajas negras.
  - En tests, el canvas es el de `@napi-rs/canvas` y los QR de prueba se generan con `qrcode` (solo devDependency).
  - `textGeometry.ts` — índice de texto por página y paso de coincidencias a rectángulos normalizados (también en páginas giradas).
  - `hatch.ts` — relleno «rayado» de las cajas (`color: 'hatch'`): la zona se pinta de blanco y encima van líneas finas a 45° (medidas en puntos, iguales en el visor con `hatchBackground` y al exportar con `drawHatch`). El blanco de debajo es lo que destruye el contenido: no dibujar nunca las líneas directamente sobre el texto.
  - `ocr.ts` — worker de Tesseract perezoso y conversión de bloques OCR al mismo `PageTextIndex`.
  - `detection.ts` — `scanDocument`: el recorrido de detección de todo el documento (QR y códigos de barras, capa de texto, OCR, NER y descarte de lo ya censurado), sin React. El OCR, el NER, el canvas y la búsqueda de códigos gráficos se pueden inyectar, que es como se prueba en Node.
- **Cómo funciona la censura:** las páginas con cajas se renderizan a imagen (150/200/300 DPI) con las cajas quemadas en los píxeles, así el texto de debajo desaparece de verdad. El documento de salida se reconstruye desde cero, sin revisiones incrementales ni objetos huérfanos. El giro por página del visor (`pageRotations`) solo cambia el `/Rotate` de la página exportada; las cajas se guardan siempre en el sistema de la página sin girar y `RedactionCanvas` gira la vista con CSS y traduce los punteros con `unrotate`. Cualquier cambio en `anonymizePdf` tiene que seguir pasando `verifyAnonymized` y los tests de extremo a extremo.

## Tests

`src/lib/*.test.ts` en entorno Node: generan PDFs reales en memoria (fixtures cifrados e incrementales en `src/test-utils/fixtures.ts`) y comprueban píxeles, texto extraíble y metadatos tras anonimizar. Durante los tests, `vite.config.ts` redirige `pdfjs-dist` a su build `legacy`. Antes de dar por bueno un cambio: `npm test` y `npm run build`.
