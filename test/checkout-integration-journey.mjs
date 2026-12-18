/* eslint-env node */
/* eslint-disable no-restricted-syntax, no-await-in-loop, import/no-dynamic-require */
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export default async function runCheckoutJourney(browser, { origin = 'http://localhost:4190' } = {}) {
  const report = {
    assertions: 0, layouts: [], screenshots: [], errors: [], submissions: [],
  };
  const assert = (condition, message) => {
    report.assertions += 1;
    if (!condition) throw new Error(message);
  };
  for (const source of ['local', 'dummyjson']) {
    const context = await browser.newContext();
    try {
      let failedRole = '';
      let catalogueFailure = false;
      let stock = 10;
      let rateFailure = false;
      let long = false;
      let concise = false;
      let releaseCoupon;
      let catalogueRequests = 0;
      let rateRequests = 0;
      const couponGate = new Promise((resolve) => { releaseCoupon = resolve; });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.clock.install({ time: new Date() });
      page.on('pageerror', (error) => report.errors.push(error.message));
      page.on('request', (request) => {
        if (request.method() !== 'GET') report.submissions.push(request.url());
      });
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        let role = '';
        if (url.pathname.endsWith('forms-da-contact.json')) role = 'contact';
        if (url.pathname.endsWith('forms-da-address.json')) role = 'address';
        if (url.pathname.endsWith('shipping-da-presentation.json')) role = 'shipping';
        if (role) {
          if (role === failedRole) return route.fulfill({ status: 503, body: 'Unavailable' });
          const data = JSON.parse(await readFile(new URL(`./fixtures/${url.pathname.split('/').pop()}`, import.meta.url), 'utf8'));
          if (role !== 'shipping') {
            data.data.push({
              ...data.data[0],
              id: role === 'contact' ? 'contactNote' : 'landmark',
              label: role === 'contact' ? 'Contact note' : 'Landmark',
              order: '90',
              required: 'true',
            });
            data.total = data.data.length; data.limit = data.data.length;
          }
          return route.fulfill({ json: data });
        }
        if (url.pathname === '/data/products.json' || (url.hostname === 'dummyjson.com' && url.pathname === '/products')) {
          catalogueRequests += 1;
          if (catalogueFailure) return route.fulfill({ status: 503, body: 'Unavailable' });
          const product = {
            price: long ? 1234567.89 : 100,
            description: long ? 'Long catalogue description with inspected product information. '.repeat(20) : 'A catalogue description',
            ...(concise ? { brand: 'Test Brand', category: 'test-category' } : {}),
            ...(stock === undefined ? {} : { stock }),
          };
          return route.fulfill({
            json: source === 'local'
              ? [{
                ...product, id: 'item', name: long ? 'Long catalogue product '.repeat(7) : 'Test Product', image: `${origin}/test/checkout-invalid-image.png`,
              }]
              : {
                products: [{
                  ...product, id: 1, title: long ? 'Long catalogue product '.repeat(7).trim() : 'Test Product', thumbnail: `${origin}/test/checkout-invalid-image.png`,
                }],
                total: 1,
                skip: 0,
                limit: 1,
              },
          });
        }
        if (url.pathname === '/test/checkout-invalid-image.png') return route.fulfill({ contentType: 'image/png', body: 'Invalid image' });
        if (url.pathname === '/data/product-enrichment.json') return route.fulfill({ json: { local: {}, dummyjson: {} } });
        if (url.hostname === 'api.frankfurter.dev') {
          rateRequests += 1;
          if (rateFailure) return route.fulfill({ status: 503, body: 'Unavailable' });
          return route.fulfill({
            json: [['INR', 83.12345], ['EUR', 0.92345], ['GBP', 0.78123]]
              .map(([quote, rate]) => ({
                base: 'USD', quote, rate, date: new Date().toISOString().slice(0, 10),
              })),
          });
        }
        if (url.pathname === '/data/coupons.json') {
          await couponGate;
          return route.continue();
        }
        return route.continue();
      });
      const path = source === 'local' ? '/local/checkout' : '/checkout';
      const productId = source === 'local' ? 'item' : '1';
      const ready = () => page.waitForFunction(() => document.querySelector('.contact-information')?.dataset.contactStatus === 'ready'
        && document.querySelector('.delivery-address')?.dataset.addressStatus === 'ready'
        && document.querySelector('.shipping-method')?.dataset.preferencesStatus === 'ready');
      const snapshot = () => page.evaluate(async () => {
        const { default: getOrderContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
        const { checkout, order, appState } = getOrderContext(document).getSnapshot();
        return { checkout, order, preferences: appState.checkout };
      });
      const command = (name, values = []) => page.evaluate(async (args) => {
        const state = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        return state[args.name](...args.values);
      }, { name, values });
      const fill = async (extras = true) => {
        for (const [id, value] of [['fullName', 'Test Person'], ['email', 'test@example.com'], ['mobile', '9876543210'], ['addressLine1', '12 Main Road'], ['postalCode', '560001']]) {
          await page.locator(`[data-field-id="${id}"] input`).fill(value);
        }
        for (const [id, value] of [['dialCountry', 'IN'], ['country', 'IN'], ['state', 'IN-KA'], ['city', 'IN-KA-BLR']]) {
          await page.locator(`[data-field-id="${id}"] select`).selectOption(value);
        }
        if (extras) {
          await page.locator('[data-field-id="contactNote"] input').fill('Call only');
          await page.locator('[data-field-id="landmark"] input').fill('Main gate');
        }
      };
      const review = () => page.locator('.order-summary-proceed').click();
      const inspect = async (label) => {
        const layout = await page.evaluate(() => {
          const blocks = [...document.querySelectorAll('main .contact-information, main .delivery-address, main .shipping-method, main .order-summary')];
          const overlap = [...document.querySelectorAll('.generic-form-error:not([hidden])')].some((error) => {
            const first = error.getBoundingClientRect();
            return [...document.querySelectorAll('.ds-control')].filter((node) => node.getClientRects().length).some((node) => {
              const second = node.getBoundingClientRect();
              return first.left < second.right && first.right > second.left
                && first.top < second.bottom && first.bottom > second.top;
            });
          });
          const pageOverflow = document.documentElement.scrollWidth > window.innerWidth;
          const blockOverflow = blocks.some((node) => node.scrollWidth > node.clientWidth);
          return { overflow: pageOverflow || blockOverflow, overlap };
        });
        assert(!layout.overflow && !layout.overlap, `${source}/${label}: fitting layout and nonoverlapping errors`);
        report.layouts.push({ source, label, ...layout });
      };
      await page.goto(origin + path); await ready();
      assert(catalogueRequests === 1, `${source}: one initial catalogue request`);
      const contactLayout = await page.locator('.contact-information').evaluate((block) => {
        const control = (id) => block.querySelector(`[data-field-id="${id}"] .ds-control`);
        const name = control('fullName').getBoundingClientRect();
        const email = control('email').getBoundingClientRect();
        const country = control('dialCountry').getBoundingClientRect();
        const mobile = control('mobile').getBoundingClientRect();
        return {
          equalColumns: Math.abs(name.width - email.width) < 1
            && Math.abs(name.top - email.top) < 1,
          nextRow: mobile.top > Math.max(name.bottom, email.bottom),
          aligned: Math.abs(country.top - mobile.top) < 1
            && Math.abs(country.height - mobile.height) < 1,
        };
      });
      assert(contactLayout.equalColumns && contactLayout.nextRow && contactLayout.aligned, `${source}: desktop authored Contact layout`);
      const dropdownFits = () => page.locator('[data-field-id="dialCountry"] select').evaluate((node) => {
        const style = getComputedStyle(node);
        const canvas = document.createElement('canvas').getContext('2d');
        canvas.font = style.font;
        const { width } = canvas.measureText(node.selectedOptions[0].textContent);
        const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        return width + padding <= node.clientWidth;
      });
      assert(await dropdownFits(), `${source}: country placeholder fits`);
      await page.locator('[data-field-id="dialCountry"] select').selectOption('US');
      assert(await dropdownFits(), `${source}: selected country value fits`);
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 1100 });
        await page.locator('[data-field-id="dialCountry"] select').selectOption('');
        assert(await dropdownFits(), `${source}/${width}: country placeholder fits`);
        await page.locator('[data-field-id="dialCountry"] select').selectOption('US');
        assert(await dropdownFits(), `${source}/${width}: selected country fits`);
        const aligned = await page.locator('.contact-information-phone').evaluate((group) => {
          const country = group.querySelector('select').getBoundingClientRect();
          const mobile = group.querySelector('input').getBoundingClientRect();
          return Math.abs(country.top - mobile.top) < 1
            && Math.abs(country.height - mobile.height) < 1;
        });
        assert(aligned, `${source}/${width}: phone controls align`);
      }
      await page.setViewportSize({ width: 1280, height: 1100 });
      assert(!(await snapshot()).checkout.validationReady, `${source}: incomplete Checkout`);
      assert(await page.locator('.generic-form-error:not([hidden])').count() === 0, `${source}: no premature errors`);
      assert(await page.locator('.order-summary-coupon-input').count() === 0, `${source}: no Checkout coupon input`);
      await review();
      const errorLinks = await page.locator('.contact-information .generic-form-error-link').evaluateAll((links) => links
        .filter((link) => link.getClientRects().length)
        .every((link) => !/^(.+): \1(?:\s|:)/.test(link.textContent)
          && document.getElementById(link.hash.slice(1))));
      assert(errorLinks, `${source}: nonduplicated error labels retain field links`);
      assert(await page.locator('[data-field-id="fullName"] input').evaluate((node) => node === document.activeElement), `${source}: first field focus`);
      const original = await page.locator('[data-field-id="fullName"] input').elementHandle();
      await page.getByRole('button', { name: 'Add available product' }).click();
      await fill(false); await review();
      assert(await page.locator('[data-field-id="contactNote"] input').evaluate((node) => node === document.activeElement), `${source}: dynamic required focus`);
      assert((await snapshot()).checkout.sections.address.errors.landmark, `${source}: dynamic Address validation`);
      await fill(); await review();
      assert((await snapshot()).checkout.validationReady, `${source}: valid Checkout`);
      assert((await snapshot()).checkout.navigationAllowed === false && await page.locator('.order-summary-proceed').isDisabled(), `${source}: navigation stays disabled`);
      await page.locator('.order-summary-product-media').scrollIntoViewIfNeeded();
      await page.waitForSelector('.order-summary-image-fallback:not([hidden])');
      assert(await page.locator('.order-summary-product-name').textContent() === 'Test Product', `${source}: compact product row`);
      assert(await page.locator('.order-summary-product-description').textContent() === 'A catalogue description', `${source}: available description`);
      assert(await page.locator('.order-summary-line-total').textContent() === '$100.00', `${source}: existing line Money`);
      assert(await page.locator('.order-summary-shipping').textContent() === 'Free', `${source}: zero-cost shipping convention`);
      const taxLabel = await page.evaluate(async () => {
        const { default: config } = await import(new URL('/scripts/config/checkout.js', window.location.href).href);
        return [...document.querySelectorAll('.order-summary-label')]
          .some((node) => node.textContent === `Tax (${config.taxBasisPoints / 100}%)`);
      });
      assert(taxLabel, `${source}: tax label uses authoritative configuration`);
      concise = true; await command('refreshProducts');
      assert(await page.locator('.order-summary-product-description').textContent() === 'Test Brand / test-category', `${source}: concise catalogue metadata preferred`);
      concise = false; await command('refreshProducts');
      const productLayout = await page.locator('.order-summary-product').evaluate((row) => {
        const description = row.querySelector('.order-summary-product-description');
        const style = getComputedStyle(description);
        const quantity = row.querySelector('.order-summary-quantity').getBoundingClientRect();
        const amount = row.querySelector('.order-summary-line-total').getBoundingClientRect();
        const media = row.querySelector('.order-summary-product-media').getBoundingClientRect();
        return style.webkitLineClamp === '2'
          && description.clientHeight <= parseFloat(style.lineHeight) * 2 + 1
          && Math.abs(quantity.top - amount.top) < 5 && media.width === 80 && media.height === 80;
      });
      assert(productLayout, `${source}: two-line fallback, fixed media and shared quantity/total row`);
      const baseline = (await snapshot()).order.display.total.minorUnits;
      const shippingCharges = { express: 999, 'same-day': 1499, standard: 0 };
      for (const id of ['express', 'same-day', 'standard']) {
        await page.locator(`.shipping-method-radio[value="${id}"]`).check();
        const next = await snapshot();
        assert(next.order.display.total.minorUnits === baseline + shippingCharges[id], `${source}/${id}: shipping updates payable`);
        assert(await original.evaluate((node) => node.isConnected), `${source}: Shipping retains Contact controls`);
      }
      await page.locator('[data-field-id="country"] select').selectOption('US');
      assert(await page.locator('[data-field-id="state"] select').inputValue() === '' && await page.locator('[data-field-id="city"] select').inputValue() === '', `${source}: geography clears descendants`);
      await fill();
      await page.locator('[data-field-id="postalCode"] input').fill('056001');
      await page.locator('[data-field-id="mobile"] input').fill('123'); await review();
      assert((await snapshot()).checkout.sections.address.errors.postalCode && (await snapshot()).checkout.sections.contact.errors.mobile, `${source}: postal/mobile validators`);
      await page.evaluate(() => document.querySelector('#checkout-sections').prepend(document.querySelector('.delivery-address')));
      await review();
      assert(await page.locator('[data-field-id="postalCode"] input').evaluate((node) => node === document.activeElement), `${source}: focus follows reordered DOM`);
      await fill();
      for (const [role, selector] of [['contact', '.contact-information'], ['address', '.delivery-address'], ['shipping', '.shipping-method'], ['summary', '.order-summary']]) {
        await page.locator(selector).evaluate((node) => {
          window.requiredCheckoutBlock = node; node.remove();
        });
        await review();
        assert((await snapshot()).checkout.sections[role].status === 'missing', `${source}/${role}: missing block fails`);
        await page.evaluate(({ selector: name }) => {
          const host = name === '.order-summary' ? '#checkout-summary' : '#checkout-sections';
          document.querySelector(host).append(window.requiredCheckoutBlock);
        }, { selector });
        assert(!(await snapshot()).checkout.validationReady, `${source}/${role}: saved data does not restore active participation`);
        await page.evaluate(async (name) => {
          const module = await import(new URL(`/blocks/${name.slice(1)}/${name.slice(1)}.js`, window.location.href).href);
          module.default(document.querySelector(name));
        }, selector);
        await ready();
        await page.locator(selector).evaluate((node) => {
          window.duplicateCheckoutBlock = node.cloneNode(true);
          node.after(window.duplicateCheckoutBlock);
        });
        await review();
        assert((await snapshot()).checkout.sections[role].status === 'duplicate', `${source}/${role}: undecorated duplicate detected`);
        await page.evaluate(() => window.duplicateCheckoutBlock.remove());
      }
      assert((await snapshot()).checkout.validationReady, `${source}: recovered section participation`);
      await page.evaluate(async () => {
        const state = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        state.applyCoupon('TECH10').catch(() => {});
      });
      await page.waitForFunction(async () => (await import(new URL('/scripts/state/app-state.js', window.location.href).href)).getState().checkout.coupon.status === 'pending');
      assert(!(await snapshot()).checkout.validationReady, `${source}: pending coupon blocks validation`);
      await page.locator('.shipping-method-radio[value="express"]').check();
      releaseCoupon();
      await page.waitForSelector('.order-summary-remove-coupon:not([hidden])');
      const discounted = (await snapshot()).order.display.total.minorUnits;
      await page.locator('.order-summary-remove-coupon').click();
      assert((await snapshot()).order.display.total.minorUnits > discounted && !(await snapshot()).preferences.appliedCoupon, `${source}: existing coupon removal`);
      await page.evaluate(async () => {
        const state = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const pending = state.applyCoupon('TECH10'); state.removeCoupon(); await pending;
      });
      assert(!(await snapshot()).preferences.appliedCoupon, `${source}: late coupon cannot undo removal`);
      for (const code of ['USD', 'INR', 'EUR', 'GBP']) {
        await page.selectOption('#currency', code);
        await page.waitForFunction(() => document.querySelector('.shipping-method-price-status').hidden);
        const next = await snapshot();
        assert(next.order.display.total.currency === code, `${source}/${code}: authoritative currency`);
        const amounts = next.order.display;
        assert(amounts.total.minorUnits === amounts.subtotal.minorUnits - amounts.discount.minorUnits + amounts.shipping.minorUnits + amounts.tax.minorUnits, `${source}/${code}: display reconciliation`);
      }
      assert(rateRequests === 1, `${source}: one shared FX batch`);
      await page.locator('#unavailable-pricing').check();
      await page.waitForSelector('.shipping-method-retry-pricing:not([hidden])');
      assert(!(await snapshot()).checkout.validationReady && !(await snapshot()).order.display, `${source}: unavailable prices fail closed`);
      await page.locator('#unavailable-pricing').uncheck();
      await page.waitForFunction(() => document.querySelector('.shipping-method-price-status').hidden);
      rateFailure = true;
      await page.clock.setSystemTime(new Date(Date.now() + 86400001));
      await page.evaluate(async () => (await import(new URL('/scripts/controllers/product-discovery-context.js', window.location.href).href)).getDiscoveryPricing(document).getSnapshot());
      await page.waitForSelector('.shipping-method-retry-pricing:not([hidden])');
      assert(!(await snapshot()).checkout.validationReady, `${source}: expired failed quote blocks validation`);
      rateFailure = false; await page.clock.setSystemTime(new Date());
      await page.locator('.shipping-method-retry-pricing').click();
      await page.waitForFunction(() => document.querySelector('.shipping-method-price-status').hidden);
      await page.evaluate(() => {
        window.originalCheckoutSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = () => { throw new Error('Denied'); };
      });
      await page.locator('.shipping-method-radio[value="same-day"]').check();
      assert(!(await snapshot()).checkout.validationReady && (await snapshot()).preferences.shippingMethodId === 'same-day', `${source}: failed persistence retains selection`);
      await page.evaluate(() => { Storage.prototype.setItem = window.originalCheckoutSetItem; });
      await page.locator('.order-summary-retry-save').click();
      assert((await snapshot()).checkout.validationReady, `${source}: preference retry recovers`);
      for (const [label, nextStock] of [['unknown', undefined], ['unavailable', 0]]) {
        stock = nextStock; await command('refreshProducts');
        assert(!(await snapshot()).checkout.validationReady, `${source}: ${label} stock blocks eligibility`);
      }
      stock = 10; await command('refreshProducts'); await command('setCartQuantity', [productId, 2]);
      stock = 1; await command('refreshProducts');
      assert(!(await snapshot()).checkout.validationReady, `${source}: insufficient stock blocks eligibility`);
      stock = 10; await command('refreshProducts'); await command('setCartQuantity', [productId, 1]);
      catalogueFailure = true; await command('refreshProducts').catch(() => {});
      assert(!(await snapshot()).checkout.validationReady, `${source}: failed catalogue verification`);
      catalogueFailure = false; await command('refreshProducts');
      await command('removeFromCart', [productId]);
      assert(!(await snapshot()).checkout.validationReady && await page.locator('.order-summary-product').count() === 0, `${source}: empty Cart`);
      await command('addToCart', [productId, 1]);
      for (const state of ['valid', 'invalid', 'unavailable']) {
        if (state === 'invalid') await page.locator('[data-field-id="fullName"] input').fill('123');
        if (state === 'unavailable') { await fill(); await page.locator('#unavailable-pricing').check(); }
        for (const width of [320, 390, 600, 768, 900, 1024, 1280, 1600]) {
          await page.setViewportSize({ width, height: 1100 }); await inspect(`${state}/${width}`);
        }
        await page.setViewportSize({ width: 1600, height: 1100 });
        for (const width of ['400px', '500px', '600px', '700px']) {
          await page.selectOption('#container-width', width); await inspect(`${state}/container-${width}`);
        }
        await page.selectOption('#container-width', '100%');
      }
      await page.locator('#unavailable-pricing').uncheck(); await fill();
      await page.selectOption('#currency', 'USD');
      await page.locator('.shipping-method-radio[value="standard"]').check();
      await page.waitForFunction(() => document.querySelector('.shipping-method-price-status').hidden);
      concise = true; await command('refreshProducts');
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 1100 });
        const screenshot = `${tmpdir()}/eds-checkout-review-${source}-${width}.png`;
        await page.screenshot({ path: screenshot, fullPage: true });
        report.screenshots.push(screenshot);
      }
      const storage = await page.evaluate(() => {
        const local = Object.entries(localStorage);
        const session = Object.entries(sessionStorage);
        return { local, session };
      });
      assert(!JSON.stringify(storage.local).match(/fullName|email|mobile|addressLine1|postalCode|contactNote|landmark|Test Person|Main Road/), `${source}: no customer details in localStorage`);
      assert(storage.session.every(([key, value]) => key === `product-discovery.checkout-draft.v1.${source}`
        && !JSON.stringify(JSON.parse(value)).match(/contactNote|landmark/)), `${source}: only allowlisted source-specific session draft`);
      assert(storage.local.every(([key]) => key.endsWith(source)), `${source}: source-scoped storage`);
      concise = false;
      long = true; await command('refreshProducts');
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 1100 }); await inspect(`long/${width}`);
      }
      long = false; await command('refreshProducts');
      for (const role of ['contact', 'address', 'shipping']) {
        failedRole = role; await page.reload();
        const selector = { contact: '.contact-information', address: '.delivery-address', shipping: '.shipping-method' }[role];
        await page.waitForSelector(`${selector}[data-${role}-status="error"]`);
        await review(); assert((await snapshot()).checkout.sections[role].status === 'error', `${source}/${role}: failed configuration`);
        failedRole = '';
        await page.locator({ contact: '.contact-information-retry', address: '.delivery-address-retry', shipping: '.shipping-method-retry-configuration' }[role]).click();
        await ready(); assert((await snapshot()).checkout.sections[role].status === 'ready', `${source}/${role}: configuration retry`);
      }
      await fill();
      await page.locator('.contact-information-content').evaluate((node) => node.remove());
      await review(); assert((await snapshot()).checkout.sections.contact.status === 'detached', `${source}: detached content fails closed`);
      await page.locator('#remount').click(); await ready(); await fill();
      const notifications = await page.evaluate(async () => {
        const { default: getOrderContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
        let count = 0; const off = getOrderContext(document).subscribe(() => { count += 1; });
        document.querySelector('.order-summary-product-description').textContent = 'Internal presentation update';
        await new Promise((resolve) => { requestAnimationFrame(resolve); }); off(); return count;
      });
      assert(notifications === 1, `${source}: internal rendering causes no structural notification loop`);
    } finally { await context.close(); }
  }
  assert(report.errors.length === 0, JSON.stringify(report.errors));
  assert(report.submissions.length === 0, 'No customer submissions');
  return report;
}

if (process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase()) {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.argv[2] ?? 'playwright');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    process.stdout.write(`${JSON.stringify(await runCheckoutJourney(browser))}\n`);
  } finally { await browser.close(); }
}
