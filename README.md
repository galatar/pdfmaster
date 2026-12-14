# PDFMaster · Privacidad y edición de PDFs 100% local

Herramienta web en español para **anonimizar y censurar PDFs, unir varios PDFs y añadir, eliminar, rotar, duplicar o reordenar páginas** directamente en tu navegador.

> **Privacidad real:** todo el procesamiento ocurre en la memoria de tu navegador (PDF.js + pdf-lib + OCR WASM local). **Ningún archivo, contraseña ni imagen se sube a internet**: no hay backend, cuentas, cookies de seguimiento ni llamadas a CDNs externos. Para trabajar sin conexión, sirve todos los recursos desde un servidor local; no se necesita ninguna conexión externa durante el uso.

---

## Funciones incluidas

### 1. Anonimizar y censurar PDF

- **Informe de privacidad del original:** muestra autor, título, asunto, palabras clave, aplicación creadora, productor, fechas, campos personalizados, XMP, anotaciones, campos de formulario, adjuntos y JavaScript antes de limpiar nada.

- **Limpieza profunda configurable:**

  - Metadatos estándar y personalizados (`Info`) y metadatos **XMP**.

  - Comentarios, notas, resaltados y enlaces (anotaciones).

  - Campos de formulario (`AcroForm`) y los valores rellenados.

  - **Siempre eliminados:** archivos adjuntos, JavaScript, acciones automáticas (`OpenAction` / `AA`) y **revisiones anteriores** guardadas de forma incremental (el PDF se reconstruye desde cero en un documento nuevo, sin objetos huérfanos).

- **Detección automática de datos personales:**

  - **Etiquetas de categoría** (`Nombres`, `Direcciones`, `DNI / NIE`, `Emails`, `Teléfonos`, `IBAN`, `Tarjetas`) para marcar qué buscar; el botón **«Analizar tipos marcados»** recorre todo el documento y añade las coincidencias a la lista de revisión (no censura nada por sí solo) para que marques solo lo que quieras ocultar.

  - **Nombres de personas** con heurísticas locales: diccionario de nombres y apellidos frecuentes en español, forma del dato (2–4 palabras capitalizadas, también en documentos escritos en MAYÚSCULAS) y etiquetas de contexto (`Titular:`, `Firmado por:`, `Nombre y apellidos`, `Don`/`Doña`, `Sr.`/`Sra.`…), siempre dentro de la misma línea. Descarta encabezados y palabras de estructura documental (`DATOS PERSONALES`, `Secretaría General`, `Gestión Tributaria`, ordinales como `Quinta`), entidades y lugares (`Ministerio de Hacienda`, `Universidad de Salamanca`, `Centro de Salud …`, empresas con sufijo `S.L.`/`S.A.`) y nombres de edificios o urbanizaciones sin número. Un nombre que no está en el diccionario solo se propone si va tras una etiqueta (`Contacto: …`) o si se repite en la página.

  - **Direcciones postales**: tipo de vía (`Calle`, `Avda.`, `C/`, `Plaza`, `Camino`, `Polígono`…), piso/puerta, **código postal** con localidad, y la línea «lugar y fecha» de los documentos oficiales (*«En Sevilla, a 5 de mayo de 2026»*). Cada coincidencia se limita a una sola línea y las palabras sueltas de edificio/urbanización exigen número o C.P., para no arrastrar párrafos completos.

  - **DNI / NIE** españoles validando la letra de control (`TRWAGMYFPDXBNJZSQVHLCKE`), con o sin puntos/guiones.

  - **IBAN** validado con módulo 97 y longitud por país.

  - **Tarjetas** de crédito/débito validadas con el algoritmo de Luhn.

  - **Correos electrónicos** y **teléfonos** (españoles de 9 dígitos e internacionales con prefijo `+`).

  - **Nombres, apellidos, empresa o cualquier término propio**: ignora mayúsculas y tildes (`José` = `jose`), con opción de palabra completa o parcial.

- **OCR local en español para PDFs escaneados:** utiliza Tesseract.js (WASM) con el modelo `spa` servido desde tu propio equipo (`public/ocr`), sin enviar imágenes a ningún servicio externo. Puede ejecutarse solo en páginas sin capa de texto (recomendado) o en todas.

- **Censura visual manual y asistida:**

  - Dibuja cajas negras o blancas con ratón o pantalla táctil.

  - Modo *Editar cajas* para moverlas, redimensionarlas desde la esquina, cambiar su color o borrarlas (`Supr`, flechas para ajuste fino).

  - Opción de escribir `CENSURADO` dentro de las cajas negras.

  - *Vista limpia* para comprobar el resultado final sin contornos ni resaltados.

  - Historial de deshacer y limpieza por página o global.

- **Censura irreversible (no es un simple rectángulo dibujado encima):** las páginas que contienen cajas se renderizan a alta resolución (150 / 200 / 300 DPI, JPEG o PNG) quemando las cajas en los píxeles. El texto y los vectores ocultos debajo **se destruyen** y no pueden copiarse ni recuperarse. Las páginas sin censuras conservan su texto vectorial seleccionable (salvo que actives *Aplanar todas las páginas*).

- **Verificación independiente tras exportar:** el PDF generado se vuelve a abrir y analizar automáticamente para confirmar que no quedan metadatos, anotaciones, formularios, adjuntos, scripts ni texto extraíble en las páginas aplanadas.

- **PDFs protegidos con contraseña:** pide la contraseña localmente, rechaza contraseñas incorrectas y reconstruye el documento ya descifrado (el resultado no pide contraseña).

### 2. Unir PDFs

- Combina dos o más PDFs arrastrándolos o seleccionándolos.

- Reordena los archivos arrastrando o con los botones subir/bajar.

- Selección opcional de páginas por archivo con rangos como `1-3, 5` (vacío = todas).

- Opción de eliminar metadatos en el PDF unido (activada por defecto).

### 3. Añadir o eliminar páginas

- Rejilla visual de miniaturas con carga perezosa y caché (fluida incluso con documentos largos).

- **Eliminar** una o varias páginas (protege contra dejar el PDF vacío).

- **Añadir páginas de otro PDF** (todas o por rango) o **páginas en blanco** (A4 vertical/horizontal, tamaño de la página de referencia o medidas personalizadas en mm, de 1 a 100 a la vez).

- **Insertar donde quieras:** al principio, al final, antes/después de la selección o justo detrás de una página concreta con su botón `+`.

- **Rotar** 90° izquierda/derecha, **duplicar** y **reordenar** arrastrando (si arrastras una página seleccionada, se mueven todas las seleccionadas).

- Selección múltiple: clic, `Ctrl/Cmd`+clic, `Mayús`+clic, invertir o por rango (`1-3, 7`).

- **Deshacer / rehacer** completo y vista previa ampliada con doble clic.

### Flujo entre herramientas

Después de generar cualquier PDF puedes pulsar **«Seguir trabajando con este PDF»** para enviarlo directamente a *Anonimizar*, *Organizar páginas* o *Unir con más* sin tener que guardarlo y volver a subirlo. Además, las tres herramientas conservan su estado al cambiar de pestaña.

---

## Cómo usarla en tu navegador local

### Requisitos

- **Node.js 20.19+** (recomendado **Node 22 LTS**; el repo incluye `.nvmrc`: `nvm use`).

- Un navegador moderno (Chrome/Edge 110+, Firefox 115+ o Safari 16.4+).

### Puesta en marcha (desarrollo)

```bash
npm install
npm run dev
```

Abre **<http://localhost:5173>** en tu navegador.

> `npm install` ejecuta automáticamente `scripts/setup-ocr.mjs` (`postinstall`), que copia el worker, el núcleo WASM y el modelo de español a `public/ocr/` (carpeta ignorada en Git, ~22 MB en disco) para que el OCR funcione sin conexión. Si borras esa carpeta, regenérala con `npm run setup:ocr`.

### PRO: NER local opcional para nombres

El interruptor **«PRO · NER local para nombres»** complementa las heurísticas con
[DistilBERT NER multilingüe de Davlan](https://huggingface.co/Davlan/distilbert-base-multilingual-cased-ner-hrl),
convertido a ONNX cuantizado por [Xenova](https://huggingface.co/Xenova/distilbert-base-multilingual-cased-ner-hrl)
(revisión `c2a4dbf593c57f47004c5bc2d3770d311aee9c43`, licencia del modelo original AFL-3.0).
Incluye español y se ejecuta en un Web Worker mediante WASM, sobre el texto del PDF y el OCR
si está activado. Solo aporta propuestas de **personas**; las direcciones y los demás tipos
siguen usando las reglas habituales. El modelo fue entrenado con noticias, no con todo tipo de
PDFs: puede omitir nombres o proponer datos incorrectos. Revisa visualmente todo el documento.

Los pesos (~135 MB) **no están en Git**. Para incorporarlos a tu instalación, ejecuta una vez,
con conexión y antes de construir la aplicación:

```bash
npm install
npm run download:ner  # descarga pública de Hugging Face y comprueba el SHA-256 del ONNX
npm run build
npm run preview
```

El comando de descarga no envía PDFs ni texto del usuario. Si no tienes acceso a Hugging Face,
puedes copiar desde otra máquina los archivos de esa revisión a
`public/ner/models/pdfmaster-ner/`: `config.json`, `tokenizer.json`, `tokenizer_config.json`,
`special_tokens_map.json` y `onnx/model_quantized.onnx`. Los binarios de ejecución se copian a
`public/ner/wasm/` con `npm install` o `npm run setup:ner`. Vuelve a ejecutar `npm run build`
tras añadir los pesos para incluirlos en `dist/`. El NER está desactivado por defecto; si se activa
sin recursos, el análisis informa del error y conserva las coincidencias anteriores.

Durante el uso, el modelo y el motor solo se cargan desde el servidor de la propia aplicación:
no hay CDN ni descarga automática de modelos. Para garantizar uso sin conexión, sirve `dist/`
**localmente** con todos los recursos; simplemente abrir una web remota y desconectar después
no garantiza que el navegador haya guardado los recursos cargados bajo demanda. El análisis puede
ser lento y consumir memoria. Si algún fragmento no se puede alinear con seguridad, se avisa y
se omite del NER; hay que revisarlo manualmente. Ningún detector sustituye la revisión humana.

### Versión de producción (recomendada para uso habitual)

```bash
npm run build
npm run preview
```

Abre **<http://localhost:4173>**.

También puedes servir la carpeta `dist/` generada con cualquier servidor estático local, por ejemplo:

```bash
python3 -m http.server 8080 --directory dist
# abre http://localhost:8080
```

> **Importante:** sirve la aplicación por `http://localhost` en lugar de abrir `dist/index.html` con doble clic (`file://`), ya que los navegadores bloquean los *Web Workers* (PDF.js y OCR) bajo `file://` por seguridad. Si sirves `dist/` desde tu propio equipo, toda la edición puede funcionar sin conexión externa.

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

## Pruebas y calidad

```bash
npm test        # 24 tests unitarios y de integración con Vitest
npm run build   # Comprobación estricta de TypeScript + build de Vite
```

La batería de tests genera PDFs reales en memoria y comprueba:

- Validadores de DNI/NIE, IBAN (módulo 97), tarjetas (Luhn), teléfonos, emails y términos con tildes.

- Reglas tolerantes a errores típicos de OCR (`Z`→`7`, `@`→`O`) sin cruzar saltos de línea.

- Localización geométrica exacta en páginas normales y rotadas 90°, y cobertura completa de los *bounding boxes* OCR.

- Unión de documentos, rangos, eliminación, inserción entre orígenes, páginas en blanco, duplicados independientes y rotaciones.

- Anonimización de extremo a extremo con renderizado real en canvas: comprobación de píxeles negros opacos en las zonas censuradas, conservación del contenido no censurado, ausencia de texto extraíble en páginas aplanadas y borrado de metadatos, XMP, comentarios, formularios, adjuntos, JavaScript e historial incremental.

- PDFs cifrados (Standard Security Handler R=3): petición de contraseña, rechazo de contraseña errónea y reconstrucción descifrada.

---

## Buenas prácticas y limitaciones conocidas

- **Revisa siempre visualmente el resultado** con *Vista limpia* antes de compartirlo. Ningún detector automático es infalible: firmas manuscritas, fotografías de personas, sellos, logotipos o texto muy deteriorado pueden requerir cajas manuales.

- En documentos escaneados, el OCR puede confundir caracteres (por ejemplo `0`/`O` o `1`/`I`). En modo OCR se aplican reglas tolerantes para no pasar por alto candidatos, pero conviene confirmar las coincidencias marcadas antes de censurar.

- Las páginas con cajas de censura (y todas si activas *Aplanar todas las páginas*) se convierten en imagen: su texto deja de ser seleccionable ni buscable, a cambio de garantizar que lo censurado no pueda recuperarse. El resto de páginas conserva su texto vectorial.

- Los PDFs cifrados con contraseña se procesan reconstruyendo sus páginas a imagen una vez descifrados por PDF.js, ya que `pdf-lib` no descifra corrientes de contenido por sí mismo.

- Los archivos originales **nunca se sobrescriben**: cada operación genera un PDF nuevo que se descarga con un nombre distinto (`_anonimizado`, `_editado`, `_unido`).

## Estructura del proyecto

```
src/
├── components/        # UI reutilizable, visor interactivo de censura, miniaturas, informes
├── context/           # Carga segura de PDFs y diálogo global de contraseña
├── lib/               # Motor PDF (pdf-lib + PDF.js), seguridad, geometría, PII y OCR local
├── test-utils/        # Generadores autocontenidos de fixtures cifrados e incrementales
├── tools/             # AnonymizeTool, MergeTool y PagesTool
├── App.tsx            # Navegación y flujo entre herramientas
└── main.tsx
scripts/
└── setup-ocr.mjs      # Copia local de recursos OCR tras npm install
```

<br />

![1.00](captura-pdfmaster.png)

