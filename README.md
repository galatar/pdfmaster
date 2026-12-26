# Pidefix · Privacidad y edición de PDFs 100 % local

> **Estás en la rama `online`:** la versión para servir Pidefix desde un servidor a las IP autorizadas, sin que ningún PDF salga del equipo de cada persona. Cómo montarla y qué garantiza: **[docs/online.md](docs/online.md)**. Para instalar Pidefix en tu propio ordenador, usa la rama [`main`](https://github.com/galatar/pdfmaster/tree/main); la guía de instalación de abajo es la suya.

Herramienta web en español para **anonimizar y censurar PDFs, unir varios PDFs y organizar sus páginas** (añadir, eliminar, rotar, duplicar o reordenar), todo dentro de tu navegador.

> **Privacidad real:** todo el procesamiento ocurre en la memoria de tu navegador (PDF.js, pdf-lib y OCR en WASM). **Ningún archivo, contraseña ni imagen se sube a internet**: no hay backend, cuentas, cookies de seguimiento ni CDNs externos. Instalada en tu equipo, funciona sin conexión.

![Captura de Pidefix](captura-pdfmaster.png)

## Contenido

1. [Qué puedes hacer](#qué-puedes-hacer)
2. [Instalación paso a paso (Windows, macOS y Linux)](#instalación-paso-a-paso-windows-macos-y-linux)
3. [Uso diario y actualizaciones](#uso-diario-y-actualizaciones)
4. [Problemas frecuentes](#problemas-frecuentes)
5. [Atajos de teclado](#atajos-de-teclado)
6. [Buenas prácticas y limitaciones](#buenas-prácticas-y-limitaciones)
7. [Detección de nombres con NER (opcional)](#detección-de-nombres-con-ner-opcional)
8. [Para desarrolladores](#para-desarrolladores)

---

## Qué puedes hacer

### 1. Anonimizar y censurar

**Revisar antes de limpiar.** Un informe de privacidad muestra lo que guarda el original: autor, título, asunto, palabras clave, aplicación creadora, productor, fechas, campos personalizados, XMP, anotaciones, formularios, adjuntos y JavaScript.

**Detectar datos personales.** Marca las categorías que quieres buscar (`Nombres`, `Direcciones`, `DNI / NIE`, `Emails`, `Teléfonos`, `IBAN`, `Tarjetas`) y pulsa **«Analizar tipos marcados»**. Las coincidencias se añaden a una lista de revisión; nada se censura hasta que tú lo marcas.

- **DNI / NIE** con letra de control validada, con o sin puntos y guiones.
- **IBAN** validado con módulo 97 y longitud por país.
- **Tarjetas** validadas con el algoritmo de Luhn.
- **Correos** y **teléfonos** (españoles de 9 cifras e internacionales con `+`).
- **Términos propios** (nombres, empresas…): ignora mayúsculas y tildes (`José` = `jose`), con palabra completa o parcial.
- **Nombres de persona** con heurísticas locales: diccionario de nombres y apellidos frecuentes, forma del dato (2–4 palabras capitalizadas, también en MAYÚSCULAS) y etiquetas de contexto (`Titular:`, `Firmado por:`, `Don`/`Doña`, `Sr.`/`Sra.`…). Descarta encabezados (`DATOS PERSONALES`), organismos y lugares (`Ministerio de Hacienda`, empresas `S.L.`/`S.A.`). Un nombre fuera del diccionario solo se propone si va tras una etiqueta o se repite en la página. Opcionalmente, un [modelo NER local](#detección-de-nombres-con-ner-opcional) añade más propuestas.
- **Direcciones postales**: tipo de vía (`Calle`, `Avda.`, `C/`, `Plaza`…), piso y puerta, código postal con localidad y la línea de lugar y fecha de los documentos oficiales (*«En Sevilla, a 5 de mayo de 2026»*). Cada coincidencia se limita a una línea.

**OCR para PDFs escaneados.** Tesseract.js con el modelo de español servido desde tu propio equipo. Puede actuar solo en las páginas sin texto (recomendado) o en todas.

**Censurar a mano o con ayuda.**

- Cajas negras o blancas dibujadas con ratón o pantalla táctil, opcionalmente con el texto `CENSURADO`.
- Modo *Editar cajas* para moverlas, redimensionarlas, cambiar su color o borrarlas.
- *Vista limpia* para ver el resultado final sin contornos ni resaltados.
- Deshacer y limpieza por página o de todo el documento.

**Censura irreversible.** Las páginas con cajas se convierten en imagen (150, 200 o 300 ppp, JPEG o PNG) con las cajas quemadas en los píxeles: el texto de debajo desaparece de verdad. Las demás páginas conservan su texto seleccionable, salvo que actives *Aplanar todas las páginas*.

**Limpieza profunda.** Se pueden quitar metadatos (`Info` y XMP), anotaciones y formularios. Siempre se eliminan adjuntos, JavaScript, acciones automáticas (`OpenAction` / `AA`) y revisiones anteriores, porque el PDF se reconstruye desde cero.

**Verificación tras exportar.** El PDF generado se vuelve a abrir y se comprueba que no quedan metadatos, anotaciones, formularios, adjuntos, scripts, texto extraíble en las páginas aplanadas ni objetos huérfanos (restos que ya no forman parte del documento pero seguirían dentro del archivo).

**PDFs con contraseña.** La contraseña se pide en local y el resultado sale ya descifrado.

### 2. Unir PDFs

- Combina dos o más PDFs arrastrándolos o seleccionándolos, y ordénalos arrastrando o con subir y bajar.
- Elige páginas de cada archivo con rangos como `1-3, 5` (vacío = todas).
- Elimina los metadatos del PDF unido (activado por defecto).

### 3. Organizar páginas

- Rejilla de miniaturas fluida incluso con documentos largos; doble clic para verlas en grande.
- **Eliminar** páginas, **rotar** 90°, **duplicar** y **reordenar** arrastrando (se mueven todas las seleccionadas).
- **Añadir** páginas de otro PDF (todas o por rango) o **páginas en blanco** (A4, tamaño de la página de referencia o medidas en mm, de 1 a 100 a la vez), al principio, al final, junto a la selección o tras una página concreta con su botón `+`.
- Selección múltiple con clic, `Ctrl/Cmd`+clic, `Mayús`+clic, invertir o por rango (`1-3, 7`).
- Deshacer y rehacer completos.

### Pasar de una herramienta a otra

Tras generar un PDF, **«Seguir trabajando con este PDF»** lo envía a *Anonimizar*, *Organizar páginas* o *Unir con más* sin descargarlo ni volver a subirlo. Cada herramienta conserva su estado al cambiar de pestaña. Los originales nunca se sobrescriben: cada resultado se descarga con un nombre nuevo (`_anonimizado`, `_editado`, `_unido`).

---

## Instalación paso a paso (Windows, macOS y Linux)

Pidefix se instala una vez en tu ordenador y luego se abre en el navegador. No hace falta saber programar: basta con copiar unos comandos en una terminal. Los pasos son los mismos en los tres sistemas; donde cambia algo, se indica.

### Paso 1. Instala Node.js

Node.js es el programa que prepara y sirve la aplicación en tu equipo. Necesitas la versión **22 LTS** (vale cualquiera desde la 20.19).

- **Windows y macOS:** descarga el instalador «LTS» de <https://nodejs.org/es/download> y sigue el asistente con las opciones por defecto.
- **Linux:** instálalo con `nvm` siguiendo <https://github.com/nvm-sh/nvm#installing-and-updating> y después ejecuta `nvm install 22`. Algunas distribuciones traen versiones antiguas en sus paquetes; si usas el de la tuya, comprueba la versión.

Para comprobarlo, abre una terminal **nueva** (ver paso 3) y escribe:

```bash
node -v
```

Debe salir `v22…` (o una versión 20.19 o superior).

### Paso 2. Descarga Pidefix

- **Sin Git (lo más sencillo):** entra en <https://github.com/galatar/pdfmaster>, pulsa el botón verde **Code** y después **Download ZIP**. Descomprímelo en una carpeta fácil de encontrar, por ejemplo `Documentos/pdfmaster`.
- **Con Git:** `git clone https://github.com/galatar/pdfmaster.git`

> **Atajo en Windows:** con Node.js instalado, puedes saltarte los pasos 3 a 7. Haz doble clic en **`Abrir Pidefix.bat`** dentro de la carpeta: instala, prepara y abre la aplicación él solo. El modelo de nombres (paso 5) se descarga aparte desde la terminal, cuando quieras; la próxima vez que abras el lanzador, preparará la app de nuevo para incluirlo.

### Paso 3. Abre una terminal dentro de la carpeta

- **Windows:** abre la carpeta `pdfmaster` en el Explorador, haz clic derecho en un hueco vacío y elige **Abrir en Terminal**. En Windows 10, si no aparece, escribe `cmd` en la barra de direcciones del Explorador y pulsa Intro.
- **macOS:** abre **Terminal** (Aplicaciones › Utilidades), escribe `cd ` (con un espacio al final), arrastra la carpeta `pdfmaster` a la ventana y pulsa Intro.
- **Linux:** en la mayoría de gestores de archivos, clic derecho dentro de la carpeta › **Abrir en una terminal**.

Los comandos siguientes se escriben en esa terminal, uno a uno, pulsando Intro después de cada uno.

### Paso 4. Instala las dependencias

```bash
npm install
```

Tarda uno o dos minutos y necesita conexión a internet. Prepara también el OCR en español (unos 22 MB).

### Paso 5 (opcional). Descarga el modelo de detección de nombres

Solo si quieres usar el interruptor **«PRO · NER local para nombres»** ([qué es](#detección-de-nombres-con-ner-opcional)). Descarga unos 135 MB de Hugging Face y comprueba que el archivo es el correcto:

```bash
npm run download:ner
```

Si se corta a mitad, vuelve a ejecutarlo: empieza de nuevo. Puedes dejarlo para más adelante; en ese caso, repite después el paso 6.

### Paso 6. Prepara la aplicación

```bash
npm run build
```

### Paso 7. Ábrela

```bash
npm run preview
```

Abre **<http://localhost:4173>** en tu navegador (Chrome/Edge 110+, Firefox 115+ o Safari 16.4+). La aplicación funciona mientras la terminal siga abierta; para pararla, pulsa `Ctrl + C` o cierra la terminal.

---

## Uso diario y actualizaciones

**En Windows, con doble clic.** Abre **`Abrir Pidefix.bat`**, en la carpeta de Pidefix: arranca la aplicación y la abre en tu navegador. Si falta algo, lo hace él antes: la primera vez instala las dependencias y prepara la app (pasos 4 y 6), y tras una actualización vuelve a hacerlo solo. Deja abierta la ventana negra mientras la uses y ciérrala para salir. Para tenerlo más a mano, clic derecho en el archivo › **Mostrar más opciones › Enviar a › Escritorio (crear acceso directo)**.

> La primera vez, Windows puede preguntar si permites a Node.js usar la red. Basta con *Redes privadas*; es lo que deja abrir Pidefix desde el móvil en la misma wifi. Si lo deniegas, en este ordenador sigue funcionando igual.

**En cualquier sistema, desde la terminal**, abre una terminal en la carpeta ([paso 3](#paso-3-abre-una-terminal-dentro-de-la-carpeta)), ejecuta `npm run preview` y entra en <http://localhost:4173>. No necesita conexión a internet.

**Para actualizar a una versión nueva:**

1. Descarga de nuevo el ZIP y sustituye la carpeta, o ejecuta `git pull` si usaste Git. Si tenías el modelo de nombres, copia antes `public/ner/models/` de la carpeta antigua a la nueva para no volver a descargarlo.
2. Repite los pasos 4 y 6 (`npm install` y `npm run build`).

---

## Problemas frecuentes

- **Error *Failed to resolve import* o *Cannot find module* tras actualizar:** falta instalar dependencias nuevas. Ejecuta `npm install` y vuelve a intentarlo.
- **«node» o «npm» no se reconoce como un comando:** cierra la terminal y abre una nueva después de instalar Node.js. En Windows, si sigue fallando, reinicia el ordenador.
- **Windows: «la ejecución de scripts está deshabilitada en este sistema»** (PowerShell): usa la terminal clásica escribiendo `cmd` en la barra de direcciones del Explorador, o ejecuta una vez `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` y confirma.
- **No funciona al abrir `dist/index.html` con doble clic:** es normal. Los navegadores bloquean los *Web Workers* (PDF.js y OCR) en archivos abiertos con `file://`. Ábrela siempre con `npm run preview`.
- **El puerto 4173 está ocupado:** la terminal indicará otra dirección (por ejemplo `http://localhost:4174`); usa esa.
- **Aparece el aviso «El NER local falló»:** falta el modelo o quedó a medias. Ejecuta `npm run download:ner` y después `npm run build`.

> `npm run preview` también deja la aplicación accesible desde otros dispositivos de tu red local (por ejemplo, el móvil en la misma wifi). Cada dispositivo procesa los PDFs en su propio navegador: ningún archivo pasa por tu ordenador ni por internet.

---

## Atajos de teclado

| Contexto                         | Atajo                                   | Acción                                |
| -------------------------------- | --------------------------------------- | ------------------------------------- |
| Organizar páginas                | `Ctrl/Cmd + A`                          | Seleccionar todas las páginas         |
| Organizar páginas                | `Ctrl/Cmd + Z` / `Ctrl/Cmd + Mayús + Z` | Deshacer / rehacer                    |
| Organizar páginas                | `Supr` / `Retroceso`                    | Eliminar páginas seleccionadas        |
| Organizar páginas                | `Esc`                                   | Quitar selección                      |
| Organizar páginas                | Doble clic en miniatura                 | Vista previa grande                   |
| Anonimizar (modo *Editar cajas*) | `Supr` / `Retroceso`                    | Borrar caja seleccionada              |
| Anonimizar (modo *Editar cajas*) | Flechas (`Mayús` = 10 px)               | Mover caja seleccionada con precisión |

---

## Buenas prácticas y limitaciones

- **Revisa siempre el resultado** con *Vista limpia* antes de compartirlo. Ningún detector es infalible: firmas manuscritas, fotos, sellos, logotipos o texto muy deteriorado pueden necesitar cajas manuales.
- En documentos escaneados, el OCR puede confundir caracteres (`0`/`O`, `1`/`I`). En modo OCR se aplican reglas tolerantes para no perder candidatos, pero conviene confirmar las coincidencias antes de censurar.
- Las páginas censuradas (y todas, si activas *Aplanar todas las páginas*) pasan a ser imagen: su texto deja de poder seleccionarse o buscarse. Es el precio de que lo censurado no se pueda recuperar.
- Los PDFs con contraseña se reconstruyen como imagen una vez descifrados por PDF.js, porque `pdf-lib` no descifra el contenido por sí mismo.

---

## Detección de nombres con NER (opcional)

El interruptor **«PRO · NER local para nombres»** complementa las heurísticas con
[DistilBERT NER multilingüe de Davlan](https://huggingface.co/Davlan/distilbert-base-multilingual-cased-ner-hrl),
convertido a ONNX cuantizado por [Xenova](https://huggingface.co/Xenova/distilbert-base-multilingual-cased-ner-hrl)
(revisión `c2a4dbf593c57f47004c5bc2d3770d311aee9c43`, licencia del modelo original AFL-3.0).
Incluye español y se ejecuta en un Web Worker mediante WASM, sobre el texto del PDF y el del OCR
si está activado. Está desactivado por defecto.

**Qué esperar.** Solo propone **personas**; direcciones y demás tipos siguen con las reglas
habituales. El modelo se entrenó con noticias, no con todo tipo de PDFs: puede omitir nombres o
proponer datos incorrectos. El análisis puede ser lento y consumir memoria. Si un fragmento no se
puede alinear con seguridad con el texto, se avisa y se omite, y hay que revisarlo a mano. Ningún
detector sustituye la revisión humana.

**Instalación del modelo.** Los pesos (~135 MB) no están en Git: se instalan con
`npm run download:ner` ([paso 5](#paso-5-opcional-descarga-el-modelo-de-detección-de-nombres)),
que no envía PDFs ni texto del usuario y comprueba el SHA-256 del ONNX. Después hay que repetir
`npm run build` para incluirlos en `dist/`. Si se activa sin el modelo o el NER falla, se
desactiva para ese análisis y se avisa; las heurísticas siguen buscando en todas las páginas.

**Sin acceso a Hugging Face.** Copia desde otra máquina los archivos de esa revisión a
`public/ner/models/pdfmaster-ner/`: `config.json`, `tokenizer.json`, `tokenizer_config.json`,
`special_tokens_map.json` y `onnx/model_quantized.onnx`. El motor WASM se copia a
`public/ner/wasm/` con `npm install` o `npm run setup:ner`.

**Privacidad.** El modelo y el motor solo se cargan desde el servidor de la propia aplicación:
no hay CDN ni descargas automáticas. Para garantizar el uso sin conexión, sirve `dist/` desde tu
equipo; abrir una web remota y desconectar después no asegura que el navegador haya guardado los
recursos que se cargan bajo demanda.

---

## Para desarrolladores

### Comandos

```bash
nvm use          # versión de .nvmrc (Node 22)
npm install      # también copia los recursos de OCR y NER (postinstall)
npm run dev      # http://localhost:5173, con recarga en caliente (solo este equipo;
                 # para abrirlo a la red local: npm run dev -- --host)
npm test         # tests con Vitest
npm run build    # comprobación estricta de TypeScript + build de Vite
```

`npm install` ejecuta `scripts/setup-ocr.mjs` y `scripts/setup-ner.mjs`, que copian a
`public/ocr/` y `public/ner/wasm/` los recursos locales (carpetas ignoradas en Git). Si las
borras, regénéralas con `npm run setup:ocr` y `npm run setup:ner`. Para servir `dist/` con otro
servidor estático: `python3 -m http.server 8080 --directory dist` (en Windows, `python`).

### Tests

Los tests generan PDFs reales en memoria y comprueban:

- Validadores de DNI/NIE, IBAN, tarjetas, teléfonos, correos y términos con tildes, y las reglas tolerantes a errores de OCR (`Z`→`7`, `@`→`O`) sin cruzar saltos de línea.
- Localización geométrica exacta en páginas normales y giradas 90°, y cobertura de las cajas del OCR.
- Alineación del NER con el texto: offsets UTF-16, entidades consecutivas, textos largos y rechazo de tokens que no encajan.
- Unir, rangos, eliminar, insertar entre orígenes, páginas en blanco, duplicados y rotaciones.
- Anonimización de extremo a extremo con renderizado real: píxeles negros en las zonas censuradas, contenido intacto en el resto, ningún texto extraíble en páginas aplanadas y borrado de metadatos, XMP, comentarios, formularios, adjuntos, JavaScript e historial incremental. Los datos se buscan también dentro de los flujos descomprimidos, y la verificación detecta objetos huérfanos.
- PDFs cifrados: petición de contraseña, rechazo de la incorrecta y reconstrucción descifrada.

### Estructura

```
src/
├── components/        # UI reutilizable, visor de censura, miniaturas, informes
├── context/           # Carga de PDFs y diálogo global de contraseña
├── lib/               # Motor sin React: PDF (pdf-lib + PDF.js), seguridad, geometría, PII, OCR y NER
├── test-utils/        # Generadores de fixtures cifrados e incrementales
├── tools/             # AnonymizeTool, MergeTool y PagesTool
├── App.tsx            # Navegación y flujo entre herramientas
└── main.tsx
scripts/
├── setup-ocr.mjs      # Copia local de los recursos OCR tras npm install
├── setup-ner.mjs      # Copia local del motor WASM del NER tras npm install
└── download-ner.mjs   # Descarga explícita de los pesos del NER (npm run download:ner)
```
