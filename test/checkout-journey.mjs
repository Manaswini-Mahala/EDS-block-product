/* eslint-env node */
/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { session, customerId } from './auth-fixtures.mjs';

export default async function runCheckoutJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  const report = { assertions: 0, layouts: [], screenshots: [], errors: [], sources: [] };
  const assert = (value, message) => {
    report.assertions += 1;
    if (!value) throw new Error(message);
  };
  for (const source of ['local', 'dummyjson']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    let price = 100;
    let stock = 10;
    let failCatalogue = false;
    let requests = 0;
    const submissions = [];
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('request', (request) => {
      if (request.method() !== 'GET') submissions.push({ url: request.url(), body: request.postData() ?? '' });
    });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.port === '3003') {
        const headers = {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, X-EDS-Customer, X-EDS-CSRF',
        };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        const identity = session(Date.now());
        identity.session.createdAt = Date.now() - 1000;
        return route.fulfill({ headers, json: identity });
      }
      if (url.pathname === '/data/products.json' || (url.hostname === 'dummyjson.com' && url.pathname === '/products')) {
        requests += 1;
        if (failCatalogue) return route.fulfill({ status: 503, body: 'Unavailable' });
        const product = { price, stock, brand: 'Test Brand', category: 'laptops', description: 'Catalogue details', image: `${origin}/icons/cart.svg` };
        const products = Array.from({ length: 4 }, (_, index) => source === 'local'
          ? { ...product, id: index ? `item-${index}` : 'item', name: `Journey Product${index ? ` ${index}` : ''}` }
          : { ...product, id: index + 1, title: `Journey Product${index ? ` ${index}` : ''}`, thumbnail: product.image });
        return route.fulfill({ json: source === 'local' ? products
          : { products, total: products.length, skip: 0, limit: products.length } });
      }
      if (url.pathname === '/data/product-enrichment.json') return route.fulfill({ json: { local: {}, dummyjson: {} } });
      if (url.hostname === 'api.frankfurter.dev') {
        return route.fulfill({ json: [['INR', 83], ['EUR', 0.9], ['GBP', 0.78]].map(([quote, rate]) => ({ base: 'USD', quote, rate, date: new Date().toISOString().slice(0, 10) })) });
      }
      return route.continue();
    });
    const path = (step) => `${source === 'local' ? '/local' : ''}/${step}`;
    const snap = () => page.evaluate(async () => {
      const { default: getOrderContext } = await import('/scripts/controllers/order-context.js');
      return getOrderContext(document).getSnapshot();
    });
    const checkoutReady = () => page.waitForFunction(() => document.querySelector('.contact-information')?.dataset.contactStatus === 'ready'
      && document.querySelector('.delivery-address')?.dataset.addressStatus === 'ready'
      && document.querySelector('.shipping-method')?.dataset.preferencesStatus === 'ready');
    const inspect = async (label) => {
      const layout = await page.evaluate(() => {
        const section = document.querySelector('.section.checkout-layout');
        const summary = document.querySelector('.order-summary-wrapper');
        const contact = document.querySelector('.contact-information-wrapper');
        const left = contact.getBoundingClientRect();
        const right = summary.getBoundingClientRect();
        const nodes = [...document.querySelectorAll('main .ds-control, main button')].filter((node) => node.getClientRects().length);
        const bounds = ['contact-information', 'delivery-address', 'shipping-method', 'order-summary']
          .map((role) => document.querySelector(`main .${role}`).getBoundingClientRect());
        const overlap = bounds.some((first, index) => bounds.slice(index + 1).some((second) => first.left < second.right
          && first.right > second.left && first.top < second.bottom && first.bottom > second.top));
        return { width: innerWidth, height: innerHeight, grid: getComputedStyle(section).display,
          left: left.width, right: right.width, sticky: getComputedStyle(summary).position,
          summaryHeight: right.height, top: parseFloat(getComputedStyle(summary).top),
          overflow: document.documentElement.scrollWidth > innerWidth,
          overlap,
          controlsFit: nodes.every((node) => node.getBoundingClientRect().right <= innerWidth + 1) };
      });
      assert(!layout.overflow && !layout.overlap && layout.controlsFit, `${source}/${label}: no page/control overflow or block overlap`);
      if (layout.width >= 900) assert(layout.grid === 'grid' && layout.left > layout.right * 1.8, `${source}/${label}: 2:1 production grid`);
      if (layout.sticky === 'sticky') assert(layout.summaryHeight + layout.top <= layout.height - 15, `${source}/${label}: sticky Summary fully accessible`);
      report.layouts.push({ source, label, ...layout });
    };
    try {
      await page.goto(origin + (source === 'local' ? '/local/' : '/'), { waitUntil: 'domcontentloaded' });
      await page.locator('.product-listing a[href*="/product?"]').first().click();
      await page.getByRole('button', { name: /add to cart/i }).click();
      await page.locator('header a[href$="/cart"]').first().click();
      const proceed = page.getByRole('button', { name: 'Proceed to Checkout', exact: true });
      await proceed.waitFor();
      await page.waitForFunction(() => document.querySelector('.order-summary-proceed')?.disabled === false);
      await page.locator('.order-summary-coupon-input').fill('TECH10');
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.order-summary-remove-coupon')
        ?.getAttribute('aria-label') === 'Remove coupon TECH10');
      price = 120;
      await proceed.click();
      await page.getByText('Prices updated. Review your order, then proceed to Checkout again.', { exact: true }).waitFor();
      assert(new URL(page.url()).pathname === path('cart'), `${source}: changed price stops navigation for review`);
      const checked = requests;
      await Promise.all([page.waitForURL(origin + path('checkout')), proceed.click()]);
      await checkoutReady();
      assert(requests > checked, `${source}: reviewed retry performs fresh catalogue verification`);
      const hiddenSummary = await page.locator('.order-summary').evaluate(async (block) => {
        const section = block.closest('.section');
        const wrapper = block.parentElement;
        const { display } = section.style;
        section.style.display = 'none';
        window.dispatchEvent(new Event('resize'));
        const bounds = wrapper.getBoundingClientRect();
        const hidden = {
          width: bounds.width,
          height: bounds.height,
          fits: wrapper.classList.contains('checkout-summary-fits'),
        };
        await new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        });
        section.style.display = display;
        return hidden;
      });
      assert(
        hiddenSummary.width === 0 && hiddenSummary.height === 0 && !hiddenSummary.fits,
        `${source}: hidden zero-sized Summary cannot qualify for sticky positioning`,
      );
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.order-summary-wrapper')).position === 'sticky');
      assert(
        await page.locator('.order-summary-wrapper').evaluate((node) => getComputedStyle(node).position) === 'sticky',
        `${source}: visible short Summary becomes sticky after ResizeObserver recalculation`,
      );
      await inspect('short-hidden-to-visible');
      let snapshot = await snap();
      assert(snapshot.order.cart.lines.length === 1 && snapshot.appState.checkout.appliedCoupon?.definition.code === 'TECH10', `${source}: normal hydration carries cart and coupon`);
      assert(!await page.locator('.preview-tools').count(), `${source}: no preview toolbar initialization`);
      assert(await page.getByRole('button', { name: 'Proceed to Payment' }).isDisabled(), `${source}: incomplete fields keep Payment disabled`);
      for (const [id, value] of [['fullName', 'Test Person'], ['email', 'test@example.com'], ['mobile', '9876543210'], ['addressLine1', '12 Main Road'], ['postalCode', '560001']]) {
        await page.locator(`[data-field-id="${id}"] input`).fill(value);
      }
      for (const [id, value] of [['dialCountry', 'IN'], ['country', 'IN'], ['state', 'IN-KA'], ['city', 'IN-KA-BLR']]) {
        await page.locator(`[data-field-id="${id}"] select`).selectOption(value);
      }
      await page.locator('.shipping-method input[value="express"]').check();
      snapshot = await snap();
      assert(snapshot.checkout.validationReady && snapshot.validationStatus === 'current', `${source}: valid production combined validation`);
      assert(await page.getByRole('button', { name: 'Proceed to Payment' }).isEnabled(), `${source}: valid Checkout permits guarded Payment navigation`);
      const draft = await page.evaluate((selected) => JSON.parse(sessionStorage.getItem(`product-discovery.checkout-draft.v4.${selected}`)), source);
      assert(draft.version === 4 && draft.ownerCustomerId === customerId
        && draft.expiresAt - draft.createdAt === 1800000, `${source}: owned fixed thirty-minute draft envelope`);
      assert(draft.contact.values.email === 'test@example.com' && !('total' in draft), `${source}: allowlisted customer draft only`);
      await page.locator('[data-field-id="email"] input').fill('incomplete@');
      assert(await page.getByRole('button', { name: 'Proceed to Payment' }).isDisabled(), `${source}: invalid edits disable Payment`);
      await page.reload(); await checkoutReady();
      assert(await page.locator('[data-field-id="email"] input').inputValue() === 'incomplete@', `${source}: refresh restores incomplete customer values`);
      assert(await page.locator('[data-field-id="city"] select').inputValue() === 'IN-KA-BLR', `${source}: geography restored parent-first`);
      assert((await snap()).appState.checkout.shippingMethodId === 'express', `${source}: Shipping preference restored`);
      const widths = [320, 350, 480, 768, 900, 1280, 1440, 1600];
      for (const width of widths) {
        await page.setViewportSize({ width, height: 1100 });
        await inspect(`width-${width}`);
      }
      for (const [width, height] of [[1440, 1100], [390, 844], [1280, 500]]) {
        await page.setViewportSize({ width, height });
        await inspect(`screenshot-${width}x${height}`);
        const screenshot = `${tmpdir()}/checkout-12-5-${source}-${width}x${height}.png`;
        await page.screenshot({ path: screenshot, fullPage: true });
        report.screenshots.push(screenshot);
      }
      await page.getByRole('button', { name: 'Clear checkout details', exact: true }).click();
      assert(await page.locator('[data-field-id="fullName"] input').inputValue() === '', `${source}: clear resets customer branches`);
      assert(await page.evaluate((selected) => sessionStorage.getItem(`product-discovery.checkout-draft.v4.${selected}`), source) === null, `${source}: clear removes draft without recreation`);
      assert((await snap()).appState.cart.length === 1 && (await snap()).appState.checkout.shippingMethodId === 'express', `${source}: clear preserves cart and Shipping`);
      await page.setViewportSize({ width: 1440, height: 1100 });
      for (const index of [1, 2, 3]) {
        await page.goto(origin + (source === 'local' ? '/local/' : '/'), { waitUntil: 'domcontentloaded' });
        await page.locator('.product-listing a[href*="/product?"]').nth(index).click();
        await page.getByRole('button', { name: /add to cart/i }).click();
      }
      await page.locator('header a[href$="/cart"]').first().click();
      await page.waitForFunction(() => document.querySelector('.order-summary-proceed')?.disabled === false);
      await proceed.click(); await checkoutReady();
      assert((await snap()).order.cart.lines.length === 4, `${source}: multi-item cart uses ordinary production hydration`);
      await inspect('tall-multi-item');
      assert(await page.locator('.order-summary-wrapper').evaluate((node) => getComputedStyle(node).position) === 'static', `${source}: tall multi-item Summary stays in normal document flow`);
      const tallScreenshot = `${tmpdir()}/checkout-12-5-${source}-tall-multi-item.png`;
      await page.screenshot({ path: tallScreenshot, fullPage: true });
      report.screenshots.push(tallScreenshot);
      await page.getByRole('link', { name: 'Return to Cart', exact: true }).click();
      await page.waitForURL(origin + path('cart'));
      await page.locator('.shopping-cart[data-block-status="loaded"]').waitFor();
      await proceed.click({ trial: true });
      await page.waitForFunction(() => document.querySelector('.order-summary-proceed')?.disabled === false);
      failCatalogue = true;
      await proceed.click();
      await page.getByText('Your cart could not be verified. Retry checking current prices and stock.', { exact: true }).waitFor();
      assert(new URL(page.url()).pathname === path('cart'), `${source}: failed final verification stays on Cart`);
      failCatalogue = false;
      stock = 0;
      await page.reload();
      await page.waitForFunction(() => document.querySelector('.shopping-cart')?.dataset.cartStatus !== 'loading');
      assert(await proceed.isDisabled(), `${source}: unavailable stock blocks Checkout`);
      await page.goto(origin + path('checkout')); await checkoutReady();
      assert(!(await snap()).cartCompleted, `${source}: URL alone never completes Cart`);
      assert(submissions.every(({ url, body }) => !/payment|razorpay|\/orders(?:\/|$)/i.test(new URL(url).pathname)
        && !/Test Person|test@example|incomplete@|9876543210|12 Main Road|560001|fullName|addressLine1|postalCode/.test(body)), `${source}: no payment, order or customer network submissions`);
      report.sources.push({ source, catalogueRequests: requests,
        nonGetDestinations: submissions.map(({ url }) => url) });
    } catch (error) {
      const diagnostics = await page.evaluate(async () => {
        const { default: getOrderContext } = await import('/scripts/controllers/order-context.js');
        const current = getOrderContext(document).getSnapshot();
        return { route: current.route, checking: current.checking,
          navigationMessage: current.navigationMessage,
          coupon: current.appState.checkout.coupon, reasons: current.order?.reasons };
      }).catch(() => null);
      throw new Error(`${source}: ${error.message}\nDiagnostics: ${JSON.stringify(diagnostics)}`);
    } finally { await context.close(); }
  }
  assert(report.errors.length === 0, `No browser errors: ${report.errors.join('; ')}`);
  return report;
}

async function inspectDeliveredCheckout(browser, { checkoutPath = '/checkout' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`http://localhost:4192${checkoutPath}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('.contact-information')?.dataset.contactStatus === 'ready'
      && document.querySelector('.delivery-address')?.dataset.addressStatus === 'ready'
      && document.querySelector('.shipping-method')?.dataset.preferencesStatus === 'ready');
    const pricingSettled = await page.waitForFunction(async () => {
      const { getDiscoveryPricing } = await import(new URL('/scripts/controllers/product-discovery-context.js', window.location.href).href);
      return ['ready', 'error'].includes(getDiscoveryPricing(document).getSnapshot().status);
    }, null, { timeout: 25000 }).then(() => true, () => false);
    const result = await page.evaluate(async () => {
      const state = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      const { default: getOrderContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
      const current = getOrderContext(document).getSnapshot();
      return { evidence: 'Public Checkout main and linked sheets with local code, fixture head/navigation',
        path: window.location.pathname,
        h1Count: document.querySelectorAll('main h1').length,
        brokenImages: [...document.querySelectorAll('main img')].filter((image) => image.complete && !image.naturalWidth).map((image) => image.getAttribute('src')),
        contactSpans: Object.fromEntries(state.getContactSchema().fields.map((field) => [field.id, field.span])),
        pricingStatus: current.pricing.status,
        validationReady: current.checkout.validationReady,
        paymentDisabled: document.querySelector('.order-summary-proceed').disabled,
        draftKeys: Object.keys(sessionStorage).filter((key) => key.includes('checkout-draft')) };
    });
    result.pricingSettled = pricingSettled;
    const publicOrigin = 'https://main--eds-block-product--manaswini-mahala.aem.page';
    const localPage = await context.request.get(`${publicOrigin}/local/checkout`);
    result.publicLocalCheckoutStatus = localPage.status();
    result.publicLocalMetadata = await page.evaluate(async (html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const { default: readProductSource } = await import(new URL('/scripts/config/product-source.js', window.location.href).href);
      return readProductSource(doc);
    }, await localPage.text());
    const summaryCode = await context.request.get(`${publicOrigin}/blocks/order-summary/order-summary.js`);

    result.screenshots = [];
    for (const [width, height] of [[1440, 1100], [390, 844]]) {
      await page.setViewportSize({ width, height });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) {
        throw new Error('Delivered Checkout has horizontal overflow.');
      }
      const overlap = await page.evaluate(() => {
        const bounds = ['contact-information', 'delivery-address', 'shipping-method', 'order-summary']
          .map((role) => document.querySelector(`main .${role}`).getBoundingClientRect());
        return bounds.some((first, index) => bounds.slice(index + 1).some((second) => first.left < second.right
          && first.right > second.left && first.top < second.bottom && first.bottom > second.top));
      });
      if (overlap) throw new Error('Delivered Checkout blocks overlap.');
      const selected = checkoutPath.startsWith('/local/') ? 'local' : 'dummyjson';
      const screenshot = `${tmpdir()}/checkout-12-5-delivered-${selected}-${width}.png`;
      await page.screenshot({ path: screenshot, fullPage: true });
      result.screenshots.push(screenshot);
    }
    if (result.validationReady || !result.paymentDisabled || result.draftKeys.length || errors.length) {
      throw new Error('Delivered empty Checkout did not fail closed without customer drafts.');
    }
    return { ...result, errors };
  } finally { await context.close(); }
}

if (process.argv[1] && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase()) {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.argv[2] ?? 'playwright');
  const regression = process.argv[3];
  const names = ['forms', 'contact-information', 'delivery-address', 'shipping-method',
    'shopping-cart', 'order-summary', 'checkout-integration', 'pdp', 'header', 'delivered', 'delivered-local'];
  if (regression && !names.includes(regression)) throw new Error('Unknown regression suite.');
  const reportPath = `${tmpdir()}/checkout-12-5-${regression ?? 'production'}.json`;
  console.log(`Starting ${regression ?? 'production Checkout'} journey`);
  await writeFile(reportPath, JSON.stringify({ status: 'starting', at: Date.now() }));
  const browser = await chromium.launch({ channel: 'msedge', headless: true, timeout: 15000 });
  let result;
  try {
    let run = runCheckoutJourney;
    if (regression?.startsWith('delivered')) run = inspectDeliveredCheckout;
    else if (regression) run = (await import(new URL(`./${regression}-journey.mjs`, import.meta.url))).default;
    result = await run(browser, { origin: regression ? 'http://localhost:4190' : 'http://localhost:4191',
      checkoutPath: regression === 'delivered-local' ? '/local/checkout' : '/checkout' });
    console.log(JSON.stringify(result));
  } catch (error) {
    result = { error: error.stack };
    console.error(error);
    process.exitCode = 1;
  } finally {
    await writeFile(reportPath, JSON.stringify(result, null, 2));
    const owned = process._getActiveHandles().find((handle) => handle.spawnargs?.[0]?.toLowerCase().includes('msedge.exe'));
    const timer = setTimeout(() => owned?.kill(), 5000);
    await browser.close();
    clearTimeout(timer);
  }
}