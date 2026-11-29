/**
 * Single-port production gateway.
 *
 * Serves the built web app and proxies `/api/*` and `/socket.io/*` to the game server, so the whole
 * product sits on one origin. That is what makes cookies, CORS and the WebSocket upgrade simple: the
 * browser never sees a second host.
 *
 * Docker Compose puts nginx in front and this is not used there; it exists for hosts where running a
 * second web server is not practical (this deployment, and any single-process demo box).
 *
 * Usage:  node scripts/serve.mjs
 *   WEB_DIR   (default apps/web/dist)
 *   API_PORT  (default 4000)   the game server this proxies to
 *   PORT      (default 8080)   the port to listen on
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

const WEB_DIR = resolve(process.env.WEB_DIR ?? 'apps/web/dist');
const API_PORT = Number(process.env.API_PORT ?? 4000);
const PORT = Number(process.env.PORT ?? 8080);
const API_HOST = process.env.API_HOST ?? '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/** 404 rather than a traversal: the resolved path must stay inside WEB_DIR. */
function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const candidate = normalize(join(root, decoded));
  return candidate.startsWith(root) ? candidate : null;
}

const setSecurityHeaders = (res) => {
  // No inline scripts or styles: the built app ships one module bundle and one stylesheet, so a
  // strict policy costs nothing and removes the whole class of injected-script attacks (P11).
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self' ws: wss:",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'self'",
      'upgrade-insecure-requests',
    ].join('; '),
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
};

const proxy = (req, res) => {
  const upstream = httpRequest(
    { host: API_HOST, port: API_PORT, path: req.url, method: req.method, headers: req.headers },
    (upstreamRes) => {
      // Keep the server's own security headers (helmet) for API responses; just add the ones a
      // browser needs from the origin that set the cookie.
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on('error', (error) => {
    console.error('[serve] proxy error', error.message);
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, code: 'UPSTREAM_UNAVAILABLE' }));
  });
  req.pipe(upstream);
};

const server = createServer((req, res) => {
  const url = req.url ?? '/';

  if (url.startsWith('/api/') || url.startsWith('/socket.io/') || url === '/metrics') {
    setSecurityHeaders(res);
    proxy(req, res);
    return;
  }

  setSecurityHeaders(res);
  const filePath = safeJoin(WEB_DIR, url);
  if (filePath === null) {
    res.writeHead(400).end('Bad request');
    return;
  }

  const isFile = existsSync(filePath) && statSync(filePath).isFile();
  if (isFile) {
    // Hashed asset filenames are content-addressed, so they can be cached forever. Everything else
    // (index.html, sw.js, the manifest) must be revalidated or a deploy would not reach anyone.
    const hashed = url.startsWith('/assets/');
    res.setHeader('Content-Type', MIME[extname(filePath)] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    createReadStream(filePath).pipe(res);
    return;
  }

  // Service worker and manifest must still resolve if someone asks for them by bare name.
  const indexPath = join(WEB_DIR, 'index.html');
  if (!existsSync(indexPath)) {
    res.writeHead(500).end('Web build missing');
    return;
  }
  res.setHeader('Content-Type', MIME['.html']);
  res.setHeader('Cache-Control', 'no-cache');
  createReadStream(indexPath).pipe(res);
});

// Socket.IO speaks WebSocket; that upgrade has to reach the game server, not this one.
server.on('upgrade', (req, socket, head) => {
  const upstreamReq = httpRequest({
    host: API_HOST,
    port: API_PORT,
    path: req.url,
    method: req.method,
    headers: req.headers,
  });
  upstreamReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\n${Object.entries(upstreamRes.headers)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n')}\r\n\r\n`,
    );
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (head.length > 0) upstreamSocket.write(head);
    upstreamSocket.pipe(socket).pipe(upstreamSocket);
  });
  upstreamReq.on('error', () => socket.destroy());
  upstreamReq.end();
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[serve] web+api on http://0.0.0.0:${PORT} (web ${WEB_DIR}, api :${API_PORT})`);
});
