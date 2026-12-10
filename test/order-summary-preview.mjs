/* eslint-env node */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const production = process.argv.includes('--production') || process.argv.includes('--delivered');
const delivered = process.argv.includes('--delivered');
const deliveredOrigin = 'https://main--eds-block-product--manaswini-mahala.aem.page';
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
};
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    response.setHeader('Cache-Control', 'no-store');
    const deliveredData = ['/data/forms/contact-fields.json', '/data/forms/address-fields.json',
      '/data/forms/shipping-presentation.json'];
    if (delivered && (pathname === '/index.plain.html' || deliveredData.includes(pathname)
      || pathname.startsWith('/media_'))) {
      const upstream = await fetch(new URL(pathname, deliveredOrigin), {
        signal: AbortSignal.timeout(15000),
      });
      response.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      });
      response.end(Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    if (pathname === '/index.plain.html') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<div><div class="product-listing"><div><div>Currency</div><div>USD</div></div></div></div>');
      return;
    }
    if (pathname === '/nav.plain.html' || pathname === '/footer.plain.html') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<div><p>TechStore</p></div><div></div><div></div>');
      return;
    }
    const cart = pathname === '/cart' || pathname === '/local/cart';
    const checkout = pathname === '/checkout' || pathname === '/local/checkout';
    const payment = pathname === '/payment' || pathname === '/local/payment';
    const confirmation = pathname === '/order-confirmation' || pathname === '/local/order-confirmation';
    let file = resolve(root, `.${pathname}`);
    if (cart) file = resolve(root, production ? 'test/cart-page.html' : 'test/order-summary.html');
    if (checkout) file = resolve(root, production ? 'test/checkout-page.html' : 'test/checkout-integration.html');
    if (payment) file = resolve(root, 'test/payment-page.html');
    if (confirmation) file = resolve(root, 'test/order-confirmation.html');
    if (production && ['/', '/local', '/local/'].includes(pathname)) {
      file = resolve(root, 'test/pdp-journey-listing.html');
    }
    if (production && pathname === '/product') file = resolve(root, 'test/pdp-journey-product.html');
    if (relative(root, file).startsWith('..')) {
      response.writeHead(403).end();
      return;
    }
    let data = await readFile(file);
    if (checkout && delivered) {
      const upstream = await fetch(new URL(pathname, deliveredOrigin), {
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok) throw new Error('Delivered Checkout is unavailable');
      const html = await upstream.text();
      data = Buffer.from(data.toString().replace(/<main>.*?<\/main>/s, html.match(/<main>.*?<\/main>/s)?.[0] ?? '<main></main>'));
    }
    if (production && (pathname === '/' || (pathname === '/product' && url.searchParams.get('source') === 'dummyjson'))) {
      data = Buffer.from(data.toString().replace('content="local"', 'content="dummyjson"'));
    }
    if ((cart && pathname === '/local/cart') || (checkout && pathname === '/local/checkout')
      || (payment && pathname === '/local/payment')
      || (confirmation && pathname === '/local/order-confirmation')) {
      data = Buffer.from(data.toString().replace('content="dummyjson"', 'content="local"'));
    }
    response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
    response.end(data);
  } catch {
    response.writeHead(404).end('Not found');
  }
});
server.listen(Number(process.argv[2] ?? 4174), '127.0.0.1', () => {
  process.stdout.write(`Cart preview: http://localhost:${server.address().port}/local/cart\n`);
});
