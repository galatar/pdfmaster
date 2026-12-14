import { describe, expect, it } from 'vitest';
import {
  buildNormalizedIndex,
  detectPiiInText,
  isValidCard,
  isValidDniOrNie,
  isValidIban,
} from './pii';
import { parsePageRange } from './utils';

describe('Validadores de datos personales', () => {
  it('valida DNI con y sin formato usando su letra de control', () => {
    expect(isValidDniOrNie('12345678Z')).toBe(true);
    expect(isValidDniOrNie('12.345.678-Z')).toBe(true);
    expect(isValidDniOrNie('12345678 Z')).toBe(true);
    expect(isValidDniOrNie('00000000T')).toBe(true);
    expect(isValidDniOrNie('12345678A')).toBe(false);
    expect(isValidDniOrNie('12345679Z')).toBe(false);
    expect(isValidDniOrNie('1234567Z')).toBe(false);
  });

  it('valida NIE (X, Y, Z) convirtiendo el prefijo', () => {
    expect(isValidDniOrNie('X1234567L')).toBe(true);
    expect(isValidDniOrNie('x-1234567-l')).toBe(true);
    // Y1234567 -> 11234567 % 23 = 10 -> X
    expect(isValidDniOrNie('Y1234567X')).toBe(true);
    expect(isValidDniOrNie('X1234567A')).toBe(false);
  });

  it('valida IBAN mediante módulo 97 y longitud de país', () => {
    expect(isValidIban('ES91 2100 0418 4502 0005 1332')).toBe(true);
    expect(isValidIban('ES9121000418450200051332')).toBe(true);
    expect(isValidIban('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('ES92 2100 0418 4502 0005 1332')).toBe(false);
    expect(isValidIban('ES91 2100 0418 4502 0005')).toBe(false);
  });

  it('valida tarjetas con Luhn descartando dígitos repetidos', () => {
    expect(isValidCard('4111 1111 1111 1111')).toBe(true);
    expect(isValidCard('4539 1488 0343 6467')).toBe(true);
    expect(isValidCard('4111111111111112')).toBe(false);
    expect(isValidCard('1111111111111111')).toBe(false);
  });
});

describe('detectPiiInText', () => {
  it('detecta emails, DNI, teléfonos, IBAN y tarjetas sin solaparlos', () => {
    const text = [
      'Titular: María García',
      'DNI: 12345678Z',
      'Contacto: maria.garcia@empresa.es o +34 612 345 678',
      'Fijo: 912 34 56 78',
      'Cuenta: ES91 2100 0418 4502 0005 1332',
      'Pago con tarjeta 4111 1111 1111 1111',
      'DNI incorrecto 12345678A no debe marcarse',
      'Fecha 2026-12-05 no es teléfono',
    ].join('\n');

    const matches = detectPiiInText(text);
    const byCat = (c: string) => matches.filter((m) => m.category === c).map((m) => m.text);

    expect(byCat('dni')).toEqual(['12345678Z']);
    expect(byCat('email')).toEqual(['maria.garcia@empresa.es']);
    expect(byCat('phone')).toEqual(['+34 612 345 678', '912 34 56 78']);
    expect(byCat('iban')).toEqual(['ES91 2100 0418 4502 0005 1332']);
    expect(byCat('card')).toEqual(['4111 1111 1111 1111']);

    // Verificar que cada span apunta exactamente al substring original
    for (const m of matches) {
      expect(text.slice(m.start, m.end)).toBe(m.text);
    }
  });

  it('detecta IBAN y tarjetas pegadas sin espacios', () => {
    const matches = detectPiiInText('IBAN:ES9121000418450200051332 y VISA 4539148803436467');
    expect(matches.map((m) => m.category)).toEqual(['iban', 'card']);
  });

  it('busca términos personalizados ignorando mayúsculas y tildes con offsets exactos', () => {
    const text = 'Don JOSÉ Álvarez y doña Maria-José Nuñez firmaron. Ana y Anabel y Banana.';
    const matches = detectPiiInText(text, {
      customTerms: ['jose alvarez', 'María José Núñez', 'Ana'],
      wholeWordCustom: true,
    });

    const customTexts = matches.filter((m) => m.category === 'custom').map((m) => m.text);
    expect(customTexts).toContain('JOSÉ Álvarez');
    expect(customTexts).toContain('Maria-José Nuñez');
    expect(customTexts).toContain('Ana');
    expect(customTexts).not.toContain('Anabel');

    for (const m of matches) {
      expect(text.slice(m.start, m.end)).toBe(m.text);
    }
  });

  it('en modo OCR tolera letra de DNI leída como dígito tras etiqueta y @ leída como O', () => {
    const ocrText = [
      'Solicitante: Maria Jose Alvarez',
      'DNI: 123456787',
      'Telefono: +34 612 345 678',
      'Correo: maria.alvarezOcorreo.es',
    ].join('\n');

    // Sin modo OCR, el DNI erróneo y el email sin @ real no deben marcarse
    const strictMatches = detectPiiInText(ocrText);
    expect(strictMatches.some((m) => m.category === 'dni')).toBe(false);

    const ocrMatches = detectPiiInText(ocrText, { relaxedValidation: true });
    const dni = ocrMatches.find((m) => m.category === 'dni');
    const email = ocrMatches.find((m) => m.category === 'email');
    expect(dni?.text).toBe('123456787');
    expect(email?.text).toBe('maria.alvarezOcorreo.es');
    for (const m of ocrMatches) {
      expect(ocrText.slice(m.start, m.end)).toBe(m.text);
    }
  });

  it('permite coincidencias parciales cuando wholeWordCustom es false', () => {
    const matches = detectPiiInText('Anabel y Banana', {
      customTerms: ['ana'],
      wholeWordCustom: false,
    });
    expect(matches).toHaveLength(2);
  });

  it('mapea ligaduras y caracteres especiales sin perder posiciones', () => {
    const { normalized, startMap, endMap } = buildNormalizedIndex('Æsop ñandú');
    expect(normalized).toBe('aesop nandu');
    expect(startMap[0]).toBe(0);
    expect(endMap[1]).toBe(1);
  });
});

describe('Heurísticas de nombres de persona y direcciones postales', () => {
  const texts = (text: string, options = {}) =>
    detectPiiInText(text, options).map((m) => [m.category, m.text]);

  it('detecta nombres tras etiquetas de contexto y con tratamientos', () => {
    expect(texts('Titular: María García López')).toEqual([['name', 'María García López']]);
    expect(texts('Firmado por: Juan Pérez Ruiz')).toEqual([['name', 'Juan Pérez Ruiz']]);
    expect(texts('Don JOSÉ Álvarez y doña Maria-José Nuñez firmaron.')).toEqual([
      ['name', 'JOSÉ Álvarez'],
      ['name', 'Maria-José Nuñez'],
    ]);
  });

  it('detecta nombres completos aunque el documento esté en mayúsculas', () => {
    expect(texts('JUAN GARCIA PEREZ')).toEqual([['name', 'JUAN GARCIA PEREZ']]);
  });

  it('no marca entidades, nombres de ciudades ni palabras sueltas en minúscula', () => {
    const entity =
      'El informe del Ministerio de Hacienda y la Universidad de Salamanca se remite a la Sociedad Española de Cardiología.';
    expect(texts(entity)).toEqual([]);
    expect(texts('la calle está sucia')).toEqual([]);
    expect(texts('Texto en minúsculas de un párrafo normal')).toEqual([]);
  });

  it('detecta direcciones con tipo de vía, piso y código postal', () => {
    expect(texts('Calle Mayor 12, 3ºB, 28013 Madrid')).toEqual([
      ['address', 'Calle Mayor 12, 3ºB, 28013 Madrid'],
    ]);
    expect(texts('Domicilio: Avda. de la Constitución 45, 41001 Sevilla')).toEqual([
      ['address', 'Avda. de la Constitución 45, 41001 Sevilla'],
    ]);
    expect(texts('C/ Mayor 12')).toEqual([['address', 'C/ Mayor 12']]);
    expect(texts('CALLE MAYOR 12')).toEqual([['address', 'CALLE MAYOR 12']]);
  });

  it('detecta C.P. con localidad y la línea «lugar y fecha» de documentos oficiales', () => {
    expect(texts('C.P. 41007 Sevilla')).toEqual([['address', 'C.P. 41007 Sevilla']]);
    expect(texts('En Sevilla, a 5 de mayo de 2026')).toEqual([
      ['address', 'En Sevilla, a 5 de mayo de 2026'],
    ]);
    // Un código postal suelto sin etiqueta ni vía no basta por sí solo
    expect(texts('Pedido número 41007')).toEqual([]);
  });

  it('respeta las categorías activas y no pisa las coincidencias de DNI o email', () => {
    const text = 'Titular: María García. DNI: 12345678Z. Calle Mayor 12, 28013 Madrid';
    expect(texts(text, { categories: ['dni'] })).toEqual([['dni', '12345678Z']]);
    expect(texts(text, { categories: ['name', 'address'] })).toEqual([
      ['name', 'María García'],
      ['address', 'Calle Mayor 12, 28013 Madrid'],
    ]);
    // Los offsets siguen apuntando al texto original
    for (const m of detectPiiInText(text)) {
      expect(text.slice(m.start, m.end)).toBe(m.text);
    }
  });

  it('no marca encabezados, cargos ni nombres de organismos y empresas', () => {
    const headers = [
      'DATOS PERSONALES',
      'Secretaría General',
      'Área de Gestión Tributaria',
      'Parte Demandada',
      'Centro de Salud San Andrés',
      'Hospital Universitario Virgen del Rocío',
      'Instalaciones García SL',
      'Grupo Santander Central Hispano',
      'Real Federación Española de Fútbol',
      'Dirección General de Tráfico',
      'Juzgado de lo Social número 3',
      'Cláusula Primera',
      'TOTAL DEVENGADO',
      'Líquido a percibir',
    ];
    for (const header of headers) {
      expect([header, texts(header)]).toEqual([header, []]);
    }
  });

  it('no arrastra líneas de texto al detectar una dirección', () => {
    const text = [
      'Domicilio: Avenida de la Constitución 45.',
      '',
      'SEGUNDA. Duración',
      'El presente contrato tendrá una duración de un año.',
    ].join('\n');
    expect(texts(text)).toEqual([['address', 'Avenida de la Constitución 45']]);
  });

  it('separa nombres de columnas de firma distintas y evita el «nombre» de un edificio', () => {
    const text = [
      'El Arrendador                    El Arrendatario',
      'Antonio Rivera Cruz              Lucía Márquez Soto',
      '',
      'Comunidad de Propietarios Edificio Los Álamos',
      'Urbanización Las Palmeras',
    ].join('\n');
    expect(texts(text)).toEqual([
      ['name', 'Antonio Rivera Cruz'],
      ['name', 'Lucía Márquez Soto'],
    ]);
  });

  it('no confunde la etiqueta con el encabezado del párrafo siguiente', () => {
    const text =
      'Los gastos correrán a cargo del arrendatario.\n\nQUINTA. Jurisdicción\nPara cualquier conflicto serán competentes los Juzgados.';
    expect(texts(text)).toEqual([]);
  });

  it('detecta nombres con partículas y no confunde santos ni topónimos', () => {
    expect(texts('Firmado por María de los Ángeles Soto')).toEqual([
      ['name', 'María de los Ángeles Soto'],
    ]);
    expect(texts('Juan de Dios Molina firmó.')).toEqual([['name', 'Juan de Dios Molina']]);
    expect(texts('Ana de la Fuente firmó el contrato.')).toEqual([['name', 'Ana de la Fuente']]);
    for (const place of [
      'San Sebastián',
      'Santa María',
      'Santiago de Compostela',
      'Santa Cruz de Tenerife',
      'El Puerto de Santa María',
      'Las Palmas de Gran Canaria',
    ]) {
      expect([place, texts(place)]).toEqual([place, []]);
    }
  });

  it('reconoce apellidos con «ñ» o «ü» del diccionario y no toma palabras comunes por nombres', () => {
    expect(texts('Lo firmaron Ordóñez Zúñiga y Yagüe Peñalver ayer.')).toEqual([
      ['name', 'Ordóñez Zúñiga'],
      ['name', 'Yagüe Peñalver'],
    ]);
    expect(texts('Titular: Zúñiga')).toEqual([['name', 'Zúñiga']]);
    expect(texts('El Premio Nueva Tierra')).toEqual([]);
    expect(texts('Titular: Tienda')).toEqual([]);
  });

  it('acepta nombres fuera del diccionario si se repiten o van tras una etiqueta', () => {
    expect(texts('John Smith firmó.\nJohn Smith dirige la sociedad.')).toEqual([
      ['name', 'John Smith'],
      ['name', 'John Smith'],
    ]);
    expect(texts('Contacto: John Smith')).toEqual([['name', 'John Smith']]);
    // Una única mención suelta y sin diccionario no basta: demasiado ambigua.
    expect(texts('El Sr. Kowalski llegó tarde.')).toEqual([]);
  });
});

describe('parsePageRange', () => {
  it('interpreta vacío, todas y * como todas las páginas', () => {
    expect(parsePageRange('', 4)).toEqual([0, 1, 2, 3]);
    expect(parsePageRange('todas', 3)).toEqual([0, 1, 2]);
    expect(parsePageRange('*', 2)).toEqual([0, 1]);
  });

  it('interpreta rangos, rangos invertidos y duplicados', () => {
    expect(parsePageRange('1-3, 5, 3, 8-6', 8)).toEqual([0, 1, 2, 4, 5, 6, 7]);
    expect(parsePageRange(' 2 , 4 - 5 ', 5)).toEqual([1, 3, 4]);
  });

  it('lanza errores descriptivos para entradas inválidas', () => {
    expect(() => parsePageRange('0', 5)).toThrow();
    expect(() => parsePageRange('6', 5)).toThrow(/no existe/);
    expect(() => parsePageRange('2-9', 5)).toThrow(/fuera de 1/);
    expect(() => parsePageRange('abc', 5)).toThrow(/no válido/);
  });
});
