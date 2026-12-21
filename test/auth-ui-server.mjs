/* eslint-env node, es2021 */
/* eslint no-console: ["error", { "allow": ["error", "log"] }] */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export default function startAuthenticationFixtureServer() {
  const server = createServer(async (request, response) => {
    if (!['localhost:4191', '127.0.0.1:4191'].includes(request.headers.host)
      || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(403).end();
      return;
    }
    const url = new URL(request.url, 'http://localhost:4191');
    try {
      if (['/login', '/register', '/forgot-password', '/reset-password', '/test/authentication.html'].includes(url.pathname)) {
        const html = await readFile(new URL('./authentication.html', import.meta.url));
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(request.method === 'HEAD' ? undefined : html);
      } else if (url.pathname === '/' || url.pathname === '/local/cart') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(request.method === 'HEAD' ? undefined
          : '<!doctype html><html lang="en"><title>Fixture destination</title><h1>Navigation reached the selected destination</h1><p>No commerce integration is simulated.</p><a href="/login">Return to login</a> <a href="/register">Registration</a></html>');
      } else if (/^\/(?:scripts|components|blocks|styles|icons|test)\/.+\.(?:js|css|svg|woff2?)$/.test(url.pathname)) {
        const upstream = await fetch(new URL(url.pathname, 'http://localhost:3000'), { redirect: 'error' });
        response.writeHead(upstream.status, {
          'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        response.end(request.method === 'HEAD' ? undefined : Buffer.from(await upstream.arrayBuffer()));
      } else response.writeHead(404).end();
    } catch {
      console.error('AUTH_UI_FIXTURE_REQUEST_FAILED');
      if (!response.headersSent) response.writeHead(502);
      response.end();
    }
  });
  server.listen(4191, '127.0.0.1', () => {
    console.log('Authentication UI fixture listening on localhost:4191; frontend asset server must run on 3000.');
  });
  const stop = () => new Promise((resolve, reject) => {
    server.closeAllConnections();
    server.close((error) => { if (error) reject(error); else resolve(); });
  });
  server.once('error', () => { console.error('AUTH_UI_FIXTURE_STARTUP_FAILED'); process.exitCode = 1; });
  return { server, stop };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runtime = startAuthenticationFixtureServer();
  ['SIGINT', 'SIGTERM'].forEach((signal) => process.once(signal, () => {
    runtime.stop().catch(() => { console.error('AUTH_UI_FIXTURE_SHUTDOWN_FAILED'); process.exitCode = 1; });
  }));
}
