/* eslint-env node */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const report = {
  assertions: 0, cases: 0, errors: [], forbidden: [], screenshots: [],
};
const check = (condition, message) => { report.assertions += 1; assert(condition, message); };

async function run(browser, origin = 'http://localhost:4191') {
  for (const source of ['local', 'dummyjson']) {
    for (const method of ['card', 'upi', 'cod']) {
      const partial = source === 'local' && method === 'card';
      const scenario = method === 'card' ? `order-confirmation-card${partial ? '-partial' : ''}`
        : `${method}-order-confirmation`;
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        page.on('pageerror', (error) => report.errors.push(error.message));
        await context.route((url) => url.port === '3002' || url.hostname.includes('razorpay')
          || url.hostname === 'quickchart.io' || url.hostname === 'api.frankfurter.dev', (request) => {
          report.forbidden.push(request.request().url());
          return request.abort();
        });
        await page.goto(`${origin}/test/payment.html?source=${source}&scenario=${scenario}`);
        await page.locator('.payment-content').waitFor();
        await page.waitForFunction(() => document.body.dataset.fixture === 'ready'
          && document.querySelector('[data-checkout-ready="true"]'));
        if (method === 'card') {
          await page.locator('.payment-methods input[value="card"]').check();
          await page.locator('.payment-use-test-card').click();
          await page.locator('.payment-simulation-outcome:visible').selectOption('success');
          await page.locator('.payment-pay').click();
        } else if (method === 'upi') {
          await page.locator('.payment-methods input[value="upi"]').check();
          await page.locator('.payment-simulation-outcome:visible').selectOption('success');
          await page.locator('.payment-pay').click();
        } else {
          await page.locator('.payment-methods input[value="cod"]').check();
          await page.locator('.payment-cod-contact-check').selectOption('pass');
          await page.locator('.payment-pay').click();
        }
        await page.locator('.payment-continue-order').waitFor({ state: 'visible' });
        await page.locator('.payment-continue-order').evaluate((button) => {
          button.click(); button.click();
        });
        await page.waitForURL(/\/order-confirmation\?checkoutId=/);
        await page.locator('.order-confirmation-success-heading').waitFor();
        const reference = await page.locator('.order-confirmation-reference').textContent();
        check(reference === 'Order reference: ORD-FICTIONAL-CHECKOUT', `${source}/${method}: stable reference`);
        const confirmationImages = await page.locator('.order-confirmation-item-image').evaluateAll((images) => images.map((image) => ({
          src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0,
        })));
        check(confirmationImages.every((image) => image.loaded
          && image.src && !image.src.endsWith('/icons/cart.svg')),
          `${source}/${method}: catalogue or snapshot thumbnails load (${JSON.stringify(confirmationImages)})`);
        check(
          await page.locator('.order-confirmation-items').textContent().then((text) => text.includes('Fictional Laptop') && /Qty:\s*3/.test(text)),
          `${source}/${method}: quote-time product and quantity`,
        );
        const statusText = await page.locator('.order-confirmation-status').textContent();
        if (method === 'card') check(statusText.includes('not provider-verified'), 'Card remains a mock simulation');
        if (method === 'upi') check(statusText.includes('not provider-verified'), 'UPI remains simulated');
        if (method === 'cod') check(statusText.includes('due on delivery'),
          'COD remains unpaid');
        const totalsText = await page.locator('.order-confirmation-totals').textContent();
        check(totalsText.includes('Total'), 'Snapshot price breakdown and total are present');
        const shoppingHref = await page.locator('.order-confirmation-shopping').getAttribute('href');
        const expectedCart = source === 'local' ? '/local/cart' : '/cart';
        check(shoppingHref === expectedCart, 'Continue Shopping preserves source');
        const deliveryVisible = await page.locator('.order-confirmation-delivery-address').isVisible();
        check(deliveryVisible, 'Associated delivery details display');
        const commerceKey = `product-discovery.commerce.v2.${source}`;
        const cartJson = await page.evaluate((key) => localStorage.getItem(key), commerceKey);
        const cartAfter = JSON.parse(cartJson);
        if (partial) {
          const partialCart = cartAfter.cart.length === 1
            && cartAfter.cart[0].productId === 'item' && cartAfter.cart[0].quantity === 2;
          check(partialCart, 'Only the purchased quantity is removed');
        } else {
          check(cartAfter.cart.length === 0, 'Purchased cart quantity is removed');
        }
        const wishlistProductId = source === 'local' ? 'item' : '1';
        check(
          cartAfter.wishlistIds.includes(wishlistProductId),
          `${source}/${method}: Wishlist is preserved (${JSON.stringify(cartAfter.wishlistIds)})`,
        );
        const clearMarker = await page.evaluate(
          (key) => sessionStorage.getItem(key),
          `product-discovery.completed-cart.v1.${source}`,
        );
        check(clearMarker?.includes('fictional-checkout'), 'Completion cart mutation is marked once');
        const fixtureBefore = await page.evaluate(() => JSON.parse(sessionStorage.getItem('order-confirmation-fixture')));
        check(
          JSON.parse(fixtureBefore.commerceBeforeCompletion).wishlistIds
            .includes(source === 'local' ? 'item' : '1'),
          `Wishlist is seeded before completion (${fixtureBefore.commerceBeforeCompletion})`,
        );
        check(fixtureBefore.completeCount === 1, 'Duplicate clicks complete the backend checkout once');
        check(
          fixtureBefore.calls.filter((call) => call.path.endsWith('/complete')).length === 1,
          'Completion uses one backend command',
        );
        check(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          'Confirmation fits desktop width',
        );
        const desktopScreenshot = join(tmpdir(), `order-confirmation-${source}-${method}-desktop.png`);
        await page.screenshot({ path: desktopScreenshot, fullPage: true });
        report.screenshots.push(desktopScreenshot);
        await page.setViewportSize({ width: 390, height: 844 });
        check(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          'Confirmation fits mobile width',
        );
        const screenshot = join(tmpdir(), `order-confirmation-${source}-${method}-mobile.png`);
        await page.screenshot({ path: screenshot, fullPage: true });
        report.screenshots.push(screenshot);
        await page.reload();
        await page.locator('.order-confirmation-success-heading').waitFor();
        check(
          await page.locator('.order-confirmation-reference').textContent() === reference,
          `${source}/${method}: refresh retrieves the same order`,
        );
        check(await page.evaluate((key) => localStorage.getItem(key), commerceKey)
          === JSON.stringify(cartAfter), 'Refresh does not repeat cart mutation');
        const confirmationCalls = await page.evaluate(() => window.orderConfirmationFixture.calls);
        check(
          confirmationCalls.every((call) => call.method === 'GET' || call.path === '/v1/session')
          && confirmationCalls.every((call) => !call.path.endsWith('/complete')),
          'Refresh retrieves the completed order without completing it again',
        );
        report.cases += 1;

        for (const [invalidPath, expectedText] of [
          ['/order-confirmation#scenario=missing', 'missing or invalid'],
          ['/order-confirmation?checkoutId=fictional-checkout&checkoutId=again#scenario=duplicate', 'missing or invalid'],
          ['/order-confirmation?checkoutId=fictional-checkout&extra=x#scenario=extra', 'missing or invalid'],
          ['/order-confirmation?checkoutId=fictional-checkout#scenario=unconfirmed', 'could not be confirmed'],
          ['/order-confirmation?checkoutId=unknown#scenario=not-found', 'could not be verified'],
        ]) {
          await page.goto(`${origin}${invalidPath}`);
          await page.locator('.order-confirmation-content').waitFor();
          await page.waitForFunction(() => document.querySelector('.order-confirmation-status').dataset.state !== 'loading');
          const status = await page.locator('.order-confirmation-status').textContent();
          check(status.toLowerCase().includes(expectedText), `${invalidPath}: truthful unavailable state`);
          check(
            await page.locator('.order-confirmation-heading').textContent() !== 'Order Confirmed',
            `${invalidPath}: no false success`,
          );
          if (expectedText === 'missing or invalid') {
            check(
              (await page.evaluate(() => window.orderConfirmationFixture.calls)).length === 0,
              'Invalid direct navigation makes no backend request',
            );
          }
        }
      } finally { await context.close(); }
    }
  }
  check(report.errors.length === 0, report.errors.join('\n'));
  check(report.forbidden.length === 0, 'No live backend, provider or external rate calls');
  return report;
}

if (process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase()) {
  const require = createRequire(import.meta.url);
  const playwright = require.resolve('playwright', { paths: [join(tmpdir(), 'eds-gate6-playwright')] });
  const { chromium } = (await import(pathToFileURL(playwright).href)).default;
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const result = await run(browser, process.argv[2]);
    await writeFile(join(tmpdir(), 'order-confirmation-results.json'), JSON.stringify(result, null, 2));
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally { await browser.close(); }
}
