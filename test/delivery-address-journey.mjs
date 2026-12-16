/* eslint-env node */
/* eslint-disable no-restricted-syntax, no-await-in-loop, import/no-dynamic-require */
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';

export default async function runAddressJourney(browser, { origin = 'http://localhost:4173' } = {}) {
  const report = {
    assertions: 0, layouts: [], screenshots: [], errors: [], forbiddenRequests: [],
  };
  const assert = (condition, label) => {
    report.assertions += 1;
    if (!condition) throw new Error(label);
  };
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('request', (request) => {
      if (request.method() !== 'GET' || /dummyjson.com|products.json|coupons.json|frankfurter/.test(request.url())) {
        report.forbiddenRequests.push(request.url());
      }
    });
    const ready = () => page.waitForFunction(
      () => document.querySelector('.delivery-address')?.dataset.addressStatus === 'ready',
      undefined,
      { polling: 50 },
    );
    const input = (id) => page.locator(`[data-field-id="${id}"] input`).first();
    const select = (id) => page.locator(`[data-field-id="${id}"] select`).first();
    const values = () => page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return store.getState().checkoutDetails.deliveryAddress;
    });
    const choose = async () => {
      await input('addressLine1').fill('12, Main Road #4');
      await input('postalCode').fill('560001');
      await select('country').selectOption('IN');
      await select('state').selectOption('IN-KA');
      await select('city').selectOption('IN-KA-BLR');
    };
    const inspect = async (label) => {
      const layout = await page.evaluate(() => {
        const block = document.querySelector('.delivery-address');
        const bounds = block.getBoundingClientRect();
        const controls = [...block.querySelectorAll('.ds-control')].filter((node) => node.getClientRects().length);
        const errors = [...block.querySelectorAll('.generic-form-error')].filter((node) => !node.hidden);
        const rectangles = ['country', 'state', 'city', 'postalCode'].map((id) => block.querySelector(`[data-field-id="${id}"] .ds-control`).getBoundingClientRect());
        const overlap = errors.some((error) => {
          const first = error.getBoundingClientRect();
          return controls.some((control) => {
            const second = control.getBoundingClientRect();
            return first.left < second.right && first.right > second.left
              && first.top < second.bottom && first.bottom > second.top;
          });
        });
        const close = (first, second) => Math.abs(first - second) < 1;
        let aligned = rectangles.every((rect, index) => !index
          || rect.top > rectangles[index - 1].top);
        if (block.clientWidth >= 1050) {
          aligned = rectangles.every((rect) => close(rect.top, rectangles[0].top));
        } else if (block.clientWidth >= 600) {
          aligned = close(rectangles[0].top, rectangles[1].top)
            && close(rectangles[2].top, rectangles[3].top);
        }
        return {
          width: block.clientWidth,
          overflow: document.documentElement.scrollWidth > window.innerWidth
            || block.scrollWidth > block.clientWidth,
          aligned,
          usable: controls.every((node) => {
            const rect = node.getBoundingClientRect();
            return rect.height >= 44 && rect.left >= bounds.left && rect.right <= bounds.right;
          }),
          overlap,
        };
      });
      assert(!layout.overflow, `${label}: no horizontal overflow`);
      assert(layout.aligned, `${label}: geographic fields align`);
      assert(layout.usable && !layout.overlap, `${label}: contained 44px controls and wrapping errors`);
      report.layouts.push({ label, width: layout.width });
    };
    await page.goto(`${origin}/test/delivery-address.html`);
    await ready();
    assert(await select('state').isDisabled() && await select('city').isDisabled(), 'Initial dependent controls disabled');
    assert(await page.locator('.generic-form-error:visible').count() === 0, 'No initial required errors');
    assert((await values()).country === '', 'No inferred country');
    await input('addressLine1').focus();
    await input('addressLine1').press('Tab');
    assert(await input('addressLine2').evaluate((node) => node === document.activeElement), 'Logical keyboard order');
    await choose();
    await page.locator('#validate').click();
    assert(await page.locator('#preview-result').textContent() === 'Address is valid.', 'Complete IN Address validates');
    const staticKey = await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return JSON.stringify(store.getDeliveryAddressSchema());
    });
    await select('country').selectOption('US');
    assert((await values()).postalCode === '560001', 'Country change preserves postal string');
    assert(await input('postalCode').getAttribute('aria-invalid') === 'true', 'Reviewed postal code revalidated');
    assert((await values()).state === '' && (await values()).city === '', 'Country clears descendants');
    assert(await select('city').isDisabled(), 'City disabled after country change');
    await select('state').selectOption('US-CA');
    await select('city').selectOption('US-CA-SFO');
    await input('postalCode').fill('01234-5678');
    assert((await values()).postalCode === '01234-5678', 'Postal leading zero retained');
    await select('city').focus();
    await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      store.setDeliveryAddressDetails({ country: '' });
    });
    assert(await select('country').evaluate((node) => node === document.activeElement), 'Disabled focused child falls back to own parent');
    await input('addressLine1').focus();
    assert(await input('addressLine1').evaluate(async (node) => {
      node.setSelectionRange(2, 5);
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      store.applyFilters({ searchQuery: 'unchanged address' });
      return node === document.activeElement
        && node.selectionStart === 2 && node.selectionEnd === 5;
    }), 'Unrelated State preserves focus and caret');
    await choose();
    await select('state').selectOption('IN-MH');
    assert((await values()).city === '', 'State change clears city');
    assert(await select('state').getAttribute('aria-describedby') === null, 'Stale runtime state guidance removed');
    assert(await page.evaluate(async (key) => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return JSON.stringify(store.getDeliveryAddressSchema()) === key;
    }, staticKey), 'Runtime changes never mutate static schema');
    await page.selectOption('#configuration', 'extended');
    await ready();
    assert(await input('addressLine1').inputValue() === '12, Main Road #4', 'Schema reconciliation preserves address');
    await input('landmark').fill('Near the park');
    await page.getByRole('checkbox', { name: 'Leave with reception' }).check();
    assert((await values()).landmark === 'Near the park' && (await values()).leaveWithReception === true, 'Dynamic strings and booleans reach State');
    assert(await input('deliveryNotes').isVisible(), 'Conditional optional field appears');
    assert(await page.locator('[data-field-id="state"] .generic-form-help').textContent() === 'Choose from the demonstration states.', 'Authored help survives runtime guidance removal');
    await page.selectOption('#configuration', 'current');
    await ready();
    assert(!Object.hasOwn(await values(), 'landmark'), 'Removed field is removed from State');
    const addInstance = (fields) => page.evaluate(async (reference) => {
      const block = document.createElement('div');
      block.className = 'delivery-address';
      block.id = 'second-address';
      for (const [key, value] of [['Heading', 'Another address'], ['Description', 'Delivery details'], ['Schema version', '1'], ['Fields', reference]]) {
        const row = document.createElement('div');
        const label = document.createElement('div');
        const cell = document.createElement('div');
        label.textContent = key;
        if (key === 'Fields') {
          const link = document.createElement('a'); link.href = value; link.textContent = value; cell.append(link);
        } else cell.textContent = value;
        row.append(label, cell); block.append(row);
      }
      document.querySelector('main').append(block);
      const module = await import(new URL('/blocks/delivery-address/delivery-address.js', window.location.href).href);
      module.default(block);
    }, fields);
    await addInstance('/test/fixtures/forms-da-address.json');
    await page.waitForFunction(() => document.getElementById('second-address').dataset.addressStatus === 'ready', undefined, { polling: 50 });
    assert(await page.locator('#second-address [data-field-id="addressLine1"] input').inputValue() === '12, Main Road #4', 'Compatible instances share State');
    assert(await page.evaluate(() => {
      const ids = [...document.querySelectorAll('.generic-form input,.generic-form select')].map((node) => node.id);
      return new Set(ids).size === ids.length;
    }), 'Instance control IDs are unique');
    await page.locator('#second-address').evaluate((node) => node.remove());
    await addInstance('/test/fixtures/forms-address-extended.json');
    await page.waitForFunction(() => document.getElementById('second-address').dataset.addressStatus === 'error', undefined, { polling: 50 });
    assert((await values()).addressLine1 === '12, Main Road #4', 'Conflicting instance cannot replace draft');
    await page.locator('#second-address').evaluate((node) => node.remove());
    for (const configuration of ['current', 'extended']) {
      await page.goto(`${origin}/test/delivery-address.html`);
      await ready();
      if (configuration === 'extended') { await page.selectOption('#configuration', 'extended'); await ready(); }
      for (const width of [320, 390, 600, 768, 900, 1024, 1280, 1600]) {
        await page.setViewportSize({ width, height: 1100 });
        await page.selectOption('#container-width', '100%');
        await page.locator('#reset').click();
        await inspect(`${configuration}-${width}-disabled`);
        await choose();
        await inspect(`${configuration}-${width}-selected`);
        if (configuration === 'current' && width === 1280) {
          const path = `${tmpdir()}/eds-address-desktop.png`; await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
        }
        await page.locator('#reset').click();
        await page.locator('#validate').click();
        await inspect(`${configuration}-${width}-errors`);
        if (configuration === 'current' && width === 320) {
          const path = `${tmpdir()}/eds-address-mobile.png`; await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
        }
      }
      await page.setViewportSize({ width: 1600, height: 1100 });
      for (const width of [400, 500, 600, 700]) {
        await page.selectOption('#container-width', `${width}px`);
        await page.locator('#reset').click();
        await inspect(`${configuration}-container-${width}-disabled`);
        await choose();
        await inspect(`${configuration}-container-${width}-selected`);
        await page.locator('#reset').click(); await page.locator('#validate').click();
        await inspect(`${configuration}-container-${width}-errors`);
        if (configuration === 'extended' && width === 500) {
          const path = `${tmpdir()}/eds-address-constrained.png`; await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
        }
      }
    }
    await page.goto(`${origin}/test/delivery-address.html`); await ready(); await choose();
    await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      const { mountFields } = await import(new URL('/scripts/forms/renderer.js', window.location.href).href);
      const { resolveAddressRuntime } = await import(new URL('/scripts/checkout/address.js', window.location.href).href);
      const schema = store.getDeliveryAddressSchema();
      const currentValues = store.getState().checkoutDetails.deliveryAddress;
      const runtime = resolveAddressRuntime(schema, currentValues);
      const longOptions = (options) => options.map((option) => ({ ...option, label: `${option.label} ${'Long geographic name '.repeat(7)}` }));
      mountFields(document.querySelector('.delivery-address-form'), schema, {
        values: store.getState().checkoutDetails.deliveryAddress,
        runtime: {
          country: { options: longOptions(schema.optionSets.countries) },
          state: { options: longOptions(runtime.state.options), help: 'Contextual guidance that wraps. '.repeat(12) },
          city: { options: longOptions(runtime.city.options) },
        },
        onChange(id, value) { store.setDeliveryAddressDetails({ [id]: value }); },
      });
      document.querySelector('[data-field-id="state"] label').textContent = 'State or administrative subdivision with a very long authored label';
    });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 1100 });
      await inspect(`long-labels-${width}`);
    }
    const longPath = `${tmpdir()}/eds-address-long-labels.png`;
    await page.screenshot({ path: longPath, fullPage: true }); report.screenshots.push(longPath);
    await page.goto(`${origin}/test/delivery-address.html`); await ready();
    const original = await page.locator('[data-field-id="addressLine1"] input').elementHandle();
    const detached = await page.locator('.delivery-address').evaluateHandle((node) => { node.remove(); return node; });
    await original.evaluate((node) => { node.value = 'Detached edit'; node.dispatchEvent(new Event('input', { bubbles: true })); });
    assert((await values()).addressLine1 === '', 'Detached controls are inert');
    await detached.evaluate(async (node) => {
      document.getElementById('address-preview').append(node);
      const module = await import(new URL('/blocks/delivery-address/delivery-address.js', window.location.href).href);
      module.default(node); module.default(node);
    });
    await ready();
    assert(await page.locator('.delivery-address form').count() === 1, 'Repeat decoration and reconnect do not duplicate forms');
    await page.route('**/test/fixtures/forms-da-address.json', (route) => route.fulfill({ status: 503, body: 'Unavailable' }), { times: 1 });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.delivery-address')?.dataset.addressStatus === 'error', undefined, { polling: 50 });
    assert(await page.locator('.generic-form').count() === 0, 'Configuration failure has no fallback fields');
    await page.getByRole('button', { name: 'Retry loading address fields' }).click(); await ready();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const captured = await readFile(new URL('./fixtures/forms-da-address.json', import.meta.url), 'utf8');
    await page.route('**/test/fixtures/forms-da-address.json', async (route) => {
      await gate; await route.fulfill({ status: 200, contentType: 'application/json', body: captured });
    }, { times: 1 });
    const request = page.waitForRequest('**/test/fixtures/forms-da-address.json');
    await page.reload({ waitUntil: 'domcontentloaded' }); await request;
    await page.locator('.delivery-address').evaluate((node) => node.remove());
    const completed = page.waitForResponse('**/test/fixtures/forms-da-address.json');
    release(); await completed;
    assert(await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return store.getDeliveryAddressSchema() === null;
    }), 'Late response cannot initialize detached Address State');
    assert(await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0), 'No customer storage writes');
    assert(report.errors.length === 0, JSON.stringify(report.errors));
    assert(report.forbiddenRequests.length === 0, JSON.stringify(report.forbiddenRequests));
    return report;
  } finally { await context.close(); }
}

if (process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase()) {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.argv[2] ?? 'playwright');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try { process.stdout.write(`${JSON.stringify(await runAddressJourney(browser))}\n`); } finally { await browser.close(); }
}
