/**
 * Generadores de PDFs de prueba autocontenidos (solo para tests en Node):
 * - PDF cifrado con Standard Security Handler R=3 (RC4 128-bit) según PDF 1.4 §3.5.
 * - PDF con actualización incremental que conserva objetos de una revisión anterior.
 */
import { createHash } from 'node:crypto';
import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';

const PASSWORD_PADDING = Buffer.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function md5(...parts: Buffer[]): Buffer {
  const h = createHash('md5');
  for (const p of parts) h.update(p);
  return h.digest();
}

function padPassword(pwd: string): Buffer {
  return Buffer.concat([Buffer.from(pwd, 'latin1'), PASSWORD_PADDING]).subarray(0, 32);
}

export function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

function xorKey(key: Buffer, n: number): Buffer {
  return Buffer.from(key.map((b) => b ^ n));
}

/** Crea un PDF real cifrado con contraseña de usuario usando el algoritmo estándar R=3. */
export async function createEncryptedPdfRc4(
  userPassword: string,
  ownerPassword: string,
  visibleText: string,
  author: string,
): Promise<Uint8Array> {
  const fileId = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const perm = -4;
  const permBuf = Buffer.alloc(4);
  permBuf.writeInt32LE(perm, 0);

  const paddedUser = padPassword(userPassword);
  const paddedOwner = padPassword(ownerPassword || userPassword);

  let ownerKey = md5(paddedOwner);
  for (let i = 0; i < 50; i++) ownerKey = md5(ownerKey);
  ownerKey = ownerKey.subarray(0, 16);

  let oEntry = rc4(ownerKey, paddedUser);
  for (let i = 1; i <= 19; i++) oEntry = rc4(xorKey(ownerKey, i), oEntry);

  let fileKey = md5(paddedUser, oEntry, permBuf, fileId);
  for (let i = 0; i < 50; i++) fileKey = md5(fileKey.subarray(0, 16));
  fileKey = fileKey.subarray(0, 16);

  let uEntry = rc4(fileKey, md5(PASSWORD_PADDING, fileId));
  for (let i = 1; i <= 19; i++) uEntry = rc4(xorKey(fileKey, i), uEntry);
  uEntry = Buffer.concat([uEntry, Buffer.alloc(16, 0)]);

  const objKey = (num: number, gen = 0): Buffer => {
    const suffix = Buffer.from([
      num & 0xff,
      (num >> 8) & 0xff,
      (num >> 16) & 0xff,
      gen & 0xff,
      (gen >> 8) & 0xff,
    ]);
    return md5(fileKey, suffix).subarray(0, 16);
  };

  const encString = (num: number, text: string): string => {
    const enc = rc4(objKey(num), Buffer.from(text, 'latin1'));
    return `<${enc.toString('hex')}>`;
  };

  const contentStream = rc4(
    objKey(5),
    Buffer.from(`BT /F1 14 Tf 50 760 Td (${visibleText}) Tj ET`, 'latin1'),
  );

  const objects: string[] = [
    '', // 0 libre
    '<< /Type /Catalog /Pages 2 0 R >>', // 1
    '<< /Type /Pages /Count 1 /Kids [4 0 R] >>', // 2
    `<< /Producer ${encString(3, 'FixtureRC4')} /Author ${encString(3, author)} >>`, // 3 Info
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 6 0 R >> >> /Contents 5 0 R >>', // 4
    `<< /Length ${contentStream.length} >>\nstream\n${contentStream.toString('latin1')}\nendstream`, // 5
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', // 6
    `<< /Filter /Standard /V 2 /R 3 /Length 128 /O <${oEntry.toString('hex')}> /U <${uEntry.toString('hex')}> /P ${perm} >>`, // 7 Encrypt
  ];

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const idHex = fileId.toString('hex');
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 3 0 R /Encrypt 7 0 R /ID [<${idHex}> <${idHex}>] >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

/** Crea un PDF con una segunda revisión incremental donde el Info antiguo sigue físicamente en el archivo. */
export async function createIncrementalPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('TEXTO_DE_LA_REVISION_NUEVA', { x: 50, y: 760, size: 14, font });
  doc.setAuthor('AUTOR_VIEJO_SECRETO_XYZ');
  doc.setTitle('Titulo Viejo');
  const infoDict = doc.context.lookup(doc.context.trailerInfo.Info!, PDFDict);
  infoDict.set(PDFName.of('Author'), PDFString.of('AUTOR_VIEJO_SECRETO_XYZ'));
  infoDict.set(PDFName.of('Title'), PDFString.of('Titulo Viejo'));
  // Guardado sin object streams para que el Info original quede en texto claro en la revisión 1
  const baseBytes = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  const baseLatin = Buffer.from(baseBytes).toString('latin1');

  const startxrefMatch = baseLatin.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  if (!startxrefMatch) throw new Error('No se encontró startxref en el PDF base.');
  const prevXref = parseInt(startxrefMatch[1], 10);

  // Buscar número máximo de objeto y la referencia de Root en el trailer original
  const sizeMatch = baseLatin.match(/\/Size\s+(\d+)/);
  const rootMatch = baseLatin.match(/\/Root\s+(\d+)\s+(\d+)\s+R/);
  const nextObj = sizeMatch ? parseInt(sizeMatch[1], 10) : 50;
  const rootRef = rootMatch ? `${rootMatch[1]} ${rootMatch[2]} R` : '1 0 R';

  let append = `\n${nextObj} 0 obj\n<< /Author (Autor Nuevo) /Title (Titulo Nuevo) >>\nendobj\n`;
  const newInfoOffset = Buffer.byteLength(baseLatin, 'latin1') + Buffer.byteLength('\n', 'latin1');
  const newXrefPos = Buffer.byteLength(baseLatin, 'latin1') + Buffer.byteLength(append, 'latin1');
  append += `xref\n${nextObj} 1\n${String(newInfoOffset).padStart(10, '0')} 00000 n \n`;
  append += `trailer\n<< /Size ${nextObj + 1} /Root ${rootRef} /Info ${nextObj} 0 R /Prev ${prevXref} >>\nstartxref\n${newXrefPos}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(baseLatin + append, 'latin1'));
}
