/* eslint-env node */
/* eslint-disable no-restricted-syntax, no-await-in-loop, import/no-dynamic-require */
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export default async function runShippingJourney(browser, { origin = 'http://localhost:4176' } = {}) {
  const report = {
    assertions: 0, layouts: [], screenshots: [], errors: [], submissions: [],
  };
  const assert = (condition, message) => {
    report.assertions += 1;
    if (!condition) throw new Error(message);
  };
  const captured = JSON.parse(await readFile(new URL('./fixtures/shipping-da-presentation.json', import.meta.url)));
  for (const source of ['local', 'dummyjson']) {
    const context = await browser.newContext();
    try {
      let long = false;
      let configurationFailure = false;
      let configurationRequests = 0;
      let catalogueRequests = 0;
      let rateRequests = 0;
      let catalogueFailure = false;
      let rateFailure = false;
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.clock.install({ time: new Date() });
      page.on('pageerror', (error) => report.errors.push(error.message));
      page.on('request', (request) => {
        if (request.method() !== 'GET') report.submissions.push(request.url());
      });
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/test/fixtures/shipping-da-presentation.json') {
          configurationRequests += 1;
          if (configurationFailure) return route.fulfill({ status: 503, body: 'Unavailable' });
          const sheet = structuredClone(captured);
          if (long) {
            sheet.data.forEach((row) => {
              row.label = `${row.label} ${'Long delivery label '.repeat(7)}`;
              row.description = 'Long authored description with punctuation and additional delivery information. '.repeat(7);
            });
          }
          return route.fulfill({ json: sheet });
        }
        if (url.pathname === '/data/products.json' || url.hostname === 'dummyjson.com') {
          catalogueRequests += 1;
          if (catalogueFailure) return route.fulfill({ status: 503, body: 'Unavailable' });
          return route.fulfill({
            json: source === 'local'
              ? [{
                id: 'item', name: 'Test Product', price: 100, stock: 10, availability: true,
              }]
              : {
                products: [{
                  id: 1, title: 'Test Product', price: 100, stock: 10,
                }],
                total: 1,
                skip: 0,
                limit: 1,
              },
          });
        }
        if (url.pathname === '/data/product-enrichment.json') {
          return route.fulfill({ json: { local: {}, dummyjson: {} } });
        }
        if (url.hostname === 'api.frankfurter.dev') {
          rateRequests += 1;
          if (rateFailure) return route.fulfill({ status: 503, body: 'Unavailable' });
          return route.fulfill({
            json: [['INR', 83.12345], ['EUR', 0.92345], ['GBP', 0.78123]].map(([quote, rate]) => ({
              base: 'USD', quote, rate, date: new Date().toISOString().slice(0, 10),
            })),
          });
        }
        return route.continue();
      });
      const ready = () => page.waitForSelector('.shipping-method[data-preferences-status="ready"]');
      const priced = () => page.waitForFunction(() => {
        const status = document.querySelector('.shipping-method-price-status');
        return status?.hidden;
      });
      const selection = () => page.locator('.shipping-method-radio:checked').first().inputValue();
      const mutate = (command, args = []) => page.evaluate(async ({ method, values }) => {
        const state = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        return state[method](...values);
      }, { method: command, values: args });
      const inspect = async (label) => {
        const layout = await page.evaluate(() => {
          const block = document.querySelector('.shipping-method');
          const options = [...block.querySelectorAll('.shipping-method-option')];
          const rectangles = options.map((node) => node.getBoundingClientRect());
          const overlaps = options.some((node) => {
            const text = node.querySelector('.shipping-method-text').getBoundingClientRect();
            const price = node.querySelector('.shipping-method-charge').getBoundingClientRect();
            return text.left < price.right && text.right > price.left
              && text.top < price.bottom && text.bottom > price.top;
          });
          return {
            width: block.clientWidth,
            overflow: document.documentElement.scrollWidth > window.innerWidth
              || block.scrollWidth > block.clientWidth,
            stacked: rectangles.every((rect, index) => (
              !index || rect.top >= rectangles[index - 1].bottom
            )),
            usable: rectangles.every((rect) => rect.height >= 44),
            overlaps,
          };
        });
        assert(!layout.overflow, `${source}/${label}: no overflow`);
        assert(layout.stacked && layout.usable && !layout.overlaps, `${source}/${label}: stacked usable cards`);
        report.layouts.push({ source, label, ...layout });
      };
      await page.goto(`${origin}/test/shipping-method.html?source=${source}`);
      await ready(); await priced();
      assert(await selection() === 'standard', `${source}: Standard default`);
      assert(await page.locator('.shipping-method-charge').allTextContents().then((text) => text.join('|')) === 'Free|$9.99|$14.99', `${source}: canonical charges`);
      assert(catalogueRequests === 1 && configurationRequests === 1, `${source}: one initialization/configuration request`);
      await page.locator('.shipping-method-radio[value="standard"]').focus();
      await page.keyboard.press('ArrowDown');
      assert(await selection() === 'express', `${source}: native arrow selection`);
      const original = await page.locator('.shipping-method-radio[value="express"]').elementHandle();
      await page.selectOption('#currency', 'EUR'); await priced();
      assert(await original.evaluate((node) => document.activeElement === node), `${source}: repricing preserves radio focus`);
      assert(await original.evaluate((node) => node.isConnected), `${source}: radio survives repricing`);
      await page.getByRole('button', { name: 'Add instance', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.shipping-method[data-preferences-status=ready]').length === 2);
      assert(await page.locator('.shipping-method-radio:checked').count() === 2, `${source}: shared selection`);
      const names = await page.locator('.shipping-method-options').evaluateAll((nodes) => nodes.map((node) => node.querySelector('input').name));
      assert(new Set(names).size === 2, `${source}: independent native group names`);
      await page.locator('.shipping-method').last().locator('[value="same-day"]').check();
      assert(await page.locator('.shipping-method-radio:checked').evaluateAll((nodes) => nodes.every((node) => node.value === 'same-day')), `${source}: all instances synchronized`);
      assert(configurationRequests === 1 && catalogueRequests === 1, `${source}: instances reuse requests`);
      await page.locator('.shipping-method').last().evaluate((node) => node.remove());
      await page.locator('#integration').check();
      await page.waitForSelector('.order-summary[data-calculation-valid=true]');
      for (const code of ['USD', 'INR', 'EUR', 'GBP']) {
        await page.selectOption('#currency', code); await priced();
        for (const id of ['standard', 'express', 'same-day']) {
          await page.locator(`.shipping-method-radio[value="${id}"]`).check();
          const consistent = await page.evaluate(async (methodId) => {
            const { getDiscoveryPricing } = await import(new URL('/scripts/controllers/product-discovery-context.js', window.location.href).href);
            const { default: createCurrencyService } = await import(new URL('/scripts/services/currency-service.js', window.location.href).href);
            const { selectOrder } = await import(new URL('/scripts/selectors/order-selectors.js', window.location.href).href);
            const state = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
            const service = createCurrencyService();
            const snapshot = state.getState();
            const pricing = getDiscoveryPricing(document).getSnapshot();
            const order = selectOrder(snapshot, pricing, snapshot.checkout, service);
            const displayed = document.querySelector('.order-summary-shipping').textContent;
            const card = document.querySelector(`.shipping-method-radio[value="${methodId}"]`).closest('label').querySelector('.shipping-method-charge').textContent;
            const locale = document.documentElement.lang;
            const total = document.querySelector('.order-summary-total').textContent;
            return displayed === service.formatMoney(order.display.shipping, locale)
              && (methodId === 'standard' ? card === 'Free' : card === displayed)
              && total === service.formatMoney(order.display.total, locale)
              && order.canProceed === true;
          }, id);
          assert(consistent, `${source}/${code}/${id}: shared charge and reconciled total`);
        }
      }
      assert(rateRequests === 1, `${source}: one shared rate batch`);
      await page.locator('#unavailable-pricing').check();
      await page.waitForSelector('.shipping-method-retry-pricing:not([hidden])');
      assert(await page.locator('.order-summary').getAttribute('data-calculation-valid') === 'false', `${source}: unavailable totals stay invalid`);
      await page.locator('.shipping-method-radio[value="express"]').check();
      assert(await selection() === 'express', `${source}: pricing failure does not block preference`);
      assert(await page.locator('.shipping-method-charge').allTextContents().then((text) => text.join('|')) === 'Free|Price unavailable|Price unavailable', `${source}: no misleading zero/USD fallback`);
      await page.locator('#unavailable-pricing').uncheck(); await priced();
      for (const width of [320, 390, 600, 768, 900, 1024, 1280, 1600]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const mode of ['standard', 'same-day', 'unavailable']) {
          if (mode === 'unavailable') {
            await page.locator('#unavailable-pricing').check();
            await page.waitForSelector('.shipping-method-retry-pricing:not([hidden])');
          } else {
            await page.locator('#unavailable-pricing').uncheck(); await priced();
            await page.locator(`.shipping-method-radio[value="${mode}"]`).check();
          }
          await inspect(`${width}/${mode}`);
        }
        await page.locator('#unavailable-pricing').uncheck(); await priced();
        if ([390, 1280].includes(width)) {
          const path = `${tmpdir()}/eds-shipping-${source}-${width}.png`;
          await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
        }
      }
      await page.setViewportSize({ width: 1280, height: 1000 });
      for (const width of [400, 500, 600, 700]) {
        await page.selectOption('#container-width', `${width}px`);
        for (const mode of ['standard', 'same-day', 'unavailable']) {
          if (mode === 'unavailable') {
            await page.locator('#unavailable-pricing').check();
            await page.waitForSelector('.shipping-method-retry-pricing:not([hidden])');
          } else {
            await page.locator('#unavailable-pricing').uncheck(); await priced();
            await page.locator(`.shipping-method-radio[value="${mode}"]`).check();
          }
          await inspect(`container-${width}/${mode}`);
        }
      }
      long = true;
      await page.goto(`${origin}/test/shipping-method.html?source=${source}`); await ready(); await priced();
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.locator('.shipping-method-charge').nth(1).evaluate((node) => { node.textContent = 'INR 123,456,789,012,345.99'; });
        await inspect(`long-${width}`);
      }
      const longPath = `${tmpdir()}/eds-shipping-${source}-long.png`;
      await page.screenshot({ path: longPath, fullPage: true }); report.screenshots.push(longPath);
      long = false;
      await page.selectOption('#restore-method', 'same-day');
      await page.getByRole('button', { name: 'Reload with saved selection', exact: true }).click();
      await ready(); await priced();
      assert(await selection() === 'same-day', `${source}: restored preference beats Standard`);
      await page.evaluate(() => {
        const originalSet = Storage.prototype.setItem;
        window.restoreStorage = () => { Storage.prototype.setItem = originalSet; };
        Storage.prototype.setItem = () => { throw new Error('Denied'); };
      });
      await page.locator('.shipping-method-radio[value="express"]').check();
      assert(await page.locator('.shipping-method-save-status').isVisible(), `${source}: explicit save failure`);
      assert(await selection() === 'express', `${source}: failed save retains session choice`);
      await page.evaluate(() => window.restoreStorage());
      await page.getByRole('button', { name: 'Retry saving preferences', exact: true }).click();
      assert(await page.locator('.shipping-method-save-status').isHidden(), `${source}: save recovery`);
      const detached = await page.locator('.shipping-method').evaluateHandle((node) => { node.remove(); return node; });
      await detached.evaluate((node) => node.querySelector('[value="standard"]').click());
      assert((await mutate('getState')).checkout.shippingMethodId === 'express', `${source}: detached controls inert`);
      await detached.evaluate(async (node) => {
        document.getElementById('shipping-preview').append(node);
        const { default: decorate } = await import(new URL('/blocks/shipping-method/shipping-method.js', window.location.href).href);
        decorate(node); decorate(node);
      });
      await ready();
      assert(await page.locator('.shipping-method fieldset').count() === 1, `${source}: repeat/reconnect guard`);
      configurationFailure = true;
      await page.reload();
      await page.waitForSelector('.shipping-method[data-shipping-status=error]');
      assert(await page.locator('.shipping-method input').count() === 0, `${source}: no invented fallback methods`);
      configurationFailure = false;
      await page.getByRole('button', { name: 'Retry loading shipping methods', exact: true }).click();
      await ready(); await priced();
      assert(await selection() === 'express', `${source}: config failure preserves saved selection`);
      catalogueFailure = true;
      await page.reload();
      await page.waitForSelector('.shipping-method-retry-catalogue:not([hidden])');
      assert(await page.locator('.shipping-method-radio:checked').count() === 0, `${source}: no premature Standard while restoration unavailable`);
      catalogueFailure = false;
      await page.getByRole('button', { name: 'Retry loading preferences', exact: true }).click();
      await ready(); await priced();
      assert(await selection() === 'express', `${source}: catalogue recovery restores selection`);
      assert(await page.locator('.shipping-method .icon img').evaluateAll((nodes) => nodes.length === 3 && nodes.every((node) => node.complete && node.naturalWidth > 0 && node.alt === '')), `${source}: decorative icon assets render`);
      await page.evaluate((catalogueSource) => {
        localStorage.setItem(`product-discovery.checkout-preferences.v1.${catalogueSource}`, '{');
      }, source);
      await page.reload(); await ready(); await priced();
      await page.locator('.shipping-method-radio[value="same-day"]').check();
      assert(await page.evaluate((catalogueSource) => localStorage.getItem(`product-discovery.checkout-preferences.v1.${catalogueSource}`) === '{', source), `${source}: unreadable preferences protected`);
      await page.getByRole('button', { name: 'Replace unreadable preferences', exact: true }).click();
      assert(await page.locator('.shipping-method-save-status').isHidden(), `${source}: explicit unreadable replacement`);
      await page.selectOption('#currency', 'EUR'); await priced();
      rateFailure = true;
      await page.clock.setSystemTime(new Date(Date.now() + 86400001));
      await page.evaluate(async () => {
        const { getDiscoveryPricing } = await import(new URL('/scripts/controllers/product-discovery-context.js', window.location.href).href);
        getDiscoveryPricing(document).getSnapshot();
      });
      await page.waitForSelector('.shipping-method-retry-pricing:not([hidden])');
      assert(await page.locator('.shipping-method-charge').nth(1).textContent() === 'Price unavailable', `${source}: expired quote and failed rates never fall back to USD`);
      assert(await selection() === 'same-day', `${source}: expired pricing retains preference`);
      rateFailure = false;
      await page.clock.setSystemTime(new Date());
      await page.getByRole('button', { name: 'Retry shipping prices', exact: true }).click();
      await priced();
      const constrainedPath = `${tmpdir()}/eds-shipping-${source}-constrained.png`;
      await page.selectOption('#container-width', '500px');
      await page.screenshot({ path: constrainedPath, fullPage: true });
      report.screenshots.push(constrainedPath);
      const aliasRejected = await page.evaluate(async () => {
        const block = document.createElement('div');
        block.className = 'shipping-method';
        [['Heading', 'Shipping Method'], ['Description', 'Choose delivery.'], ['Schema version', '1'], ['Fields', '/test/fixtures/shipping-da-presentation.json']].forEach(([key, value]) => {
          const row = document.createElement('div');
          const first = document.createElement('div');
          const second = document.createElement('div');
          first.textContent = key;
          second.textContent = value;
          row.append(first, second); block.append(row);
        });
        document.getElementById('shipping-preview').append(block);
        const { default: decorate } = await import(new URL('/blocks/shipping-method/shipping-method.js', window.location.href).href);
        decorate(block);
        const rejected = block.dataset.shippingStatus === 'error';
        block.remove();
        return rejected;
      });
      assert(aliasRejected, `${source}: Fields is not a Methods alias`);
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      await page.route('**/test/fixtures/shipping-da-presentation.json', async (route) => {
        await gate;
        await route.fulfill({ json: captured });
      }, { times: 1 });
      const requested = page.waitForRequest('**/test/fixtures/shipping-da-presentation.json');
      await page.reload({ waitUntil: 'domcontentloaded' }); await requested;
      await page.setViewportSize({ width: 390, height: 1000 });
      assert(await page.locator('.shipping-method-radio:checked').count() === 0, `${source}: no default during loading`);
      const loadingPath = `${tmpdir()}/eds-shipping-${source}-loading.png`;
      await page.screenshot({ path: loadingPath, fullPage: true });
      report.screenshots.push(loadingPath);
      await page.locator('.shipping-method').evaluate((node) => node.remove());
      const completed = page.waitForResponse('**/test/fixtures/shipping-da-presentation.json');
      release(); await completed;
      assert((await mutate('getState')).status === 'idle', `${source}: delayed response cannot initialize a detached block`);
    } finally { await context.close(); }
  }
  assert(report.errors.length === 0, JSON.stringify(report.errors));
  assert(report.submissions.length === 0, 'No network submissions');
  return report;
}

if (process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase()) {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.argv[2] ?? 'playwright');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try { process.stdout.write(`${JSON.stringify(await runShippingJourney(browser))}\n`); } finally { await browser.close(); }
}
