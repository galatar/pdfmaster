/**
 * Códigos que llevan al documento original: el código seguro de verificación (CSV) de la
 * administración electrónica, las URL de verificación que lo incluyen y los números de
 * registro electrónico (GEISER/ORVE). Con cualquiera de ellos se puede volver a descargar el
 * documento sin censurar, así que se proponen para taparlos.
 *
 * Es conservador: un código suelto solo se marca si va precedido de su etiqueta («CSV»,
 * «Código seguro de verificación»...), si aparece dentro de una URL de verificación o si ya se
 * conoce por otra vía (la etiqueta en otro punto de la página o el contenido de un QR).
 */

export interface VerificationSpan {
  start: number;
  end: number;
  text: string;
}

/** Etiquetas que anuncian un código de verificación. */
const LABEL_RE =
  /(?<![\p{L}\d])(?:C\.?S\.?V\.?(?![\p{L}\d])|c[óo]d(?:igo|\.)?\s+(?:seguro\s+)?(?:electr[óo]nico\s+)?de\s+(?:verificaci[óo]n|validaci[óo]n|cotejo|comprobaci[óo]n|autenticidad))/giu;

/** Distancia máxima (caracteres) entre la etiqueta y el código. */
const LABEL_WINDOW = 160;

/**
 * Texto que, poco antes de una URL, la presenta como dirección de verificación: «Url de
 * verificación», «Dirección de validación», «Puede verificar la integridad... en», «CSV»...
 */
const URL_CONTEXT_RE = /verific|validaci[óo]n|integridad|cotejo|autenticidad|(?<![\p{L}\d])C\.?S\.?V\.?(?![\p{L}\d])/iu;
const URL_CONTEXT_WINDOW = 150;

/**
 * Candidato a código: letras y dígitos, con separadores sueltos (guion, y los `+` y `/` de los
 * códigos en base64) y el relleno `=` final del base64.
 */
const TOKEN_RE = /(?<![\p{L}\d])[A-Za-z0-9](?:[A-Za-z0-9]|[-+/](?=[A-Za-z0-9])){7,80}={0,2}(?![\p{L}\d=])/gu;

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/gi;

/** Una URL es de verificación si su ruta o su consulta hablan de verificar, validar o firmar. */
const URL_KEYWORD_RE = /verif|valid|csv|cotej|comprob|firma|autentic|cod(?:e|igo)/i;

/** Servicios de enlaces cortos de verificación (cada enlace lleva a un documento concreto). */
const VERIFICATION_HOSTS = /^(?:www\.)?run\.gob\.es$/i;

/** Número de registro electrónico de la AGE (GEISER/ORVE): REGAGE + año + e/s + 11 dígitos. */
const REGAGE_RE = /\bREGAGE\d{2}[es]\d{11}\b/g;

/**
 * ¿Parece un código de verificación? Entre 10 y 80 caracteres alfanuméricos (sin contar
 * separadores) que mezclan letras y dígitos (así se descartan palabras, fechas y números
 * corrientes), o al menos 12 dígitos.
 */
export function looksLikeVerificationCode(raw: string): boolean {
  const clean = raw.replace(/=+$/, '').replace(/[-+/]/g, '');
  if (!/^[A-Za-z0-9]{10,80}$/.test(clean)) return false;
  const digits = clean.replace(/\D/g, '').length;
  const letters = clean.length - digits;
  if (letters === 0) return digits >= 12;
  if (digits === 0) return false;
  // Palabras con un número pegado («Ley39») o referencias cortas no cuentan: se exigen
  // al menos dos dígitos y dos letras.
  return digits >= 2 && letters >= 2;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

interface ParsedUrl {
  host: string;
  /** Trozos de la ruta y valores de la consulta, ya descodificados (%2B → +). */
  parts: string[];
}

function parseUrl(url: string): ParsedUrl {
  const withoutScheme = url.replace(/^[a-z]+:\/\//i, '');
  const slash = withoutScheme.search(/[/?#]/);
  const host = slash < 0 ? withoutScheme : withoutScheme.slice(0, slash);
  if (slash < 0) return { host, parts: [] };
  const parts: string[] = [];
  for (const piece of withoutScheme.slice(slash).split(/[/?&#;]/)) {
    if (!piece) continue;
    // En la consulta, «clave=valor»: el valor es lo que interesa (el código puede acabar en =).
    const eq = piece.indexOf('=');
    const value = eq > 0 && /^[\w.-]+$/.test(piece.slice(0, eq)) ? piece.slice(eq + 1) : piece;
    parts.push(safeDecode(value).replace(/\.(?:pdf|html?|xml|jsp|php|aspx?)$/i, ''));
  }
  return { host, parts };
}

/** Trozos de una URL (ruta y valores de la consulta) que parecen códigos, descodificados. */
export function codesInUrl(url: string): string[] {
  return parseUrl(url).parts.filter(looksLikeVerificationCode);
}

/**
 * Identificador de un enlace corto o de una ruta de verificación: al menos 6 caracteres
 * con algún dígito o mezcla de mayúsculas y minúsculas (`hsblF8yLcR`), no una palabra.
 */
function hasOpaqueId(parts: string[]): boolean {
  return parts.some(
    (p) => /^[A-Za-z0-9_+=-]{6,}$/.test(p) && (/\d/.test(p) || (/[a-z]/.test(p) && /[A-Z]/.test(p))),
  );
}

/**
 * Códigos que se pueden sacar del contenido de un QR o de un código de barras: si es una URL,
 * los de su ruta y consulta; si es texto, los trozos que parecen códigos.
 */
export function codesFromQrPayload(payload: string): string[] {
  const text = payload.trim();
  if (/^(?:https?:\/\/|www\.)/i.test(text)) return codesInUrl(text);
  const found: string[] = [];
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    if (looksLikeVerificationCode(m[0])) found.push(m[0]);
  }
  return found;
}

/** Quita la puntuación que suele cerrar una URL dentro de una frase. */
function trimUrl(url: string): string {
  let u = url.replace(/[.,;:!?]+$/, '');
  // Un paréntesis de cierre sin su apertura pertenece a la frase, no a la URL.
  while (u.endsWith(')') && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) {
    u = u.slice(0, -1);
  }
  return u;
}

function overlapsAny(start: number, end: number, spans: Array<{ start: number; end: number }>): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Busca códigos de verificación en el texto de una página. `knownCodes` son códigos que ya se
 * conocen (por ejemplo, del QR de la página): se marcan donde aparezcan aunque no lleven
 * etiqueta. Devuelve tramos sin solapamientos y ordenados.
 */
export function detectVerificationCodesInText(text: string, knownCodes: string[] = []): VerificationSpan[] {
  const spans: VerificationSpan[] = [];
  const codes = new Set(knownCodes.filter(looksLikeVerificationCode));
  const add = (start: number, end: number) => {
    if (end <= start || overlapsAny(start, end, spans)) return;
    spans.push({ start, end, text: text.slice(start, end) });
  };

  // 1. URL de verificación: se tapa entera (puede llevar más identificadores en la consulta).
  //    Lo es si habla de verificar y lleva un código, si es de un servicio de verificación, si
  //    contiene un código ya conocido o si el texto de justo antes la presenta como tal.
  const urls: Array<{ start: number; end: number }> = [];
  URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_RE.exec(text)) !== null) {
    const url = trimUrl(m[0]);
    const start = m.index;
    const end = start + url.length;
    urls.push({ start, end });
    const parsed = parseUrl(url);
    const urlCodes = parsed.parts.filter(looksLikeVerificationCode);
    const decoded = safeDecode(url);
    const knownInside = [...codes].some((c) => decoded.includes(c));
    const announced =
      hasOpaqueId(parsed.parts) && URL_CONTEXT_RE.test(text.slice(Math.max(0, start - URL_CONTEXT_WINDOW), start));
    const isVerification =
      (urlCodes.length > 0 && URL_KEYWORD_RE.test(url)) ||
      (VERIFICATION_HOSTS.test(parsed.host) && parsed.parts.length > 0) ||
      knownInside ||
      announced;
    if (isVerification) {
      add(start, end);
      for (const c of urlCodes) codes.add(c);
    }
  }

  // 2. Código precedido de su etiqueta: el primer candidato que aparece poco después, fuera de
  //    las URL (en una URL, los dominios y rutas también mezclan letras y números).
  LABEL_RE.lastIndex = 0;
  while ((m = LABEL_RE.exec(text)) !== null) {
    const from = m.index + m[0].length;
    const windowText = text.slice(from, from + LABEL_WINDOW);
    TOKEN_RE.lastIndex = 0;
    let t: RegExpExecArray | null;
    while ((t = TOKEN_RE.exec(windowText)) !== null) {
      const start = from + t.index;
      const end = start + t[0].length;
      if (overlapsAny(start, end, urls) || !looksLikeVerificationCode(t[0])) continue;
      add(start, end);
      codes.add(t[0]);
      break;
    }
  }

  // 3. Números de registro electrónico.
  REGAGE_RE.lastIndex = 0;
  while ((m = REGAGE_RE.exec(text)) !== null) add(m.index, m.index + m[0].length);

  // 4. Cualquier otra aparición de un código ya conocido (al pie de otra caja, en el margen...),
  //    tal cual o codificado para URL (%2B, %3D).
  for (const code of codes) {
    const variants = new Set([code, encodeURIComponent(code)]);
    for (const v of variants) {
      const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(v)}(?![A-Za-z0-9])`, 'g');
      while ((m = re.exec(text)) !== null) add(m.index, m.index + m[0].length);
    }
  }

  return spans.sort((a, b) => a.start - b.start);
}
