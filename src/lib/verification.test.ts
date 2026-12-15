import { describe, expect, it } from 'vitest';
import { detectPiiInText } from './pii';
import {
  codesFromQrPayload,
  detectVerificationCodesInText,
  looksLikeVerificationCode,
} from './verification';

const texts = (text: string, known?: string[]) => detectVerificationCodesInText(text, known).map((s) => s.text);

describe('looksLikeVerificationCode', () => {
  it('acepta códigos que mezclan letras y dígitos y descarta palabras, fechas y números cortos', () => {
    expect(looksLikeVerificationCode('IVVH3XTJP4J56RHLAYPDEIPW64')).toBe(true);
    expect(looksLikeVerificationCode('GEN-a1b2-c3d4-e5f6')).toBe(true);
    expect(looksLikeVerificationCode('123456789012')).toBe(true);
    expect(looksLikeVerificationCode('electrónica')).toBe(false);
    expect(looksLikeVerificationCode('Verificacion')).toBe(false);
    expect(looksLikeVerificationCode('30112026')).toBe(false);
    expect(looksLikeVerificationCode('Ley39')).toBe(false);
  });
});

describe('detectVerificationCodesInText', () => {
  it('pie de firma de la Universidad de Sevilla: código, URL y número de registro', () => {
    const text =
      'REGISTRO TELEMÁTICO SALIDA 30/11/2026 11:33 REGAGE26s00102030898\n' +
      'CSV (Código de Verificación Segura) IVVH3XTJP4J56RHLAYPDEIPW64 Fecha 30/11/2026 11:30:54\n' +
      'Url de verificación https://pfirma.us.es/verifirma/code/IVVH3XTJP4J56RHLAYPDEIPW64 Página 1/1';
    expect(texts(text)).toEqual([
      'REGAGE26s00102030898',
      'IVVH3XTJP4J56RHLAYPDEIPW64',
      'https://pfirma.us.es/verifirma/code/IVVH3XTJP4J56RHLAYPDEIPW64',
    ]);
  });

  it('códigos en base64 (con + y =) y la URL que los lleva codificados', () => {
    const text =
      'Código Seguro De Verificación F1uPpW3f790N+sNAe7nNmw== Fecha 11/12/2026\n' +
      'Url De Verificación https://pfirma.us.es/verifirma/code/F1uPpW3f790N%2BsNAe7nNmw%3D%3D Página 1/3';
    expect(texts(text)).toEqual([
      'F1uPpW3f790N+sNAe7nNmw==',
      'https://pfirma.us.es/verifirma/code/F1uPpW3f790N%2BsNAe7nNmw%3D%3D',
    ]);
  });

  it('enlaces cortos de verificación (run.gob.es), en el pie y en el margen', () => {
    expect(texts('DIRECCIÓN DE VALIDACIÓN https://run.gob.es/hsblF8yLcR Validez del documento')).toEqual([
      'https://run.gob.es/hsblF8yLcR',
    ]);
    expect(
      texts(
        'INFORME DE FIRMA, no sustituye al documento original | C.S.V.: GEN-0c3a-81f2-77d4-5b9e-1a20-4cc6-9d0b-e5f1 ' +
          'Puede verificar la integridad de este documento en la siguiente dirección: https://run.gob.es/hsblF8yLcR',
      ),
    ).toEqual(['GEN-0c3a-81f2-77d4-5b9e-1a20-4cc6-9d0b-e5f1', 'https://run.gob.es/hsblF8yLcR']);
  });

  it('una URL presentada como de validación, aunque el dominio no diga nada', () => {
    expect(texts('Dirección de validación: https://sede.ejemplo.es/d/Xk29Lm')).toEqual(['https://sede.ejemplo.es/d/Xk29Lm']);
  });

  it('reconoce otras etiquetas habituales', () => {
    expect(texts('Código Seguro de Verificación: 7HJK2LMN9PQR4STU')).toEqual(['7HJK2LMN9PQR4STU']);
    expect(texts('Cód. de validación: AB12-CD34-EF56')).toEqual(['AB12-CD34-EF56']);
    expect(texts('C.S.V.: 3JFN4H5K6L7M8N9P')).toEqual(['3JFN4H5K6L7M8N9P']);
  });

  it('marca la URL con el código en la consulta aunque no haya etiqueta', () => {
    expect(texts('Verifique en https://sede.ejemplo.es/validar?csv=ZX81SPECTRUM48K.')).toEqual([
      'https://sede.ejemplo.es/validar?csv=ZX81SPECTRUM48K',
    ]);
  });

  it('no marca URL sin código ni referencias públicas sin palabras de verificación', () => {
    expect(texts('en la siguiente dirección: https://reg.redsara.es/es/')).toEqual([]);
    expect(texts('https://www.boe.es/diario_boe/txt.php?id=BOE-A-2015-10565')).toEqual([]);
    expect(texts('Puede comprobarlo con el código de verificación en la sede electrónica.')).toEqual([]);
  });

  it('marca un código conocido (por ejemplo, del QR) donde aparezca, sin etiqueta', () => {
    expect(texts('Referencia IVVH3XTJP4J56RHLAYPDEIPW64 al margen', ['IVVH3XTJP4J56RHLAYPDEIPW64'])).toEqual([
      'IVVH3XTJP4J56RHLAYPDEIPW64',
    ]);
  });

  it('repite el código etiquetado en otros puntos de la página', () => {
    const text = 'CSV: K9L8M7N6P5Q4 ... y en el margen K9L8M7N6P5Q4';
    expect(texts(text)).toEqual(['K9L8M7N6P5Q4', 'K9L8M7N6P5Q4']);
  });
});

describe('codesFromQrPayload', () => {
  it('saca el código de la URL del QR', () => {
    expect(codesFromQrPayload('https://pfirma.us.es/verifirma/code/IVVH3XTJP4J56RHLAYPDEIPW64')).toEqual([
      'IVVH3XTJP4J56RHLAYPDEIPW64',
    ]);
    expect(codesFromQrPayload('https://www.galatar.com/')).toEqual([]);
  });
});

describe('detectPiiInText con la categoría csv', () => {
  it('el código reclama su tramo antes que otros detectores', () => {
    const spans = detectPiiInText('CSV: 12345678Z9ABCDEF', { categories: ['csv', 'dni'] });
    expect(spans.map((s) => [s.category, s.text])).toEqual([['csv', '12345678Z9ABCDEF']]);
  });
});
