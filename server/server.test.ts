import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { BlockList, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.mjs';
import { clientIp, includesIp, parseIpList } from './ip.mjs';
import { MODEL_WORKER_CSP, PAGE_CSP } from './policy.mjs';

const VISITOR = '198.51.100.7';

function listOf(...ips: string[]): BlockList {
  const list = new BlockList();
  for (const ip of ips) list.addAddress(ip, ip.includes(':') ? 'ipv6' : 'ipv4');
  return list;
}

describe('lista de IP autorizadas', () => {
  it('acepta direcciones, rangos, IPv6, comentarios y líneas vacías', () => {
    const { list, size } = parseIpList('# red\n203.0.113.25\n\n198.51.100.0/24  # oficina\r\n2001:db8:1234::/48\n');
    expect(size).toBe(3);
    expect(includesIp(list, '203.0.113.25')).toBe(true);
    expect(includesIp(list, '203.0.113.26')).toBe(false);
    expect(includesIp(list, '198.51.100.200')).toBe(true);
    expect(includesIp(list, '198.51.101.1')).toBe(false);
    expect(includesIp(list, '2001:db8:1234::9')).toBe(true);
    expect(includesIp(list, '2001:db8:1235::9')).toBe(false);
  });

  it.each(['203.0.113', '203.0.113.0/33', '203.0.113.0/', '203.0.113.0/8/8', 'oficina', '0.0.0.0/0', '::/0', '127.0.0.1', '::1'])(
    'rechaza «%s» en vez de arrancar con una lista equivocada',
    (entry) => {
      expect(() => parseIpList(`203.0.113.25\n${entry}`)).toThrow(/Línea 2/);
    },
  );
});

describe('IP real del visitante', () => {
  const proxies = listOf('127.0.0.1', '10.0.0.2');

  it('sin proxy usa la de la conexión, también si llega como IPv4 dentro de IPv6', () => {
    expect(clientIp(VISITOR, undefined, new BlockList())).toBe(VISITOR);
    expect(clientIp(`::ffff:${VISITOR}`, undefined, new BlockList())).toBe(VISITOR);
  });

  it('no se cree X-Forwarded-For si no viene de un proxy de confianza', () => {
    expect(clientIp('192.0.2.66', VISITOR, proxies)).toBeNull();
  });

  it('con proxy de confianza lee de derecha a izquierda e ignora lo que añada el visitante', () => {
    expect(clientIp('127.0.0.1', VISITOR, proxies)).toBe(VISITOR);
    expect(clientIp('127.0.0.1', `${VISITOR}, 192.0.2.66`, proxies)).toBe('192.0.2.66');
    expect(clientIp('127.0.0.1', `${VISITOR}, 10.0.0.2`, proxies)).toBe(VISITOR);
  });

  it('si el proxy no dice quién es el visitante, no entra nadie', () => {
    expect(clientIp('127.0.0.1', undefined, proxies)).toBeNull();
    expect(clientIp('127.0.0.1', 'desconocido', proxies)).toBeNull();
    expect(clientIp('127.0.0.1', '10.0.0.2', proxies)).toBeNull();
  });
});

describe('servidor', () => {
  let folder: string;
  let server: Server;
  let port: number;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'pidefix-'));
    const root = join(folder, 'app');
    for (const dir of ['assets', 'ocr']) mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, 'index.html'), '<!doctype html>Pidefix');
    writeFileSync(join(root, 'assets/pdf.worker.min-abc.mjs'), 'export {};');
    writeFileSync(join(root, 'assets/ner.worker-a_b-1.js'), 'export {};');
    writeFileSync(join(root, 'ocr/worker.min.js'), '1;');
    writeFileSync(join(root, '.oculto'), 'no');
    writeFileSync(join(folder, 'secreto.txt'), 'no');
    const app = createApp({ root, allowed: listOf(VISITOR), trustedProxies: listOf('127.0.0.1') });
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(folder, { recursive: true });
  });

  function ask(
    path: string,
    { method = 'GET', ip = VISITOR, headers = {}, body }: { method?: string; ip?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
    return new Promise((resolve, reject) => {
      const req = request({ port, host: '127.0.0.1', path, method, agent: false, headers: { 'X-Forwarded-For': ip, ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  it('entrega la aplicación a una IP autorizada', async () => {
    const res = await ask('/');
    expect(res.status).toBe(200);
    expect(res.body.toString()).toContain('Pidefix');
    expect(res.headers['content-type']).toContain('text/html');
  });

  it('a las demás les enseña un aviso con su IP y nada de la aplicación', async () => {
    for (const path of ['/', '/assets/pdf.worker.min-abc.mjs', '/no-existe']) {
      const res = await ask(path, { ip: '192.0.2.66' });
      expect(res.status).toBe(403);
      expect(res.body.toString()).toContain('192.0.2.66');
    }
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('rechaza %s', async (method) => {
    const res = await ask('/', { method, body: method === 'OPTIONS' ? undefined : 'datos' });
    expect(res.status).toBe(405);
  });

  it('rechaza un GET que lleve datos dentro o en la dirección', async () => {
    expect((await ask('/', { headers: { 'Content-Length': '5' }, body: 'datos' })).status).toBe(413);
    expect((await ask('/', { headers: { 'Transfer-Encoding': 'chunked' }, body: 'datos' })).status).toBe(413);
    expect((await ask('/?texto=datos')).status).toBe(404);
  });

  it('no entrega nada que no sea de la aplicación', async () => {
    for (const path of ['/../secreto.txt', '/%2e%2e/secreto.txt', '/assets/../../secreto.txt', '/.oculto', '/assets/']) {
      expect((await ask(path)).status, path).toBe(404);
    }
  });

  it('prohíbe conectarse a la página y al worker de PDF; los de OCR y NER, solo a este servidor', async () => {
    expect(PAGE_CSP).toContain("connect-src 'none'");
    expect(MODEL_WORKER_CSP).toContain("connect-src 'self';");
    for (const path of ['/', '/index.html', '/assets/pdf.worker.min-abc.mjs']) {
      expect((await ask(path)).headers['content-security-policy']).toContain(PAGE_CSP);
    }
    for (const path of ['/ocr/worker.min.js', '/assets/ner.worker-a_b-1.js']) {
      expect((await ask(path)).headers['content-security-policy']).toContain(MODEL_WORKER_CSP);
    }
  });

  it('no usa cookies', async () => {
    expect((await ask('/')).headers['set-cookie']).toBeUndefined();
  });

  it('comprime, valida la caché y contesta a HEAD sin cuerpo', async () => {
    const zipped = await ask('/', { headers: { 'Accept-Encoding': 'gzip' } });
    expect(gunzipSync(zipped.body).toString()).toContain('Pidefix');
    expect((await ask('/', { headers: { 'If-None-Match': zipped.headers.etag ?? '' } })).status).toBe(304);
    expect((await ask('/assets/ner.worker-a_b-1.js')).headers['cache-control']).toContain('immutable');
    const head = await ask('/', { method: 'HEAD' });
    expect([head.status, head.body.length]).toEqual([200, 0]);
  });
});
