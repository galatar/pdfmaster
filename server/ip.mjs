/** Direcciones autorizadas y averiguación de la IP real del visitante. */
import { BlockList, isIP } from 'node:net';

/** «::ffff:192.0.2.1» (IPv4 vista desde un socket IPv6) → «192.0.2.1». @param {string} ip */
export function normalizeIp(ip) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip.trim());
  return mapped ? mapped[1] : ip.trim();
}

/** @param {string} ip */
function family(ip) {
  return isIP(ip) === 6 ? 'ipv6' : 'ipv4';
}

/** @param {string} ip */
export function isLoopback(ip) {
  return ip === '::1' || (isIP(ip) === 4 && ip.startsWith('127.'));
}

/**
 * Lee una lista de IP o rangos CIDR, uno por línea; «#» inicia un comentario. Una línea mal
 * escrita lanza un error: es mejor no arrancar que arrancar con una lista distinta de la que
 * se quería.
 * @param {string} text
 */
export function parseIpList(text) {
  const list = new BlockList();
  let size = 0;
  text.split(/\r?\n/).forEach((raw, index) => {
    const entry = raw.replace(/#.*/, '').trim();
    if (!entry) return;
    const [ip, prefix, ...rest] = entry.split('/');
    const max = isIP(ip) === 6 ? 128 : 32;
    const bits = prefix === undefined ? max : /^\d+$/.test(prefix) ? Number(prefix) : NaN;
    if (!isIP(ip) || rest.length > 0 || !(bits >= 0 && bits <= max)) {
      throw new Error(`Línea ${index + 1}: «${entry}» no es una IP ni un rango válido.`);
    }
    if (bits === 0) {
      throw new Error(`Línea ${index + 1}: «${entry}» autorizaría a todo internet.`);
    }
    if (isLoopback(ip)) {
      // Detrás de un proxy en la misma máquina, todas las visitas llegan desde 127.0.0.1.
      throw new Error(
        `Línea ${index + 1}: «${entry}» es este mismo equipo y, detrás de un proxy, dejaría ` +
          'entrar a cualquiera. Para probar en este equipo usa «npm run preview».',
      );
    }
    list.addSubnet(ip, bits, family(ip));
    size += 1;
  });
  return { list, size };
}

/** @param {BlockList} list @param {string} ip */
export function includesIp(list, ip) {
  return isIP(ip) !== 0 && list.check(ip, family(ip));
}

/**
 * IP real del visitante, o null si no se puede saber con seguridad. X-Forwarded-For la escribe
 * cualquiera, así que solo se cree cuando la conexión llega de un proxy de confianza, y se lee
 * de derecha a izquierda: lo que hay a la izquierda de la primera IP desconocida puede ser falso.
 * @param {string | undefined} socketIp
 * @param {string | undefined} forwardedFor
 * @param {BlockList} trustedProxies
 */
export function clientIp(socketIp, forwardedFor, trustedProxies) {
  const peer = normalizeIp(socketIp ?? '');
  if (!isIP(peer)) return null;
  if (!includesIp(trustedProxies, peer)) {
    // Hay un proxy delante que nadie ha declarado: la IP que vemos es la suya, no la del visitante.
    return forwardedFor === undefined ? peer : null;
  }
  const hops = (forwardedFor ?? '').split(',').map(normalizeIp);
  for (const hop of hops.reverse()) {
    if (!isIP(hop)) return null;
    if (!includesIp(trustedProxies, hop)) return hop;
  }
  return null;
}
