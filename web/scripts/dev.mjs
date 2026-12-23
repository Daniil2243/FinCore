import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';

const preview = process.argv.includes('--preview');
if (!preview) {
  const build = spawnSync(process.execPath, ['scripts/build.mjs', '--dev'], { stdio: 'inherit' });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const backend = new URL(process.env.FINCORE_API_PROXY ?? 'http://127.0.0.1:3000');
if (backend.protocol !== 'http:') throw new Error('FINCORE_API_PROXY must point to a local HTTP backend.');
const port = Number(process.env.FINCORE_WEB_PORT ?? 8080);
const mime = { js: 'text/javascript', css: 'text/css', map: 'application/json', svg: 'image/svg+xml', html: 'text/html' };

createServer(async (req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    const proxy = request({
      hostname: backend.hostname,
      port: backend.port || 80,
      path: req.url,
      method: req.method,
      headers: req.headers,
    }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    });
    proxy.setTimeout(15_000, () => proxy.destroy());
    proxy.on('error', () => {
      if (res.headersSent) return res.end();
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'The FinCore backend is unavailable.' }));
    });
    req.pipe(proxy);
    res.on('close', () => proxy.destroy());
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  const route = pathname === '/' ? '/index.html' : pathname;
  if (!/^\/(index\.html|mark\.svg|assets\/[A-Za-z0-9_-]+\.(js(\.map)?|css(\.map)?))$/.test(route)) {
    res.writeHead(404);
    res.end();
    return;
  }
  try {
    const body = await readFile('dist' + route);
    res.writeHead(200, { 'Content-Type': mime[route.split('.').at(-1)] + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(port, '127.0.0.1', () => console.log('FinCore web listening at http://127.0.0.1:' + port));
