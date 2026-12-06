let counter = 0;

export function uid(prefix = 'id'): string {
  counter += 1;
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${counter}_${rand}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

export function baseFileName(name: string): string {
  return name.replace(/\.pdf$/i, '').trim() || 'documento';
}

export function downloadPdf(bytes: Uint8Array, filename: string): void {
  // Copiamos a un ArrayBuffer nuevo para satisfacer BlobPart en TS estricto
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Convierte "1-3, 5, 8-6" en índices 0-based únicos y ordenados.
 * Lanza Error con mensaje en español si el rango está fuera de límites o es inválido.
 */
export function parsePageRange(input: string, totalPages: number): number[] {
  const trimmed = input.trim();
  if (!trimmed || trimmed.toLowerCase() === 'todas' || trimmed === '*') {
    return Array.from({ length: totalPages }, (_, i) => i);
  }

  const result = new Set<number>();
  const parts = trimmed.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;

    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      let start = parseInt(rangeMatch[1], 10);
      let end = parseInt(rangeMatch[2], 10);
      if (start > end) [start, end] = [end, start];
      if (start < 1 || end > totalPages) {
        throw new Error(`El rango "${part}" está fuera de 1–${totalPages}.`);
      }
      for (let p = start; p <= end; p++) result.add(p - 1);
      continue;
    }

    if (!/^\d+$/.test(part)) {
      throw new Error(`Rango no válido: "${part}". Usa por ejemplo 1-3, 5.`);
    }
    const page = parseInt(part, 10);
    if (page < 1 || page > totalPages) {
      throw new Error(`La página ${page} no existe (el PDF tiene ${totalPages}).`);
    }
    result.add(page - 1);
  }

  if (result.size === 0) {
    throw new Error('Indica al menos una página válida.');
  }
  return Array.from(result).sort((a, b) => a - b);
}

export const A4_PORTRAIT: [number, number] = [595.28, 841.89];
export const A4_LANDSCAPE: [number, number] = [841.89, 595.28];
