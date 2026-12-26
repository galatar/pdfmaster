/**
 * Servidor de Pidefix online. Solo sabe hacer una cosa: entregar los archivos de la aplicación
 * a las IP autorizadas. No puede recibir archivos, no guarda nada y no lleva registro de visitas.
 */
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream';
import { createGzip } from 'node:zlib';
import { clientIp, includesIp } from './ip.mjs';
import { cspFor } from './policy.mjs';

/** @type {Record<string, string>} */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.wasm']);

const COMMON_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/**
 * Inventario de lo que se puede pedir, hecho una sola vez al arrancar. Una ruta que no esté
 * aquí no existe, así que ninguna petición puede alcanzar otro archivo del disco.
 * @param {string} root
 */
function indexFiles(root) {
  /** @type {Map<string, { file: string, size: number, etag: string }>} */
  const files = new Map();
  /** @param {string} prefix */
  const walk = (prefix) => {
    for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const path = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const file = join(root, path);
        const { size, mtimeMs } = statSync(file);
        files.set(path, { file, size, etag: `"${size.toString(36)}-${Math.trunc(mtimeMs).toString(36)}"` });
      }
    }
  };
  walk('');
  const index = files.get('/index.html');
  if (!index) throw new Error(`No hay ninguna aplicación en ${root}. Ejecuta antes «npm run build».`);
  files.set('/', index);
  return files;
}

/** @param {string | null} ip */
function forbiddenPage(ip) {
  const detail = ip
    ? `<p>Si crees que deberías poder entrar, pásale esta dirección a quien administra la página:</p><p><strong>${ip}</strong></p>`
    : '<p>El servidor no ha podido saber desde qué dirección te conectas. Avisa a quien administra la página: hay un proxy delante que no está declarado en <code>TRUSTED_PROXIES</code>.</p>';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Conexión no autorizada · Pidefix</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 1.5rem;color:#0f172a}</style></head><body><h1>Conexión no autorizada</h1><p>Pidefix solo se abre desde las redes que tiene autorizadas, y la tuya no está en la lista.</p>${detail}</body></html>`;
}

/**
 * @param {{
 *   root: string,
 *   allowed: import('node:net').BlockList,
 *   trustedProxies: import('node:net').BlockList,
 * }} options
 * @returns {import('node:http').RequestListener}
 */
export function createApp({ root, allowed, trustedProxies }) {
  const files = indexFiles(root);

  return (req, res) => {
    for (const [name, value] of Object.entries(COMMON_HEADERS)) res.setHeader(name, value);

    /** Responde y corta la conexión sin llegar a leer lo que el cliente quisiera mandar. */
    const reject = (/** @type {number} */ status, /** @type {string} */ body, type = 'text/plain; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', Connection: 'close' });
      res.end(req.method === 'HEAD' ? undefined : body, () => req.destroy());
    };

    const forwarded = req.headers['x-forwarded-for'];
    const ip = clientIp(
      req.socket.remoteAddress,
      Array.isArray(forwarded) ? forwarded.join(',') : forwarded,
      trustedProxies,
    );
    if (ip === null || !includesIp(allowed, ip)) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
      return reject(403, forbiddenPage(ip), 'text/html; charset=utf-8');
    }

    // Las tres formas de hacer llegar datos a un servidor: el método, el cuerpo y la dirección.
    const path = req.url ?? '/';
    res.setHeader('Content-Security-Policy', cspFor(path));
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return reject(405, 'Este servidor no admite envíos: solo entrega la aplicación.');
    }
    if (req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) !== 0) {
      return reject(413, 'Este servidor no admite envíos: solo entrega la aplicación.');
    }
    const entry = files.get(path);
    if (!entry) return reject(404, 'No existe.');

    res.setHeader('ETag', entry.etag);
    // Los nombres de assets/ cambian con su contenido; lo demás se revalida en cada visita.
    res.setHeader('Cache-Control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match'] === entry.etag) {
      res.writeHead(304).end();
      return;
    }

    const extension = extname(entry.file);
    res.setHeader('Content-Type', MIME[extension] ?? 'application/octet-stream');
    const gzip = COMPRESSIBLE.has(extension) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    if (COMPRESSIBLE.has(extension)) res.setHeader('Vary', 'Accept-Encoding');
    if (gzip) res.setHeader('Content-Encoding', 'gzip');
    else res.setHeader('Content-Length', entry.size);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const done = () => undefined; // Si el visitante cierra a medias, pipeline ya limpia los flujos.
    const source = createReadStream(entry.file);
    if (gzip) pipeline(source, createGzip(), res, done);
    else pipeline(source, res, done);
  };
}
