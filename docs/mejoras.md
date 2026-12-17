# Mejoras futuras de Pidefix

Ideas pendientes, sin orden de prioridad. Cuando una se haga, se borra de aquí y queda en el historial de git.

## Editar PDFs

Pidefix anonimiza, une y organiza páginas, pero no deja cambiar el contenido. La idea es añadir edición: corregir o añadir texto, insertar imágenes o firmas, rellenar formularios, anotar.

- Antes de empezar hay que acotar el alcance: editar texto que ya existe en un PDF es difícil (fuentes incrustadas con subconjuntos de glifos), mientras que añadir texto, imágenes o firmas encima es asequible con `pdf-lib`.
- Tiene que seguir siendo 100 % local, como todo lo demás.

Anotado el 17-12-2026.

## Sacar el texto reconocido por el OCR

El OCR ya reconoce el texto de las páginas escaneadas, pero solo se usa para buscar datos personales. La idea es dejar que el usuario se lleve ese texto:

- Copiar o descargar el texto reconocido (por página o del documento entero).
- Opcional: exportar un PDF con capa de texto invisible sobre la imagen, para poder buscar y seleccionar en él.
- Cuidado con la anonimización: lo que se exporte debe salir después de censurar, nunca con el texto de debajo de las cajas.

Punto de partida: `src/lib/ocr.ts` ya convierte los bloques de Tesseract en un `PageTextIndex`.

Anotado el 17-12-2026.

## Agrupar las coincidencias iguales para marcarlas o desmarcarlas de una vez

Hoy la lista de coincidencias pendientes de `DetectionPanel.tsx` tiene una casilla por aparición. Si el mismo nombre o DNI sale veinte veces, hay que marcarlo o desmarcarlo veinte veces; solo existen «Marcar todas» y «Ninguna».

La idea es agrupar por texto (y categoría): una fila por valor, con el número de apariciones y las páginas, y una casilla que marque o desmarque todo el grupo. Desplegando el grupo se siguen viendo las apariciones sueltas para localizarlas o tocarlas una a una (casilla en estado intermedio si el grupo está a medias).

- Decidir cómo normalizar al comparar: mayúsculas, espacios, guiones del DNI o del IBAN.

Anotado el 17-12-2026.
