import type { PiiCategory } from '../types';

export interface TextMatchSpan {
  category: PiiCategory;
  text: string;
  start: number;
  end: number;
}

export const PII_CATEGORY_LABELS: Record<PiiCategory, string> = {
  dni: 'DNI / NIE',
  email: 'Email',
  phone: 'Teléfono',
  iban: 'IBAN',
  card: 'Tarjeta',
  custom: 'Término propio',
};

const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';

/** Valida DNI (8 dígitos + letra) o NIE (X/Y/Z + 7 dígitos + letra) con su letra de control. */
export function isValidDniOrNie(raw: string): boolean {
  const clean = raw.replace(/[\s.\-]/g, '').toUpperCase();
  const nie = clean.match(/^([XYZ])(\d{7})([A-Z])$/);
  if (nie) {
    const prefix = String('XYZ'.indexOf(nie[1]));
    const num = parseInt(prefix + nie[2], 10);
    return DNI_LETTERS[num % 23] === nie[3];
  }
  const dni = clean.match(/^(\d{8})([A-Z])$/);
  if (dni) {
    const num = parseInt(dni[1], 10);
    return DNI_LETTERS[num % 23] === dni[2];
  }
  return false;
}

/** Valida un IBAN según ISO 13616 (módulo 97 === 1) y longitud por país si es conocida. */
export function isValidIban(raw: string): boolean {
  const clean = raw.replace(/[\s\-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(clean)) return false;
  if (clean.length < 15 || clean.length > 34) return false;

  const knownLengths: Record<string, number> = {
    ES: 24, FR: 27, DE: 22, IT: 27, PT: 25, GB: 22, NL: 18, BE: 16,
    AD: 24, CH: 21, AT: 20, IE: 22, LU: 20,
  };
  const country = clean.slice(0, 2);
  if (knownLengths[country] && clean.length !== knownLengths[country]) return false;

  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const digits =
      code >= 65 && code <= 90 ? String(code - 55) : ch;
    for (const d of digits) {
      remainder = (remainder * 10 + (d.charCodeAt(0) - 48)) % 97;
    }
  }
  return remainder === 1;
}

/** Algoritmo de Luhn para tarjetas de crédito/débito (13–19 dígitos). */
export function isValidCard(raw: string): boolean {
  const digits = raw.replace(/[\s.\-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  if (/^(\d)\1+$/.test(digits)) return false;

  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * Normaliza texto eliminando tildes y pasando a minúsculas manteniendo un mapa exacto
 * de índices al texto original (incluso con ligaduras o caracteres que cambian de longitud).
 */
export function buildNormalizedIndex(text: string): {
  normalized: string;
  startMap: number[];
  endMap: number[];
} {
  let normalized = '';
  const startMap: number[] = [];
  const endMap: number[] = [];

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const nextIndex = i + ch.length;
    let norm = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (norm === 'ß') norm = 'ss';
    else if (norm === 'æ') norm = 'ae';
    else if (norm === 'œ') norm = 'oe';
    else if (norm === 'ł') norm = 'l';

    for (let k = 0; k < norm.length; k++) {
      normalized += norm[k];
      startMap.push(i);
      endMap.push(nextIndex);
    }
    i = nextIndex;
  }
  return { normalized, startMap, endMap };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function overlaps(start: number, end: number, claimed: Array<[number, number]>): boolean {
  for (const [cs, ce] of claimed) {
    if (start < ce && end > cs) return true;
  }
  return false;
}

export interface DetectOptions {
  customTerms?: string[];
  wholeWordCustom?: boolean;
  categories?: PiiCategory[];
  /** En texto OCR tolera errores de un dígito/letra en DNI o IBAN conservando su formato estricto. */
  relaxedValidation?: boolean;
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}/g;
const IBAN_RE = /\b[A-Za-z]{2}\d{2}(?:[ \-]?[A-Za-z0-9]{2,4}){3,8}\b/g;
const CARD_RE = /\b(?:\d[ \.\-]?){12,18}\d\b/g;
const DNI_RE = /\b(?:[XYZxyz][\s.\-]?\d{7}|\d{1,2}(?:\.\d{3}){2}|\d{8})[\s.\-]?[A-Za-z]\b/g;
// Teléfonos con prefijo internacional (+...) o españoles de 9 dígitos empezando por 6, 7, 8 o 9.
const INTL_PHONE_RE = /\+\d{1,3}[ .\-]?\(?\d{1,4}\)?(?:[ .\-]?\d{2,4}){2,4}\b/g;
const ES_PHONE_RE = /(?<![\d.,])(?:[6789]\d{2}[ .\-]?\d{2}[ .\-]?\d{2}[ .\-]?\d{2}|[6789]\d{2}[ .\-]\d{3}[ .\-]\d{3}|\([6789]\d{1,2}\)[ .\-]?\d{3}[ .\-]?\d{2}[ .\-]?\d{2}|[6789]\d{8})(?![\d.,])/g;

/** Detecta datos personales en texto plano devolviendo sus posiciones exactas (sin solapamientos entre tipos automáticos). */
export function detectPiiInText(text: string, options: DetectOptions = {}): TextMatchSpan[] {
  const enabled = new Set<PiiCategory>(
    options.categories ?? ['dni', 'email', 'phone', 'iban', 'card', 'custom'],
  );
  const matches: TextMatchSpan[] = [];
  const claimed: Array<[number, number]> = [];

  const addMatch = (category: PiiCategory, start: number, end: number, claim = true) => {
    const value = text.slice(start, end).trim();
    if (!value) return;
    // Ajustar espacios en los extremos
    let s = start;
    let e = end;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    matches.push({ category, text: text.slice(s, e), start: s, end: e });
    if (claim) claimed.push([s, e]);
  };

  const scan = (re: RegExp, category: PiiCategory, validate?: (m: string) => boolean) => {
    if (!enabled.has(category)) return;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const raw = m[0];
      if (!raw || m.index === undefined) {
        if (re.lastIndex === m?.index) re.lastIndex++;
        continue;
      }
      const start = m.index;
      const end = start + raw.length;
      if (overlaps(start, end, claimed)) continue;
      if (validate && !validate(raw)) continue;
      addMatch(category, start, end, true);
    }
  };

  const ibanValidator = options.relaxedValidation
    ? (raw: string) => {
        const c = raw.replace(/[\s\-]/g, '').toUpperCase();
        if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(c)) return false;
        return c.startsWith('ES') ? c.length === 24 : c.length >= 15 && c.length <= 34;
      }
    : isValidIban;

  const dniValidator = options.relaxedValidation
    ? (raw: string) =>
        /^(?:[XYZ]\d{7}|\d{8})[A-Z]$/.test(raw.replace(/[\s.\-]/g, '').toUpperCase())
    : isValidDniOrNie;

  // Orden de prioridad: lo más específico reclama primero su tramo de texto.
  scan(EMAIL_RE, 'email');
  scan(IBAN_RE, 'iban', ibanValidator);
  scan(CARD_RE, 'card', isValidCard);
  scan(DNI_RE, 'dni', dniValidator);

  scan(INTL_PHONE_RE, 'phone', (raw) => {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) return false;
    // Evitar falsos positivos de Luhn/IBAN ya descartados si parece fecha
    return !/\d{4}[ .\-]\d{1,2}[ .\-]\d{1,2}$/.test(raw);
  });

  scan(ES_PHONE_RE, 'phone', (raw) => {
    const digits = raw.replace(/\D/g, '');
    if (digits.length !== 9) return false;
    // Descartar secuencias tipo 123456789 o fechas compactas
    if (/^(\d)\1+$/.test(digits)) return false;
    return true;
  });

  // Reglas tolerantes específicas de OCR: errores habituales de reconocimiento (Z->7/2, @->O/0/Q/&)
  if (options.relaxedValidation) {
    if (enabled.has('dni')) {
      const labelDni =
        /\b(?:DNI|NIE|NIF)\b[ \t]*[:.]?[ \t]*([XYZxyz]?\d(?:[. \t]?\d){6,7}(?:[ \t.-]?[A-Za-z0-9])?)(?![\dA-Za-z])/g;
      let m: RegExpExecArray | null;
      while ((m = labelDni.exec(text)) !== null) {
        const value = m[1];
        const clean = value.replace(/[\s.\-]/g, '');
        if (!/^(?:[XYZxyz]\d{7}[A-Za-z0-9]?|\d{8}[A-Za-z0-9]?|\d{9})$/.test(clean)) continue;
        const start = m.index + m[0].indexOf(value);
        const end = start + value.length;
        if (!overlaps(start, end, claimed)) addMatch('dni', start, end, true);
      }
    }

    if (enabled.has('email')) {
      const ocrEmail =
        /[a-zA-Z0-9%+-]*[._-][a-zA-Z0-9._%+-]*[oO0@Q&©][a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}\b|[a-zA-Z0-9._%+-]+[@Q&©][a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}\b/g;
      scan(ocrEmail, 'email');

      const labelEmail = /\b(?:Correo|E-?mail|Mail)\b\s*[:.]?\s*([a-zA-Z0-9._%+-]+[oO0@Q&©][a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
      let m: RegExpExecArray | null;
      while ((m = labelEmail.exec(text)) !== null) {
        const value = m[1];
        const start = m.index + m[0].indexOf(value);
        const end = start + value.length;
        if (!overlaps(start, end, claimed)) addMatch('email', start, end, true);
      }
    }

    // Reordenar tras añadir coincidencias OCR
    matches.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  const terms = (options.customTerms ?? [])
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  if (enabled.has('custom') && terms.length > 0) {
    const { normalized, startMap, endMap } = buildNormalizedIndex(text);
    const wholeWord = options.wholeWordCustom ?? true;

    for (const term of terms) {
      const normTerm = buildNormalizedIndex(term).normalized.trim();
      if (normTerm.length < 2) continue;
      const escapedParts = normTerm
        .split(/\s+/)
        .filter(Boolean)
        .map((p) => escapeRegExp(p));
      if (escapedParts.length === 0) continue;

      let pattern = escapedParts.join('[\\s\\u00a0\\-]+');
      if (wholeWord) {
        if (/^[a-z0-9]/.test(normTerm)) pattern = `(?<![a-z0-9])${pattern}`;
        if (/[a-z0-9]$/.test(normTerm)) pattern = `${pattern}(?![a-z0-9])`;
      }

      const re = new RegExp(pattern, 'g');
      let m: RegExpExecArray | null;
      while ((m = re.exec(normalized)) !== null) {
        if (!m[0]) {
          re.lastIndex++;
          continue;
        }
        const ns = m.index;
        const ne = ns + m[0].length;
        const os = startMap[ns];
        const oe = endMap[ne - 1];
        // Evitar duplicar exactamente el mismo tramo si dos términos coinciden igual
        if (!matches.some((x) => x.start === os && x.end === oe && x.category === 'custom')) {
          addMatch('custom', os, oe, false);
        }
      }
    }
  }

  return matches.sort((a, b) => a.start - b.start || a.end - b.end);
}
