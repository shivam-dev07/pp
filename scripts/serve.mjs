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
 *
 * ## The Origin header and why this gateway forwards its own
 *
 * Socket.IO's handshake is a cross-origin request as far as the game server is concerned: the browser
 * sends `Origin`, the server checks it against `CORS_ORIGINS`, and an origin that is not on the list is
 * refused. The server's default list is the Vite dev origin (`localhost:5173`), so a production build
 * served by this gateway on :8080 was refused on *every* connection - the raw upgrade got no response
 * at all, the browser reported "WebSocket is closed before the connection is established", and the host
 * screen sat on "Reconnecting…" forever.
 *
 * The gateway therefore forwards its own public origin upstream: whatever host and port a client used
 * to reach this process is, by construction, the origin that client's browser will claim. That makes a
 * single-origin deployment work without the operator having to keep `CORS_ORIGINS` in sync with `PORT`
 * by hand, which is the arrangement that broke.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

const WEB_DIR = resolve(process.env.WEB_DIR ?? 'apps/web/dist');
const API_PORT = Number(process.env.API_PORT ?? 4000);
const PORT = Number(process.env.PORT ?? 8080);
const API_HOST = process.env.API_HOST ?? '127.0.0.1';

/**
 * The origin a client reached this gateway on, taken from its Host header.
 *
 * `x-forwarded-proto` is set by an outer TLS terminator (the Tailscale funnel, nginx) and decides
 * http vs https; without it the scheme is the gateway's own. A missing Host header yields the
 * loopback origin, which matches the server's default in development.
 */
function originFor(req) {
  const host = req.headers.host ?? `127.0.0.1:${String(PORT)}`;
  const forwarded = req.headers['x-forwarded-proto'];
  const proto =
    typeof forwarded === 'string' && forwarded.length > 0 ? forwarded.split(',')[0] : 'http';
  return `${proto}://${host}`;
}

/** Rewrites the Origin on proxied requests to the gateway's own, so the server's CORS check can pass. */
function withOrigin(headers, req) {
  return { ...headers, origin: originFor(req) };
}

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
  // No inline scripts: the built app ships one module bundle, so a strict policy costs nothing and
  // removes the whole class of injected-script attacks (P11). `style-src` keeps 'unsafe-inline'
  // because React's style props emit inline declarations (radix positioning, the leaderboard medals).
  //
  // The Google Fonts origins are named explicitly rather than loosened: `fonts.ts` loads the
  // stylesheet from gstatic.googleapis, and without these entries the browser refuses it and every
  // page silently falls back to the system stack. Discovered by opening the deployed app, not by a
  // test - the CSP errors only appear in the console.
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: blob:",
      "font-src 'self' data: https://fonts.gstatic.com",
      // PeerJS cloud signalling is used only by the standalone Sunset Relay "Host QR race" button
      // (the hosted room flow never touches it). PeerJS itself is self-hosted; only its HTTPS id
      // fetch needs this one explicit host.
      "connect-src 'self' ws: wss: https://0.peerjs.com",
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
    {
      host: API_HOST,
      port: API_PORT,
      path: req.url,
      method: req.method,
      // The server's CORS allow-list must see the origin the browser actually used, not whatever the
      // operator remembered to put in the env var.
      headers: withOrigin(req.headers, req),
    },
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
  // A browser that navigates away, or a phone that loses wifi, resets the TCP connection mid-handshake.
  // Without a listener that surfaces as an unhandled 'error' event that takes the entire gateway down -
  // every room, every player - because one laptop closed a tab. Both ends get a swallow-and-close
  // handler for that reason.
  socket.on('error', () => socket.destroy());

  const upstreamReq = httpRequest({
    host: API_HOST,
    port: API_PORT,
    path: req.url,
    method: req.method,
    // Same rewrite as the HTTP proxy. Without it the upgrade gets no response at all - not a 4xx, an
    // empty socket - which is why the browser could only say "closed before the connection is
    // established".
    headers: withOrigin(req.headers, req),
  });
  upstreamReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
    upstreamSocket.on('error', () => socket.destroy());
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
