/** El pipeline de Transformers.js v3 no proporciona offsets. Solo aceptamos una
 * alineación exacta y completa: nunca localizamos una entidad mediante indexOf. */
export interface NerToken { entity: string; word: string; index: number; score: number }
export interface NerSpan { start: number; end: number; text: string }

export function alignPersonTokens(text: string, tokens: NerToken[]): NerSpan[] | null {
  let cursor = 0;
  let previousIndex = 0;
  const aligned: Array<NerToken & { start: number; end: number }> = [];
  for (const token of tokens) {
    // Los tokens especiales se omiten, pero una discontinuidad intermedia puede
    // ser un [UNK] omitido: no adivinar su longitud ni desplazar las cajas.
    if (token.index !== previousIndex + 1) return null;
    previousIndex = token.index;
    while (cursor < text.length && /\s/u.test(text[cursor])) cursor++;
    const surface = token.word.replace(/^##/, '');
    if (!surface || !text.startsWith(surface, cursor)) return null;
    aligned.push({ ...token, start: cursor, end: cursor + surface.length });
    cursor += surface.length;
  }
  if (text.slice(cursor).trim()) return null;
  const found: NerSpan[] = [];
  let active: NerSpan | null = null;
  for (const token of aligned) {
    const person = /^(?:B|I)-PER$/i.test(token.entity);
    const extend = person && /^I-/i.test(token.entity) && active && /^\s*$/u.test(text.slice(active.end, token.start));
    if (extend && active) {
      active.end = token.end;
      active.text = text.slice(active.start, active.end);
    } else {
      if (active) found.push(active);
      active = person ? { start: token.start, end: token.end, text: text.slice(token.start, token.end) } : null;
    }
  }
  if (active) found.push(active);
  return found;
}

/** Ventanas cortas con solapamiento; limita la entrada sin truncado silencioso. */
export function nerWindows(text: string): Array<{ start: number; text: string }> {
  const windows: Array<{ start: number; text: string }> = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + 200, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(' ', end);
      if (boundary > start + 100) end = boundary;
      // No cortar un par sustituto UTF-16.
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    windows.push({ start, text: text.slice(start, end) });
    if (end === text.length) break;
    let next = end - 50;
    const boundary = text.indexOf(' ', next);
    if (boundary >= next && boundary < end - 1) next = boundary + 1;
    if (/[\uDC00-\uDFFF]/.test(text[next])) next++;
    start = Math.max(start + 1, next);
  }
  return windows;
}
