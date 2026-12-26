/**
 * Arranque de Pidefix online.
 *
 *   npm start          → servidor de verdad: solo entran las IP de server/allowed-ips.txt
 *   npm run preview    → prueba en este equipo: http://localhost:4173, sin acceso desde fuera
 *
 * Variables de entorno (guía completa en docs/online.md):
 *   PORT              puerto (8080)
 *   HOST              interfaz en la que escucha (127.0.0.1; con HTTPS propio, todas)
 *   TLS_CERT, TLS_KEY certificado y clave, si el HTTPS lo pone este servidor
 *   TRUSTED_PROXIES   IP del proxy que haya delante, separadas por comas
 *   ALLOWED_IPS_FILE  otra ruta para la lista de IP autorizadas
 */
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { BlockList } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.mjs';
import { parseIpList } from './ip.mjs';

const root = fileURLToPath(new URL('../dist-online', import.meta.url));
const local = process.argv.includes('--local');
const { env } = process;

/** @param {string} message @returns {never} */
function fail(message) {
  console.error(`\nPidefix no ha arrancado. ${message}\n`);
  process.exit(1);
}

function loopbackOnly() {
  const list = new BlockList();
  list.addSubnet('127.0.0.0', 8, 'ipv4');
  list.addAddress('::1', 'ipv6');
  return list;
}

function readAllowedIps() {
  const file = env.ALLOWED_IPS_FILE ?? fileURLToPath(new URL('allowed-ips.txt', import.meta.url));
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    fail(`Falta la lista de IP autorizadas (${file}). Copia server/allowed-ips.example.txt y pon las tuyas.`);
  }
  try {
    const { list, size } = parseIpList(text);
    if (size === 0) fail(`La lista de IP autorizadas está vacía (${file}): no podría entrar nadie.`);
    return { list, size };
  } catch (error) {
    return fail(`Revisa ${file}. ${error instanceof Error ? error.message : error}`);
  }
}

/** El proxy sí puede estar en este mismo equipo, así que aquí 127.0.0.1 vale. */
function readTrustedProxies() {
  const list = new BlockList();
  for (const ip of (env.TRUSTED_PROXIES ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    try {
      list.addAddress(ip, ip.includes(':') ? 'ipv6' : 'ipv4');
    } catch {
      fail(`TRUSTED_PROXIES: «${ip}» no es una IP.`);
    }
  }
  return list;
}

if (Boolean(env.TLS_CERT) !== Boolean(env.TLS_KEY)) fail('TLS_CERT y TLS_KEY van juntas: falta una.');
const tls = !local && env.TLS_CERT && env.TLS_KEY
  ? { cert: readFileSync(env.TLS_CERT), key: readFileSync(env.TLS_KEY) }
  : null;
const port = Number(env.PORT ?? (local ? 4173 : 8080));
const host = local ? 'localhost' : (env.HOST ?? (tls ? '::' : '127.0.0.1'));
const allowed = local ? { list: loopbackOnly(), size: 0 } : readAllowedIps();

/** @type {import('node:http').RequestListener} */
let app;
try {
  app = createApp({ root, allowed: allowed.list, trustedProxies: local ? new BlockList() : readTrustedProxies() });
} catch (error) {
  fail(`No encuentro la aplicación construida. Ejecuta antes «npm run build». (${error instanceof Error ? error.message : error})`);
}

const server = tls ? createHttpsServer(tls, app) : createHttpServer(app);
server.on('error', (error) => fail(error.message));
server.listen(port, host, () => {
  if (local) {
    console.log(`Pidefix online, en modo de prueba: http://localhost:${port} (solo desde este equipo)`);
    return;
  }
  console.log(`Pidefix online en ${tls ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port} · entradas autorizadas: ${allowed.size}`);
  if (!tls && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    console.warn('Aviso: sin HTTPS, alguien en medio de la red podría cambiar la aplicación por el camino. Ver docs/online.md.');
  }
});
