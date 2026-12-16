/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export default async function runOrderJourney(browser, { origin = 'http://localhost:4173' } = {}) {
  let assertions = 0;
  const screenshots = [];
  const errors = [];
  const assert = (condition, message) => {
    assertions += 1;
    if (!condition) throw new Error(message);
  };
  for (const source of ['local', 'dummyjson']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', (error) => errors.push(error.message));
      const fixture = await (await context.request.get(`${origin}/test/order-summary.html`)).text();
      const body = fixture.replace('content="dummyjson"', `content="${source}"`);
      const id = source === 'local' ? 'order-item' : '1';
      const path = source === 'local' ? '/local/cart' : '/cart';
      const key = `product-discovery.checkout-preferences.v1.${source}`;
      const cartKey = `product-discovery.commerce.v2.${source}`;
      let price = 100;
      let stock = 10;
      let unavailable = false;
      let configurationFailure = '';
      let configurationRequests = 0;
      await context.addInitScript(({ storageKey, productId }) => {
        if (sessionStorage.getItem('order-initialized')) return;
        localStorage.setItem(storageKey, JSON.stringify({
          version: 2,
          source: storageKey.endsWith('.local') ? 'local' : 'dummyjson',
          cart: [{ productId, quantity: 2, referenceUnitPriceMinor: 10000 }],
          wishlistIds: [],
          savedForLaterIds: [],
        }));
        sessionStorage.setItem('order-initialized', 'true');
      }, { storageKey: cartKey, productId: id });
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/data/coupons.json') {
          configurationRequests += 1;
          if (configurationFailure === 'unavailable') return route.fulfill({ status: 503, body: 'Offline' });
          if (configurationFailure === 'malformed') return route.fulfill({ contentType: 'application/json', body: '{' });
          if (configurationFailure === 'invalid') return route.fulfill({ json: { version: 1, coupons: [{}] } });
        }
        if (url.pathname === '/data/products.json' || url.hostname === 'dummyjson.com') {
          if (unavailable) return route.fulfill({ status: 503, body: 'Offline' });
          const product = source === 'local'
            ? {
              id, name: 'Portable Laptop', price, stock, availability: true, image: '/icons/store.svg',
            }
            : {
              id: 1, title: 'Portable Laptop', price, stock, thumbnail: `${origin}/icons/store.svg`, discountPercentage: 50,
            };
          return route.fulfill({
            json: source === 'local' ? [product]
              : {
                products: [product], total: 1, skip: 0, limit: 1,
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
            contentType: 'text/html', body: '<div><p><a href="/">TechStore</a></p></div><div><ul><li><a href="/">Products</a></li></ul></div><div></div>',
          });
        }
        if (url.pathname === '/footer.plain.html') return route.fulfill({ contentType: 'text/html', body: '<div><p>TechStore</p></div>' });
        if (url.pathname === path) return route.fulfill({ contentType: 'text/html', body });
        return route.continue();
      });
      const mutate = (method, args = []) => page.evaluate(async ({ command, values }) => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        return store[command](...values);
      }, { command: method, values: args });
      const state = () => mutate('getState');
      const ready = () => page.waitForFunction(() => document.querySelector('.order-summary')?.dataset.calculationValid === 'true');
      await page.goto(`${origin}${path}`);
      await ready();
      assert(await page.locator('.order-summary-total').textContent() === '$236.00', `${source}: initial total`);
      assert(await page.locator('.hero-banner h1').textContent() === 'Cart', `${source}: authored heading`);
      assert(await page.locator('.hero-banner').count() === 1, `${source}: one Hero`);
      assert(await page.locator('.checkout-progress [aria-current="step"]').textContent().then((text) => text.includes('Cart')), `${source}: current-step semantics`);
      assert(await page.locator('.checkout-progress a').count() === 0, `${source}: no workflow bypass links`);
      assert(await page.locator('.order-summary-proceed').isEnabled(), `${source}: verified Cart can proceed to Checkout`);
      assert(await page.locator('.order-summary .shopping-cart-item').count() === 0, `${source}: no duplicate product list`);
      await page.locator('.order-summary-coupon-input').fill('bad code!');
      await page.locator('.order-summary-apply').click();
      await page.locator('.order-summary-heading').click();
      await mutate('setSort', ['name-asc']);
      assert(await page.locator('.order-summary-coupon-input').inputValue() === 'bad code!', `${source}: malformed input survives unrelated render`);
      assert(await page.locator('.order-summary-coupon-input').getAttribute('aria-invalid') === 'true', `${source}: malformed syntax has inline validation`);
      await page.locator('.order-summary-coupon-input').fill('BAD');
      await page.locator('.order-summary-apply').click();
      await page.waitForFunction(() => document.querySelector('.order-summary-coupon-input')?.getAttribute('aria-invalid') === 'true');
      assert(await page.locator('.order-summary-coupon-input').inputValue() === 'BAD', `${source}: invalid draft retained`);
      assert(await page.locator('.order-summary-remove-coupon').isHidden(), `${source}: invalid coupon has no Remove action`);
      assert(await page.locator('.toast-notification[data-type="success"]').count() === 0,
        `${source}: invalid coupon has no success notification`);
      assert(await page.locator('.order-summary-total').textContent() === '$236.00', `${source}: invalid attempt leaves totals unchanged`);
      assert(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key) === null, `${source}: invalid code is not persisted`);
      await page.locator('.order-summary-coupon-input').fill('COUPON');
      await page.locator('.order-summary-apply').click();
      await page.waitForFunction(() => document.querySelector('.order-summary-total')?.textContent === '$212.40');
      await page.locator('.toast-notification:not([hidden])').waitFor();
      assert(await page.locator('.toast-notification-message').textContent() === 'COUPON has been applied.',
        `${source}: validated success notification`);
      await page.locator('.order-summary-coupon-input').fill('BAD');
      await page.locator('.order-summary-apply').click();
      await page.waitForFunction(() => document.querySelector('.order-summary-coupon-input')?.getAttribute('aria-invalid') === 'true');
      assert(await page.locator('.order-summary-total').textContent() === '$212.40', `${source}: failed replacement retains discount`);
      assert((await state()).checkout.appliedCoupon.definition.code === 'COUPON', `${source}: failed replacement retains active coupon`);
      assert(JSON.parse(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).couponCode === 'COUPON', `${source}: failed replacement leaves persisted preference`);
      await page.locator('.order-summary-remove-coupon').click();
      await ready();
      assert(await page.locator('.order-summary-total').textContent() === '$236.00', `${source}: removing valid coupon restores total`);
      assert(await page.locator('.order-summary-coupon-input').inputValue() === '', `${source}: remove clears input`);
      assert(JSON.parse(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).couponCode === null, `${source}: removal clears persisted preference`);
      await page.locator('.order-summary-coupon-input').fill('tech10');
      await page.locator('.order-summary-apply').click();
      await page.waitForFunction(() => document.querySelector('.order-summary-total')?.textContent === '$212.40');
      assert((await state()).checkout.coupon.status === 'valid', `${source}: coupon validated`);
      assert(configurationRequests === 1, `${source}: configuration shared across attempts and rules`);
      assert(await page.locator('.order-summary-discount').textContent() === '-$20.00', `${source}: coupon selling price not double-discounted`);
      await mutate('setCartQuantity', [id, 3]);
      await page.waitForFunction(() => document.querySelector('.order-summary-total')?.textContent === '$318.60');
      assert((await state()).checkout.coupon.status === 'valid', `${source}: quantity change revalidated`);
      await page.reload();
      await ready();
      assert(await page.locator('.order-summary-total').textContent() === '$318.60', `${source}: preferences restored/revalidated`);
      await page.locator('.order-summary-remove-coupon').click();
      await ready();
      assert(await page.locator('.order-summary-total').textContent() === '$354.00', `${source}: removal restores totals`);
      assert(await page.locator('.order-summary-coupon-input').evaluate((node) => node === document.activeElement), `${source}: remove restores focus`);
      await page.locator('.order-summary-coupon-input').fill('BAD');
      await page.locator('.order-summary-apply').click();
      await page.waitForFunction(() => document.querySelector('.order-summary-coupon-input')?.getAttribute('aria-invalid') === 'true');
      assert((await state()).checkout.coupon.status === 'invalid', `${source}: invalid coupon feedback`);
      const raced = await page.evaluate(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const first = store.applyCoupon('TECH10');
        const duplicate = store.applyCoupon('TECH10');
        store.removeCoupon();
        await first;
        return {
          coalesced: first === duplicate,
          code: store.getState().checkout.appliedCoupon?.definition.code ?? null,
        };
      });
      assert(raced.coalesced && raced.code === null, `${source}: duplicate and stale response guards`);
      await page.locator('.order-summary-coupon-input').fill('TECH10');
      await page.locator('.order-summary-apply').click();
      await ready();
      const beforeHero = await page.locator('.hero-banner').innerHTML();
      price = 120;
      await mutate('refreshProducts');
      await ready();
      assert(await page.locator('.order-summary-total').textContent() === '$382.32', `${source}: latest catalogue price`);
      assert((await state()).cart[0].referenceUnitPriceMinor === 10000, `${source}: notification baseline preserved`);
      assert(await page.locator('.order-summary').getAttribute('data-merchandise-eligible') === 'true', `${source}: price notice does not block merchandise`);
      stock = 1;
      await mutate('refreshProducts');
      await ready();
      assert((await state()).cart[0].quantity === 3, `${source}: stock does not clamp quantities`);
      assert(await page.locator('.order-summary').getAttribute('data-merchandise-eligible') === 'false', `${source}: stock blocks eligibility`);
      stock = 10;
      await mutate('refreshProducts');
      await ready();
      unavailable = true;
      await mutate('refreshProducts').catch(() => {});
      assert(await page.locator('.order-summary').getAttribute('data-merchandise-eligible') === 'false', `${source}: stale catalogue blocks`);
      unavailable = false;
      await mutate('refreshProducts');
      await ready();
      assert(await page.locator('.hero-banner').innerHTML() === beforeHero, `${source}: commerce updates do not overwrite Hero`);
      for (const width of [320, 360, 600, 768, 900, 1280, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        const layout = await page.evaluate(() => {
          const cart = document.querySelector('.shopping-cart-wrapper').getBoundingClientRect();
          const summary = document.querySelector('.order-summary-wrapper').getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth > window.innerWidth,
            sideBySide: Math.abs(cart.top - summary.top) < 2,
            cartWidth: cart.width,
            summaryWidth: summary.width,
          };
        });
        assert(!layout.overflow, `${source}: no overflow at ${width}`);
        const progress = await page.locator('.checkout-progress').evaluate((block) => {
          const steps = [...block.querySelectorAll('li')];
          const rects = steps.map((step) => {
            const marker = step.querySelector('.checkout-progress-marker').getBoundingClientRect();
            const label = step.querySelector('.checkout-progress-label').getBoundingClientRect();
            const item = step.getBoundingClientRect();
            const connector = getComputedStyle(step, '::after');
            return {
              marker, label, item, connector,
            };
          });
          const aligned = rects.every(({ marker, label, item }) => label.left >= marker.right
            && label.right <= item.right + 1
            && Math.abs(marker.top + marker.height / 2 - label.top - label.height / 2) < 1);
          const connected = rects.every(({
            marker, label, item, connector,
          }, index) => {
            if (index === rects.length - 1) return connector.content === 'none';
            return connector.content === '""' && parseFloat(connector.height) === 2
              && parseFloat(connector.width) >= 16
              && item.right - parseFloat(connector.width) >= label.right
              && item.right < rects[index + 1].marker.left
              && Math.abs(item.top + item.height / 2 - marker.top - marker.height / 2) < 1;
          });
          return {
            aligned,
            connected,
            height: block.getBoundingClientRect().height,
            currentCount: block.querySelectorAll('[aria-current="step"]').length,
            hasLeadingConnector: steps.some((step) => getComputedStyle(step, '::before').content !== 'none'),
          };
        });
        assert(progress.aligned && !progress.hasLeadingConnector, `${source}: labels beside circles and no leading connector at ${width}`);
        assert(progress.currentCount === 1, `${source}: aria-current retained at ${width}`);
        if (width >= 900) {
          assert(progress.connected, `${source}: centered between-step connectors at ${width}`);
          assert(progress.height <= 40, `${source}: compact desktop progress at ${width}`);
        }
        assert(layout.sideBySide === (width >= 900), `${source}: responsive pairing at ${width}`);
        if (width >= 900) assert(Math.abs(layout.cartWidth / layout.summaryWidth - 2) < 0.1, `${source}: two-thirds proportion`);
        const screenshot = `${tmpdir()}/eds-order-${source}-${width}.png`;
        await page.screenshot({ path: screenshot, fullPage: true });
        screenshots.push(screenshot);
      }
      const duplicatesStack = await page.evaluate(() => {
        const section = document.querySelector('.shopping-cart-container.order-summary-container');
        const duplicate = section.querySelector('.shopping-cart-wrapper').cloneNode(true);
        section.append(duplicate);
        const children = [...section.children].map((node) => node.getBoundingClientRect());
        const stacked = children.every((rect) => Math.abs(rect.left - children[0].left) < 1
          && Math.abs(rect.width - children[0].width) < 1);
        duplicate.remove();
        return stacked;
      });
      assert(duplicatesStack, `${source}: ambiguous duplicate pairs stack`);
      await mutate('moveCartItemToSaved', [id]);
      await ready();
      assert(await page.locator('.order-summary-total').textContent() === '$0.00', `${source}: Saved excluded`);
      assert(await page.locator('.order-summary').getAttribute('data-merchandise-eligible') === 'false', `${source}: empty cart blocked`);
      await mutate('restoreSavedItem', [id]);
      await ready();
      assert((await state()).cart[0].quantity === 1, `${source}: Saved restore quantity one`);
      await page.evaluate((storageKey) => localStorage.setItem(storageKey, '{'), key);
      await page.reload();
      await page.waitForSelector('.order-summary-retry-save:visible');
      await mutate('applyCoupon', ['TECH10']);
      assert(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key) === '{', `${source}: unreadable preferences protected`);
      await page.locator('.order-summary-retry-save').click();
      assert(JSON.parse(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).version === 1, `${source}: explicit preference recovery`);
      const other = `product-discovery.checkout-preferences.v1.${source === 'local' ? 'dummyjson' : 'local'}`;
      assert(await page.evaluate((storageKey) => localStorage.getItem(storageKey), other) === null, `${source}: source isolation`);
      assert(JSON.parse(await page.evaluate((storageKey) => localStorage.getItem(storageKey), cartKey)).version === 2, `${source}: commerce v2 unchanged`);
      await page.evaluate((storageKey) => {
        window.orderSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function write(name, value) {
          if (name === storageKey) throw new DOMException('Denied', 'QuotaExceededError');
          return window.orderSetItem.call(this, name, value);
        };
      }, key);
      await mutate('applyCoupon', ['COUPON']);
      assert((await state()).checkout.persistence.writeStatus === 'storage-error', `${source}: write failure diagnostics`);
      assert((await state()).checkout.appliedCoupon.definition.code === 'COUPON', `${source}: failed save retains session choice`);
      assert(await page.locator('.order-summary').getAttribute('data-calculation-valid') === 'true', `${source}: save failure is not a pricing failure`);
      await page.evaluate(() => { Storage.prototype.setItem = window.orderSetItem; });
      await page.locator('.order-summary-retry-save').click();
      assert((await state()).checkout.persistence.writeStatus === 'success', `${source}: explicit save retry`);
      const repeated = await page.evaluate(async () => {
        const { default: decorate } = await import(new URL('/blocks/order-summary/order-summary.js', window.location.href).href);
        const block = document.querySelector('.order-summary');
        decorate(block);
        decorate(block);
        return block.querySelectorAll('.order-summary-content').length;
      });
      assert(repeated === 1, `${source}: idempotent decoration`);
      const detached = await page.evaluate(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const { default: decorate } = await import(new URL('/blocks/order-summary/order-summary.js', window.location.href).href);
        const block = document.querySelector('.order-summary');
        const parent = block.parentElement;
        const before = store.getState().checkout.appliedCoupon;
        block.remove();
        await new Promise((resolve) => { queueMicrotask(resolve); });
        block.querySelector('input').value = 'TECH10';
        block.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        const unchanged = store.getState().checkout.appliedCoupon === before;
        parent.append(block);
        decorate(block);
        return unchanged;
      });
      assert(detached, `${source}: detached controls cannot mutate State`);
      await ready();
      assert(await page.locator('.order-summary-content').count() === 1, `${source}: reconnect reuses DOM`);
      price = 3000;
      await mutate('refreshProducts');
      await ready();
      assert(await page.locator('.order-summary-discount').textContent() === '-$300.00', `${source}: COUPON is uncapped above USD200`);
      await mutate('applyCoupon', ['TECH10']);
      assert(await page.locator('.order-summary-discount').textContent() === '-$200.00', `${source}: TECH10 remains capped`);
      for (const failure of ['unavailable', 'malformed', 'invalid']) {
        configurationFailure = failure;
        await page.reload();
        await page.waitForFunction(() => document.querySelector('.order-summary-coupon-input')?.getAttribute('aria-invalid') === 'true');
        assert((await state()).checkout.appliedCoupon === null, `${source}: ${failure} configuration grants no coupon`);
        assert(await page.locator('.order-summary-remove-coupon').isHidden(), `${source}: ${failure} configuration has no Remove action`);
        assert(await page.locator('.order-summary-discount').textContent() === '$0.00', `${source}: ${failure} configuration has no fallback discount`);
      }
      configurationFailure = '';
      await page.locator('.order-summary-apply').click();
      await page.waitForFunction(() => document.querySelector('.order-summary-discount')?.textContent === '-$200.00');
      assert((await state()).checkout.coupon.status === 'valid', `${source}: explicit configuration retry succeeds`);
    } finally { await context.close(); }
  }
  assert(errors.length === 0, errors.join('; '));
  return { assertions, screenshots, errors };
}

const direct = process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase();
if (direct) {
  const load = createRequire(import.meta.url);
  const { chromium } = load(process.argv[2]);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try { process.stdout.write(`${JSON.stringify(await runOrderJourney(browser), null, 2)}\n`); } finally { await browser.close(); }
}
