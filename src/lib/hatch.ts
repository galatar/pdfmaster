/**
 * Relleno «rayado» de las cajas de censura: la zona se pinta de blanco (el contenido de debajo
 * desaparece) y encima se dibujan líneas finas en diagonal, como un tachón ordenado.
 * Las medidas van en puntos PDF para que el visor y la exportación coincidan a cualquier zoom.
 */

/** Distancia entre líneas, medida en perpendicular a ellas. */
export const HATCH_SPACING_PT = 3;
/** Grosor de cada línea. */
export const HATCH_LINE_PT = 0.7;
/** Color de las líneas. */
export const HATCH_COLOR = '#1f1f1f';

/**
 * Pinta el rayado en (x, y, w, h) de un contexto 2D cuya escala es `pxPerPt` píxeles por punto.
 * Líneas de abajo a la izquierda hacia arriba a la derecha («/»).
 */
export function drawHatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  pxPerPt: number,
): void {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.strokeStyle = HATCH_COLOR;
  ctx.lineWidth = Math.max(1, HATCH_LINE_PT * pxPerPt);
  ctx.lineCap = 'butt';
  // A 45°, la separación horizontal entre líneas es la perpendicular por √2
  const step = Math.max(2, HATCH_SPACING_PT * pxPerPt * Math.SQRT2);
  ctx.beginPath();
  for (let sx = x - h; sx < x + w + step; sx += step) {
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + h, y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Fondo CSS equivalente para el visor, con `pxPerPt` píxeles CSS por punto. Las rayas de un
 * degradado van perpendiculares a su dirección: 135deg da rayas «/».
 */
export function hatchBackground(pxPerPt: number): string {
  const period = Math.max(2, HATCH_SPACING_PT * pxPerPt);
  const line = Math.max(0.75, HATCH_LINE_PT * pxPerPt);
  return `repeating-linear-gradient(135deg, ${HATCH_COLOR} 0 ${line}px, #ffffff ${line}px ${period}px)`;
}
