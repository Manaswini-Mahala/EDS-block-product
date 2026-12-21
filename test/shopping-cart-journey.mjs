/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export default async function runCartJourney(browser, { origin = 'http://localhost:4173' } = {}) {
  let assertions = 0;
  const screenshots = [];
  const errors = [];
  function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
  }
  for (const source of ['local', 'dummyjson']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', (error) => errors.push(error.message));
      const fixture = async (name) => (await context.request.get(`${origin}/test/${name}.html`)).text();
      const cartHTML = await fixture('shopping-cart');
      const listingHTML = await fixture('pdp-journey-listing');
      const productHTML = await fixture('pdp-journey-product');
      const id = source === 'local' ? 'cart-item' : '1';
      const path = source === 'local' ? '/local/cart' : '/cart';
      const key = `product-discovery.commerce.v3.${source}`;
      const legacyKey = `product-discovery.commerce.v1.${source}`;
      const record = {
        id: 'cart-item',
        name: 'Portable Laptop',
        description: 'Lightweight laptop for everyday work.',
        price: 10,
        stock: 5,
        availability: true,
        image: '/icons/store.svg',
      };
      let failed = false;
      let catalogueRequests = 0;
      const authored = (html) => html.replace('content="local"', `content="${source}"`);
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/data/products.json' || url.hostname === 'dummyjson.com') {
          catalogueRequests += 1;
          if (failed) return route.fulfill({ status: 503, body: 'Fixture offline' });
          const products = source === 'local' ? [record] : [{
            id: 1,
            title: record.name,
            description: record.description,
            price: record.price,
            stock: record.stock,
            thumbnail: `${origin}/icons/store.svg`,
          }];
          return route.fulfill({
            json: source === 'local' ? products
              : {
                products, total: products.length, skip: 0, limit: products.length,
              },
          });
        }
        if (url.pathname === '/data/product-enrichment.json') return route.fulfill({ json: { local: {}, dummyjson: {} } });
        if (url.pathname === '/index.plain.html') {
          return route.fulfill({
            contentType: 'text/html', body: '<div><div class="product-listing"><div><div>Currency</div><div>USD</div></div></div></div>',
          });
        }
        if (url.pathname === '/nav.plain.html') {
          return route.fulfill({
            contentType: 'text/html', body: '<div><p><a href="/">TechStore</a></p></div><div><ul><li><a href="/listing">Products</a></li></ul></div><div></div>',
          });
        }
        if (url.pathname === '/footer.plain.html') return route.fulfill({ contentType: 'text/html', body: '<div><p>TechStore</p></div>' });
        if (url.pathname === path) return route.fulfill({ contentType: 'text/html', body: authored(cartHTML) });
        if (url.pathname === '/listing') return route.fulfill({ contentType: 'text/html', body: authored(listingHTML) });
        if (url.pathname === '/product') return route.fulfill({ contentType: 'text/html', body: authored(productHTML) });
        return route.continue();
      });
      const state = () => page.evaluate(async () => (await import(new URL('/scripts/state/app-state.js', window.location.href).href)).getState());
      const mutate = (command, args = []) => page.evaluate(async ({ method, values }) => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        return store[method](...values);
      }, { method: command, values: args });
      const verified = () => page.waitForFunction(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        return store.getState().catalogueRefresh.status === 'ready';
      });
      await page.goto(`${origin}/listing`);
      await page.locator('.product-listing-add:enabled').click();
      assert((await state()).cart[0].quantity === 1, `${source}: PLP adds`);
      await page.locator('.product-listing-link').click();
      await page.locator('.product-actions-add:enabled').click();
      assert((await state()).cart[0].quantity === 2, `${source}: PDP merges`);
      await page.waitForSelector('.nav-cart-count:visible');
      assert(await page.locator('.nav-cart').getAttribute('href') === path, `${source}: header route`);
      await page.evaluate(async (productId) => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const fixtureURL = new URL('/test/commerce-guest-fixtures.js', window.location.href);
        const { default: seedHistoricalWishlist } = await import(fixtureURL.href);
        seedHistoricalWishlist(store, window.localStorage, [productId]);
      }, id);
      await page.locator('.nav-cart').click();
      await page.waitForSelector('.shopping-cart-item');
      await verified();
      const quantity = page.locator('.shopping-cart-quantity');
      await quantity.fill('3');
      await quantity.press('Enter');
      assert((await state()).cart[0].quantity === 3, `${source}: direct quantity`);
      await page.locator('.shopping-cart-decrease').click();
      await page.locator('.shopping-cart-increase').click();
      assert((await state()).cart[0].quantity === 3, `${source}: steppers`);
      await page.locator('.shopping-cart-save').click();
      assert((await state()).cart.length === 0, `${source}: save removes active line`);
      assert((await state()).wishlistIds.includes(id), `${source}: wishlist independent`);
      assert(await page.locator('.shopping-cart-saved-heading').evaluate((node) => node === document.activeElement), `${source}: save focus`);
      await page.reload();
      await page.waitForSelector('.shopping-cart-restore');
      await page.locator('.shopping-cart-restore').click();
      assert((await state()).cart[0].quantity === 1, `${source}: saved reload and restore quantity`);
      await quantity.fill('3');
      await quantity.press('Enter');
      record.price = 12;
      record.stock = 1;
      await page.locator('.shopping-cart-refresh').click();
      await verified();
      await page.waitForSelector('.shopping-cart-price-notice:visible');
      assert((await state()).cart[0].quantity === 3, `${source}: stock refresh does not clamp`);
      assert(await page.locator('.shopping-cart').getAttribute('data-checkout-eligible') === 'false', `${source}: insufficient stock blocks`);
      await page.locator('.shopping-cart-decrease').click();
      assert((await state()).cart[0].quantity === 2, `${source}: partial reduction allowed`);
      await quantity.fill('1');
      await quantity.press('Enter');
      await page.waitForFunction(() => document.querySelector('.shopping-cart').dataset.checkoutEligible === 'true');
      assert(await page.locator('.shopping-cart-line-total').textContent() === '$12.00', `${source}: latest line total`);
      assert((await state()).cart[0].referenceUnitPriceMinor === 1000, `${source}: original reference retained`);
      await page.locator('.shopping-cart-acknowledge').click();
      assert((await state()).cart[0].referenceUnitPriceMinor === 1200, `${source}: acknowledgment`);
      assert(await quantity.evaluate((node) => node === document.activeElement), `${source}: acknowledgment focus`);
      failed = true;
      await page.locator('.shopping-cart-refresh').click();
      await page.waitForFunction(() => document.querySelector('.shopping-cart-status').textContent.includes('could not be verified'));
      assert(await page.locator('.shopping-cart-line-total').textContent() === '$12.00', `${source}: stale good data retained`);
      failed = false;
      record.stock = 5;
      await page.locator('.shopping-cart-refresh').click();
      await verified();
      delete record.stock;
      await page.locator('.shopping-cart-refresh').click();
      await verified();
      assert(await page.locator('.shopping-cart').getAttribute('data-checkout-eligible') === 'false', `${source}: unknown stock blocks`);
      record.stock = 5;
      await page.locator('.shopping-cart-refresh').click();
      await verified();
      await page.evaluate(({ storageKey }) => {
        const value = JSON.parse(localStorage.getItem(storageKey));
        value.cart[0].quantity = 2;
        localStorage.setItem(storageKey, JSON.stringify(value));
        dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      }, { storageKey: key });
      await verified();
      assert((await state()).cart[0].quantity === 2, `${source}: BFCache restores saved navigation changes`);
      assert(await page.locator('.nav-cart-count').textContent() === '2', `${source}: header synchronizes`);
      for (const width of [320, 360, 600, 768, 900, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${source}: no overflow at ${width}`);
        const screenshot = `${tmpdir()}/eds-cart-${source}-${width}.png`;
        await page.screenshot({ path: screenshot, fullPage: true });
        screenshots.push(screenshot);
      }
      await quantity.focus();
      await quantity.fill('0');
      await quantity.press('Enter');
      assert((await state()).cart[0].quantity === 2, `${source}: invalid draft does not mutate State`);
      assert(await quantity.getAttribute('aria-invalid') === 'true', `${source}: accessible error`);
      await quantity.fill('1');
      await quantity.press('Enter');
      await page.locator('.shopping-cart-remove').click();
      assert(await page.locator('.shopping-cart-heading').evaluate((node) => node === document.activeElement), `${source}: removal focus`);
      await page.evaluate(({ storageKey }) => localStorage.setItem(storageKey, '{'), { storageKey: key });
      await page.reload();
      await page.waitForSelector('.shopping-cart-warning:visible');
      await mutate('addToCart', [id, 1]);
      assert(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key) === '{', `${source}: unreadable data protected`);
      await page.locator('.shopping-cart-retry-save').click();
      assert(JSON.parse(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).version === 3, `${source}: explicit recovery`);
      const legacy = JSON.stringify({
        version: 1, source, cart: [{ productId: id, quantity: 2 }], wishlistIds: [id],
      });
      await page.evaluate(({ storageKey, oldKey, value }) => {
        localStorage.removeItem(storageKey);
        localStorage.setItem(oldKey, value);
      }, { storageKey: key, oldKey: legacyKey, value: legacy });
      await page.reload();
      await page.waitForSelector('.shopping-cart-item');
      assert((await state()).cart[0].referenceUnitPriceMinor === 1200, `${source}: migrated observed baseline`);
      assert(await page.evaluate((storageKey) => localStorage.getItem(storageKey), legacyKey) === legacy, `${source}: v1 backup untouched`);
      const other = `product-discovery.commerce.v2.${source === 'local' ? 'dummyjson' : 'local'}`;
      assert(await page.evaluate((storageKey) => localStorage.getItem(storageKey), other) === null, `${source}: isolated persistence`);
      assert(catalogueRequests >= 5, `${source}: explicit catalogue revalidation`);
      const defensive = await page.evaluate(async () => {
        const { default: decorate } = await import(new URL('/blocks/shopping-cart/shopping-cart.js', window.location.href).href);
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const block = document.createElement('div');
        block.className = 'shopping-cart';
        block.innerHTML = '<div><div>Continue shopping</div><div><a href="http://[">Browse</a></div></div>';
        document.querySelector('main').append(block);
        decorate(block);
        decorate(block);
        const decorated = block.querySelectorAll('.shopping-cart-content').length === 1;
        const input = block.querySelector('.shopping-cart-quantity');
        const quantityBefore = store.getState().cart[0].quantity;
        block.remove();
        await Promise.resolve();
        input.value = '3';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const detached = store.getState().cart[0].quantity === quantityBefore;
        const minimal = document.createElement('div');
        minimal.className = 'shopping-cart';
        document.querySelector('main').append(minimal);
        decorate(minimal);
        const minimalReady = minimal.querySelectorAll('.shopping-cart-content').length === 1;
        minimal.remove();
        return { decorated, detached, minimalReady };
      });
      assert(defensive.decorated, `${source}: malformed URL and repeat decoration are safe`);
      assert(defensive.detached, `${source}: detached input cannot mutate State`);
      assert(defensive.minimalReady, `${source}: minimal block works beside another instance`);
      await mutate('moveCartItemToSaved', [id]);
      await page.locator('.shopping-cart-saved-items .shopping-cart-remove').click();
      assert(await page.locator('.shopping-cart-heading').evaluate((node) => node === document.activeElement), `${source}: last saved removal focuses visible heading`);
    } finally { await context.close(); }
  }
  assert(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
  return { assertions, screenshots, errors };
}

const direct = process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase();
if (direct) {
  const loadPlaywright = createRequire(import.meta.url);
  const { chromium } = loadPlaywright(process.argv[2]);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try { process.stdout.write(`${JSON.stringify(await runCartJourney(browser), null, 2)}\n`); } finally { await browser.close(); }
}
