import { describe, expect, it } from 'vitest';
import { NER_MIN_OVERLAP, alignPersonTokens, nerWindows, type NerToken } from './nerAlignment';

function tok(word: string, entity: string, index: number): NerToken {
  return { word, entity, index, score: 0.9 };
}

describe('alineación conservadora del NER', () => {
  it('conserva offsets UTF-16, repeticiones, puntuación y subpalabras', () => {
    const text = 'María García, María García.';
    const tokens = [tok('Mar', 'I-PER', 1), tok('##ía', 'I-PER', 2), tok('García', 'I-PER', 3), tok(',', 'O', 4), tok('María', 'I-PER', 5), tok('García', 'I-PER', 6), tok('.', 'O', 7)];
    expect(alignPersonTokens(text, tokens)).toEqual([
      { start: 0, end: 12, text: 'María García' },
      { start: 14, end: 26, text: 'María García' },
    ]);
  });
  it('separa entidades BIO consecutivas', () => {
    expect(alignPersonTokens('Ana Luis', [tok('Ana', 'I-PER', 1), tok('Luis', 'B-PER', 2)]))
      .toEqual([{ start: 0, end: 3, text: 'Ana' }, { start: 4, end: 8, text: 'Luis' }]);
  });
  it('rechaza tokens perdidos, normalización o truncado en lugar de desplazar cajas', () => {
    expect(alignPersonTokens('Ana 😀 Ana', [tok('Ana', 'I-PER', 1), tok('Ana', 'I-PER', 3)])).toBeNull();
    expect(alignPersonTokens('María', [tok('Maria', 'I-PER', 1)])).toBeNull();
    expect(alignPersonTokens('Ana Luis', [tok('Ana', 'I-PER', 1)])).toBeNull();
  });
  it('cubre textos largos con solapamiento y sin cortar pares UTF-16', () => {
    const text = ('nombre 😀 apellido '.repeat(60));
    const windows = nerWindows(text);
    expect(windows.length).toBeGreaterThan(1);
    for (let i = 0; i < windows.length; i++) {
      expect(windows[i].text).toBe(text.slice(windows[i].start, windows[i].start + windows[i].text.length));
      expect(windows[i].text.length).toBeLessThanOrEqual(200);
      if (i) expect(windows[i].start).toBeLessThan(windows[i - 1].start + windows[i - 1].text.length);
      expect(windows[i].text).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
    }
  });

  it('cualquier tramo de hasta el solape mínimo cabe entero en alguna ventana', () => {
    const textos = [
      'Palabra corriente '.repeat(40),
      'x'.repeat(700), // sin espacios
      'Supercalifragilisticoespialidoso '.repeat(25), // palabras largas
      'a b '.repeat(200),
    ];
    for (const text of textos) {
      const windows = nerWindows(text);
      for (let i = 0; i + NER_MIN_OVERLAP <= text.length; i++) {
        const cubierto = windows.some((w) => w.start <= i && i + NER_MIN_OVERLAP <= w.start + w.text.length);
        expect(cubierto, `tramo en ${i} de un texto de ${text.length}`).toBe(true);
      }
    }
  });
});
