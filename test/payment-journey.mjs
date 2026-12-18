/* eslint-env node */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

async function runCases(browser, origin, cases, exercise) {
  const report = {
    assertions: 0, cases: 0, errors: [], forbidden: [], screenshots: [],
  };
  const check = (condition, message) => { report.assertions += 1; assert(condition, message); };
  for (const source of ['local', 'dummyjson']) {
    for (const scenario of cases) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        page.on('pageerror', (error) => report.errors.push(error.message));
        await context.route((url) => url.port === '3002' || url.hostname.includes('razorpay')
          || url.hostname === 'quickchart.io', (route) => {
          report.forbidden.push(route.request().url());
          return route.abort();
        });
        await context.route('https://api.frankfurter.dev/**', async (route) => {
          const current = await page.evaluate(() => {
            window.paymentFixture.fxRequests += 1;
            return { rate: window.paymentFixture.fxRate, failed: window.paymentFixture.fxFailure };
          });
          await route.fulfill({
            status: current.failed ? 503 : 200,
            json: ['INR', 'EUR', 'GBP'].map((quote) => ({
              base: 'USD', quote, rate: current.rate, date: new Date().toISOString().slice(0, 10),
            })),
          });
        });
        await page.goto(`${origin}/test/payment.html?source=${source}&${scenario}`);
        await page.locator('.payment-content').waitFor();
        await page.waitForFunction(async ({ fx, billing }) => {
          const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
          const value = getContext(document).getSnapshot();
          return (billing ? value.paymentEntry.status === 'ready' : value.paymentEntry.ready) && value.order.canProceed
            && !!value.order.display?.total && value.pricing.status === 'ready'
            && (!fx || value.appState.checkout.coupon.status === 'valid');
        }, { fx: scenario.startsWith('scenario=fx'), billing: scenario.startsWith('scenario=billing') });
        const snapshot = () => page.evaluate(async () => {
          const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
          const value = getContext(document).getSnapshot();
          const app = value.appState;
          return {
            total: value.order.display?.total,
            accepted: !!app.payment.review?.accepted,
            preserved: [app.cart, {
              shippingMethodId: app.checkout.shippingMethodId, couponCode: app.checkout.coupon.code,
            }, app.checkoutDetails, app.checkoutDraft.expiresAt],
            rate: value.pricing.quote?.rate,
            requests: window.paymentFixture.fxRequests,
            calls: window.paymentFixture.calls,
            launches: window.paymentFixture.opened,
            active: app.payment.activeCheckoutId,
            binding: app.payment.binding,
          };
        });
        const pay = async () => {
          await page.locator('.payment-pay').evaluate((node) => { node.click(); node.click(); });
          await page.waitForFunction(() => {
            if (new URL(location.href).pathname === '/order-confirmation') return true;
            const content = document.querySelector('.payment-content');
            return content && content.getAttribute('aria-busy') === 'false';
          });
        };
        const invalidate = () => page.evaluate(async () => {
          const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
          getContext(document).invalidatePaymentReview();
        });
        await exercise({
          page, source, scenario, snapshot, pay, invalidate, check, report,
        });
        check(await page.evaluate(() => window.paymentFixture.unexpected.length) === 0, 'No external fixture requests');
        report.cases += 1;
      } finally { await context.close(); }
    }
  }
  check(report.errors.length === 0, report.errors.join('\n'));
  check(report.forbidden.length === 0, 'No real backend or provider requests');
  return report;
}

export async function runBillingJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin,
    ['billing-card', 'billing-upi', 'billing-cod', 'billing-missing', 'billing-duplicate', 'billing-invalid', 'billing-unknown']
      .map((value) => `scenario=${value}`), async ({ page, source, scenario, pay, snapshot, check, report }) => {
      const state = () => page.evaluate(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', location.href).href);
        return store.getState().checkoutDetails;
      });
      if (['scenario=billing-missing', 'scenario=billing-duplicate', 'scenario=billing-invalid', 'scenario=billing-unknown'].includes(scenario)) {
        await pay();
        check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'Invalid billing participation blocks submission');
        check((await snapshot()).launches === 0, 'No hosted checkout with invalid billing participation');
        if (scenario.endsWith('invalid') || scenario.endsWith('unknown')) {
          check(await page.locator('.delivery-address').getAttribute('data-address-status') === 'error', 'Duplicate configuration rejects explicitly');
        }
        return;
      }
      const billing = page.locator('.delivery-address[data-address-type="billing"]');
      await page.waitForFunction(async () => {
        const block = document.querySelector('[data-address-type="billing"]');
        const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', location.href).href);
        return block?.dataset.addressStatus === 'ready'
          && getContext(document).getSnapshot().paymentEntry.ready;
      });
      const checkbox = billing.locator('.delivery-address-same');
      check(await checkbox.isChecked(), 'Same as delivery defaults to checked');
      check(await billing.locator('form').isHidden(), 'Independent form is hidden by default');
      await checkbox.uncheck();
      const method = scenario.split('-').pop();
      await page.locator(`.payment-methods input[value="${method}"]`).check();
      if (method === 'card') {
        await page.locator('.payment-card-number').fill('4242 4242 4242 4242');
        await page.locator('.payment-card-name').fill('TEST USER');
        await page.locator('.payment-card-expiry').fill('12/30');
        await page.locator('.payment-card-cvv').fill('123');
      }
      if (method === 'upi') {
        await page.locator('.payment-upi-option input[value="id"]').check();
        await page.locator('.payment-upi-id').fill('demo@poc');
      }
      await pay();
      check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), `${method}: invalid billing blocks attempts`);
      const focusedField = await page.evaluate(() => document.activeElement
        .closest('[data-field-id]')?.dataset.fieldId ?? document.activeElement.className);
      check(focusedField === 'addressLine1', `First invalid billing field receives focus (${focusedField})`);
      await billing.locator('[data-field-id="addressLine1"] input').fill('Independent Billing Road');
      await billing.locator('[data-field-id="country"] select').selectOption('US');
      await billing.locator('[data-field-id="state"] select').selectOption('US-CA');
      await billing.locator('[data-field-id="city"] select').selectOption('US-CA-SFO');
      await billing.locator('[data-field-id="postalCode"] input').fill('94105');
      const independent = (await state()).billingAddress;
      await checkbox.check();
      await page.evaluate(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', location.href).href);
        store.setDeliveryAddressDetails({ addressLine1: 'Updated Delivery Road' });
      });
      check((await state()).deliveryAddress.addressLine1 === 'Updated Delivery Road', 'Delivery changes remain live');
      await checkbox.uncheck();
      check(isDeepStrictEqual((await state()).billingAddress, independent), 'Toggle preserves independent billing values');
      check(await billing.locator('[data-field-id="addressLine1"] input').inputValue() === 'Independent Billing Road', 'Reused renderer binds independent values');
      if (method === 'card') {
        await page.locator('.payment-card-number').fill('4242 4242 4242 4242');
        await page.locator('.payment-card-name').fill('TEST USER');
        await page.locator('.payment-card-expiry').fill('12/30');
        await page.locator('.payment-card-cvv').fill('123');
        await page.evaluate(async () => {
          const section = document.createElement('div');
          section.className = 'section';
          const wrapper = document.createElement('div');
          const address = document.querySelector('[data-address-type="billing"]').cloneNode(false);
          address.removeAttribute('data-address-type');
          address.innerHTML = '<div><div>Heading</div><div>Delivery Address</div></div><div><div>Description</div><div>Delivery details</div></div><div><div>Schema version</div><div>1</div></div><div><div>Fields</div><div><a href="/test/fixtures/forms-da-address.json">Fields</a></div></div>';
          wrapper.append(address); section.append(wrapper); document.querySelector('main').append(section);
          const { default: decorate } = await import(new URL('/blocks/delivery-address/delivery-address.js', location.href).href);
          decorate(address);
        });
        const delivery = page.locator('[data-address-type="delivery"]');
        await page.waitForFunction(() => document.querySelector('[data-address-type="delivery"]')?.dataset.addressStatus === 'ready');
        check(await delivery.locator('[data-field-id="addressLine1"] input').inputValue() === 'Updated Delivery Road', 'Absent Address type retains delivery binding');
        await delivery.locator('[data-field-id="country"] select').selectOption('US');
        check(await delivery.locator('[data-field-id="state"] select').inputValue() === ''
          && await delivery.locator('[data-field-id="city"] select').isDisabled(), 'Delivery retains geographic parent clearing');
        await checkbox.check();
        await pay();
        check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'Invalid inherited delivery blocks payment');
        check(await checkbox.isChecked(), 'Invalid inherited address never silently switches modes');
        await delivery.locator('[data-field-id="country"] select').selectOption('IN');
        await delivery.locator('[data-field-id="state"] select').selectOption('IN-KA');
        await delivery.locator('[data-field-id="city"] select').selectOption('IN-KA-BLR');
        await checkbox.uncheck();
        await delivery.evaluate((node) => node.closest('.section').remove());
      }
      const before = await snapshot();
      if (method === 'cod') {
        await page.locator('.payment-simulation-outcome:visible').selectOption('fail');
        await pay();
        check(isDeepStrictEqual((await state()).billingAddress, independent), 'Confirmed payment failure preserves billing');
        check((await snapshot()).calls.filter((call) => call.path === '/v1/attempts').length === 1, 'Confirmed simulated failure is recorded once');
        await page.locator('.payment-simulation-outcome:visible').selectOption('pass');
      } else if (method === 'upi') {
        for (const outcome of ['failure', 'timeout']) {
          await page.locator('.payment-simulation-outcome:visible').selectOption(outcome);
          await pay();
          const localAttempt = await page.evaluate(async () => {
            const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
            const { payment } = store.getState();
            return payment.attempts[payment.binding?.attemptId];
          });
          const expectedStatus = outcome === 'failure' ? 'Failed' : 'Timed out';
          const retryable = localAttempt?.status === expectedStatus
            && localAttempt.retryAllowed && !localAttempt.reconciliationRequired;
          check(retryable, `UPI ${outcome}: backend confirms retry eligibility`);
          const retainedId = await page.locator('.payment-upi-id').inputValue();
          check(retainedId === 'demo@poc', `UPI ${outcome}: ID remains available for retry`);
          const payEnabled = await page.locator('.payment-pay').isEnabled();
          check(payEnabled, `UPI ${outcome}: Pay remains enabled for retry`);
          const retryState = await state();
          check(isDeepStrictEqual(retryState.billingAddress, independent),
            `UPI ${outcome}: billing remains preserved`);
          const retrySnapshot = await snapshot();
          check(isDeepStrictEqual(retrySnapshot.preserved, before.preserved),
            `UPI ${outcome}: Cart and Checkout details remain preserved`);
        }
        await page.locator('.payment-simulation-outcome:visible').selectOption('success');
      }
      await pay();
      const expectedAttempts = { card: 1, upi: 3, cod: 2 }[method];
      check((await snapshot()).calls.filter((call) => call.path === '/v1/attempts').length === expectedAttempts,
        `${method}: valid billing allows the explicit attempts`);
      check(isDeepStrictEqual((await state()).billingAddress, independent), 'Submission preserves billing values');
      const draft = await page.evaluate((catalogueSource) => JSON.parse(sessionStorage.getItem(`product-discovery.checkout-draft.v3.${catalogueSource}`)), source);
      check(draft.version === 3 && !draft.billingSameAsDelivery
        && draft.billingAddress.values.addressLine1 === 'Independent Billing Road', 'V2 persists independent billing and preference');
      check(draft.expiresAt === before.preserved[3], 'Billing edits and submission do not renew expiry');
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        check(await page.evaluate(() => {
          const address = document.querySelector('[data-address-type="billing"]').parentElement;
          const actions = document.querySelector('.payment-action-area');
          return Boolean(address.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING)
            && actions.getBoundingClientRect().top >= address.getBoundingClientRect().bottom
            && document.documentElement.scrollWidth <= innerWidth;
        }), `${source}/${width}: actions follow Billing in DOM and layout without overflow`);
        if (method === 'cod' && [1440, 390].includes(width)) {
          const path = join(tmpdir(), `payment-billing-${source}-${width}.png`);
          await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
        }
      }
      await page.goto(`${origin}/test/payment.html?source=${source}&scenario=${scenario.slice(9)}&seed=0`);
      await page.waitForFunction(() => document.querySelector('[data-address-type="billing"]')?.dataset.addressStatus === 'ready');
      check(isDeepStrictEqual((await state()).billingAddress, independent), 'Refresh restores billing values');
      check(!(await state()).billingSameAsDelivery, 'Refresh restores independent billing preference');
      check((await snapshot()).preserved[3] === before.preserved[3], 'Refresh preserves original expiry');
    });
}

export async function runCodJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin,
    ['cod', 'cod-loss', 'cod-card-blocked', 'cod-upi-blocked'].map((value) => `scenario=${value}`),
    async ({ page, source, scenario, snapshot, pay, check, report }) => {
      const baseline = await snapshot();
      await page.locator('.payment-methods input[value="cod"]').check();
      check(await page.locator('.payment-pay').textContent() === 'Place Order', 'COD uses Place Order');
      check((await page.locator('.payment-panel-copy').textContent()).includes('ownership is not verified'), 'Contact simulation does not claim ownership');
      check(await page.locator('.payment-upi-options').isHidden(), 'COD hides UPI controls');
      check(await page.locator('.payment-cod-contact-check').isVisible(), 'Compact contact check is visible');
      if (scenario.endsWith('blocked')) {
        await pay();
        check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'Existing unresolved method blocks COD');
        check((await page.locator('.payment-status').textContent()).includes('unresolved'), 'Unresolved feedback remains visible');
        return;
      }
      if (scenario === 'scenario=cod-loss') {
        await page.evaluate(() => { window.paymentFixture.loseResponse = true; });
        await pay();
        check(await page.locator('.payment-pay').isDisabled(), 'Lost response blocks duplicate acceptance');
        await page.locator('.payment-check-status').click();
        await page.waitForFunction(() => document.querySelector('.payment-content').getAttribute('aria-busy') === 'false');
        check(await page.locator('.payment-pay').isDisabled(), 'Reads cannot clear keyed-write uncertainty');
        check((await snapshot()).calls.filter((call) => call.path === '/v1/attempts').length === 1, 'Only one request after loss');
        check(!(await snapshot()).calls.some((call) => /\/(verify|resume|reconcile)$/.test(call.path)), 'COD recovery does not use Razorpay');
        return;
      }
      await page.evaluate(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', location.href).href);
        store.setContactDetails({ mobile: '123' });
      });
      await pay();
      check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'Existing mobile validation blocks COD');
      await page.evaluate(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', location.href).href);
        store.setContactDetails({ mobile: '9876543210' });
        window.paymentFixture.mismatch = true;
      });
      await pay();
      check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'Exact quote mismatch blocks COD');
      await page.evaluate(() => { window.paymentFixture.mismatch = false; });
      for (const contactCheck of ['fail', 'pass']) {
        await page.locator('.payment-cod-contact-check').selectOption(contactCheck);
        await pay();
        const result = await page.evaluate(async () => {
          const store = await import(new URL('/scripts/state/app-state.js', location.href).href);
          const payment = store.getState().payment;
          return { attempt: payment.attempts[payment.binding?.attemptId],
            checkout: payment.checkouts[payment.activeCheckoutId] };
        });
        const accepted = contactCheck === 'pass';
        check(result.attempt?.status === (accepted ? 'Successful' : 'Failed'), 'Backend controls contact-check result');
        check(result.attempt.kind === 'cod-simulated' && !result.attempt.paymentVerified
          && result.attempt.provider === null && result.attempt.providerOrderStatus === null, 'COD remains unpaid');
        check(result.checkout.canComplete === accepted, 'Only COD acceptance permits eventual Confirmation');
        check(result.attempt.retryAllowed === !accepted, 'Confirmed contact failure permits retry');
        check(isDeepStrictEqual((await snapshot()).preserved, baseline.preserved), 'Cart and checkout details preserved');
      }
      check(await page.locator('.payment-status').textContent() === 'Order accepted. Payment due on delivery.', 'Exact unpaid acceptance message');
      check(await page.locator('.payment-pay').isDisabled(), 'Accepted COD cannot submit again');
      check(await page.locator('.payment-check-status').isHidden(), 'Accepted COD is not unresolved');
      check(await page.locator('.payment-history-panel, .payment-record').count() === 0, 'No history cards');
      const final = await snapshot();
      check(final.launches === 0 && !final.calls.some((call) => /\/(verify|resume|reconcile)$/.test(call.path)), 'No Razorpay paths');
      check(final.calls.filter((call) => call.path === '/v1/attempts').length === 2, 'Double clicks produce only one failure and one acceptance');
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${source}/${width}: no overflow`);
        if (width !== 320) {
          const path = join(tmpdir(), `payment-cod-${source}-${width}.png`);
          await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
        }
      }
    });
}

export async function runCardJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin, ['card'].map((value) => `scenario=${value}`),
    async ({ page, source, scenario, snapshot, pay, check }) => {
      const baseline = await snapshot();
      await page.locator('.payment-card-number').fill('4242 4242 4242 4242');
      await page.locator('.payment-card-name').fill('TEST USER');
      await page.locator('.payment-card-expiry').fill('12/30');
      await page.locator('.payment-card-cvv').fill('123');
      check(await page.locator('.payment-pay').isEnabled(), 'Approved fictional Card enables Pay');
      check(await page.evaluate(() => !JSON.stringify([localStorage, sessionStorage])
        .includes('4242424242424242')), 'Card details are not persisted');
      for (const outcome of ['failure', 'timeout', 'success']) {
        await page.locator('.payment-simulation-outcome:visible').selectOption(outcome);
        await pay();
        const state = await page.evaluate(async () => {
          const app = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
          const payment = app.getState().payment;
          return { attempt: payment.attempts[payment.binding?.attemptId],
            checkout: payment.checkouts[payment.activeCheckoutId] };
        });
        check(state.attempt?.status === { failure: 'Failed', timeout: 'Timed out', success: 'Successful' }[outcome],
          `Backend Card ${outcome} is displayed`);
        check(state.attempt?.kind === 'card-simulated' && !state.attempt.paymentVerified
          && state.attempt.provider === null, 'Card never fabricates provider evidence');
        check(state.attempt?.retryAllowed === (outcome !== 'success'),
          `Card ${outcome} uses backend retry eligibility`);
        check(await page.evaluate(() => window.paymentFixture.cardCount)
          === ['failure', 'timeout', 'success'].indexOf(outcome) + 1,
        'Card duplicate Pay submits once');
        check(isDeepStrictEqual((await snapshot()).preserved, baseline.preserved),
          'Cart and checkout details survive Card outcomes');
      }
      await page.waitForURL(/\/order-confirmation\?checkoutId=/);
      check(new URL(page.url()).pathname === '/order-confirmation',
        'Card success automatically opens Order Confirmation');
      check(await page.evaluate(() => !JSON.stringify([localStorage, sessionStorage])
        .includes('4242424242424242') && !JSON.stringify([localStorage, sessionStorage]).includes('TEST USER')),
      'Card number and holder name are never persisted');
      const final = await snapshot();
      check(!final.calls.some((call) => /\/(verify|resume|reconcile)$/.test(call.path)),
        'Card never enters Razorpay recovery paths');
    });
}

export async function runUpiJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin, ['upi-id', 'upi-qr', 'upi-qr-error', 'upi-usd', 'upi-loss', 'upi-blocked']
    .map((value) => `scenario=${value}`), async ({
      page, source, scenario, snapshot, pay, check, report,
    }) => {
      const baseline = await snapshot();
      if (scenario === 'scenario=upi-qr-error') {
        await page.evaluate(() => { window.paymentFixture.qrFailure = true; });
      }
      await page.locator('.payment-methods input[value="upi"]').check();
      await page.waitForFunction(() => document.querySelector('.payment-content').getAttribute('aria-busy') === 'false');
      if (scenario === 'scenario=upi-usd') {
        check(await page.locator('.payment-pay').isDisabled(), 'UPI rejects non-INR');
        check((await page.locator('.payment-status').textContent()).includes('INR only'), 'INR restriction is visible');
        check((await snapshot()).calls.length === 0, 'Non-INR selection makes no payment requests');
        await page.locator('.payment-methods input[value="card"]').check();
        await page.locator('.payment-card-number').fill('4242 4242 4242 4242');
        await page.locator('.payment-card-name').fill('TEST USER');
        await page.locator('.payment-card-expiry').fill('12/30');
        await page.locator('.payment-card-cvv').fill('123');
        check(await page.locator('.payment-pay').isEnabled(), 'Card remains available');
        return;
      }
      if (scenario === 'scenario=upi-qr-error') {
        check(await page.locator('.payment-qr-retry').isVisible(), 'QR failure offers retry');
        check(await page.locator('.payment-pay').isDisabled(), 'Missing QR cannot submit');
        await page.evaluate(() => { window.paymentFixture.qrFailure = false; });
        await page.locator('.payment-qr-retry').click();
        await page.waitForFunction(() => document.querySelector('.payment-content').getAttribute('aria-busy') === 'false');
      }
      await page.waitForFunction(() => document.querySelector('.payment-qr').naturalWidth > 0);
      check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'QR display never creates a payment');
      check((await page.locator('.payment-qr-status').textContent()).includes('Not payable'), 'QR is explicitly fictional');
      check(await page.locator('.payment-upi-id-panel').isHidden(), 'QR hides UPI ID controls');
      check(await page.locator('.payment-history-panel, .payment-record').count() === 0, 'No history cards');
      if (scenario === 'scenario=upi-blocked') {
        await pay();
        check((await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'Unresolved Card blocks UPI creation');
        check((await page.locator('.payment-status').textContent()).includes('unresolved'), 'Unresolved guard remains visible');
        return;
      }
      if (scenario === 'scenario=upi-loss') {
        await page.evaluate(() => { window.paymentFixture.loseResponse = true; });
        await pay();
        check(await page.locator('.payment-pay').isDisabled(), 'Lost response blocks another submission');
        await page.locator('.payment-check-status').click();
        await page.waitForFunction(() => document.querySelector('.payment-content').getAttribute('aria-busy') === 'false');
        check(await page.locator('.payment-pay').isDisabled(), 'Recovery reads do not clear keyed-write uncertainty');
        check((await snapshot()).calls.filter((call) => call.path === '/v1/attempts').length === 1, 'No duplicate after response loss');
        return;
      }
      const idMode = scenario === 'scenario=upi-id';
      if (idMode) {
        await page.locator('.payment-upi-options input[value="id"]').check();
        await page.locator('.payment-upi-id').fill('bad id');
        check(await page.locator('.payment-upi-id').getAttribute('aria-invalid') === 'true', 'Inline invalid format');
        check(await page.locator('.payment-pay').isDisabled(), 'Invalid ID blocks Pay');
        check(await page.locator('.payment-qr-panel').isHidden(), 'ID option hides QR');
      }
      for (const outcome of ['failure', 'timeout', 'success']) {
        if (idMode) await page.locator('.payment-upi-id').fill('demo@poc');
        await page.locator('.payment-simulation-outcome:visible').selectOption(outcome);
        await pay();
        const state = await page.evaluate(async () => {
          const app = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
          const payment = app.getState().payment;
          return { attempt: payment.attempts[payment.binding?.attemptId],
            checkout: payment.checkouts[payment.activeCheckoutId] };
        });
        check(state.attempt?.status === { failure: 'Failed', timeout: 'Timed out', success: 'Successful' }[outcome], `Backend ${outcome} is displayed`);
        check(state.attempt.kind === 'upi-simulated' && !state.attempt.paymentVerified
          && state.attempt.provider === null, 'No fabricated provider evidence');
        check(state.checkout.canComplete === (outcome === 'success'),
          `Only simulated success is confirmation-eligible (${outcome}): ${JSON.stringify(state.checkout)}`);
        check(state.attempt.retryAllowed === (outcome !== 'success'), 'Backend confirmed retry rule');
        check(await page.evaluate(() => window.paymentFixture.upiCount)
          === ['failure', 'timeout', 'success'].indexOf(outcome) + 1, 'Duplicate Pay submits once');
        check(isDeepStrictEqual((await snapshot()).preserved, baseline.preserved), 'Cart and checkout details preserved');
      }
      check((await page.locator('.payment-status').textContent()).includes('UPI simulation successful'), 'Success is explicitly simulated');
      check(await page.locator('.payment-pay').isDisabled(), 'Success prevents duplicate payment');
      const final = await snapshot();
      check(final.launches === 0 && !final.calls.some((call) => /\/(verify|resume|reconcile)$/.test(call.path)), 'UPI never enters Razorpay paths');
      check(await page.evaluate(() => !JSON.stringify([localStorage, sessionStorage]).includes('demo@poc')), 'UPI ID is not persisted');
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${source}/${width}: no overflow`);
        if (width !== 320) {
          const path = join(tmpdir(), `payment-upi-${idMode ? 'id' : 'qr'}-${source}-${width}.png`);
          await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
        }
      }
    });
}

export default async function runPaymentJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin, ['scenario=pay-first'], async ({
    page, source, snapshot, pay, check, report,
  }) => {
    const baseline = await snapshot();
    await page.locator('.payment-card-number').fill('4242 4242 4242 4242');
    await page.locator('.payment-card-name').fill('TEST USER');
    await page.locator('.payment-card-expiry').fill('12/30');
    await page.locator('.payment-card-cvv').fill('123');
    check(await page.locator('.payment-review, .payment-recover, .payment-replace').count() === 0, 'No standalone review, recover or replacement buttons');
    check(await page.locator('.payment-check-status').isHidden(), 'Status action is absent without an earlier payment');
    check(await page.locator('.payment-pay').isEnabled(), 'Pay is available without a separate review');
    await page.locator('input[value="upi"]').check();
    check(await page.locator('.payment-pay').isDisabled(), 'Unavailable UPI cannot submit');
    await page.locator('input[value="cod"]').check();
    check(await page.locator('.payment-pay').isEnabled(), 'COD is available');
    await page.locator('input[value="card"]').check();
    await page.locator('.payment-card-number').fill('4242 4242 4242 4242');
    await page.locator('.payment-card-name').fill('TEST USER');
    await page.locator('.payment-card-expiry').fill('12/30');
    await page.locator('.payment-card-cvv').fill('123');
    await page.evaluate(() => { window.paymentFixture.unavailable = true; });
    await pay();
    check((await snapshot()).calls.every((call) => call.path === '/v1/session'), 'Unavailable session cannot create a quote or attempt');
    check((await page.locator('.payment-status').textContent()).includes('Try again'), 'Session failure offers a clear retry');
    check(await page.locator('.payment-pay').isEnabled(), 'Pay can retry session recovery');
    await page.evaluate(() => { window.paymentFixture.unavailable = false; });
    await pay();
    await page.waitForFunction(() => window.paymentFixture.cardCount === 1
      && window.paymentFixture.currentAttempt?.status === 'Successful');
    const paid = await snapshot();
    check(paid.calls.filter((call) => call.path === '/v1/quotes').length === 1, 'Duplicate Pay performs one exact quote review');
    const creates = paid.calls.filter((call) => call.path === '/v1/attempts');
    check(creates.length === 1 && !!creates[0].key, 'Duplicate Pay creates one idempotent fictional attempt');
    check(!!paid.binding && paid.accepted && paid.launches === 0,
      'Mock Pay binds only the reviewed attempt and launches no Razorpay checkout');
    assert.deepEqual(
      paid.preserved,
      baseline.preserved,
      'Pay preserves cart, coupon, shipping and customer draft',
    );
    report.assertions += 1;
    check(await page.locator('.payment-history-panel, .payment-record').count() === 0, 'No payment history cards in the customer journey');
    if (paid.launches > 0) {
      await page.evaluate(() => window.paymentFixture.options.modal.ondismiss());
      await page.waitForFunction(() => document.activeElement === document.querySelector('.payment-check-status')
        && document.querySelector('.payment-content').getAttribute('aria-busy') === 'false');
      check(await page.locator('.payment-pay').isDisabled(), 'Dismissal cannot create or relaunch an unresolved payment');
      check(await page.locator('.payment-check-status').isVisible(), 'Dismissal exposes a focused status action');
    }
    check(await page.locator('.payment-pay').isDisabled(), 'Mock success prevents duplicate payment');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const layout = await page.evaluate(() => {
        const back = document.querySelector('.payment-back').getBoundingClientRect();
        const action = document.querySelector('.payment-pay').getBoundingClientRect();
        return document.documentElement.scrollWidth <= window.innerWidth
          && back.left < action.left && back.right <= action.left
          && action.right <= window.innerWidth;
      });
      check(layout, `${source}/${width}: Back left, Pay right, no overflow`);
      if (width !== 320) {
        const path = join(tmpdir(), `payment-pay-first-${source}-${width}.png`);
        await page.screenshot({ path, fullPage: true }); report.screenshots.push(path);
      }
    }
  });
}

export async function runHistoryJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin, ['scenario=successor-history', 'scenario=successor-unresolved'], async ({
    page, scenario, snapshot, pay, check,
  }) => {
    await pay();
    check(await page.locator('.payment-history-panel, .payment-history, .payment-record, .payment-check, .payment-resume').count() === 0, 'No customer-facing historical cards or per-attempt actions');
    const internal = () => page.evaluate(async () => {
      const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
      const { payment } = getContext(document).getSnapshot().appState;
      return {
        ids: Object.keys(payment.attempts),
        activeAttempts: payment.checkouts[payment.activeCheckoutId].attemptIds,
      };
    });
    const history = await internal();
    check(new Set(history.ids).size === history.ids.length, 'Internal history has no duplicate attempt IDs');
    check(history.ids.includes('11111111-1111-4111-8111-111111111111'), 'Replaced-checkout history remains intact internally');
    if (scenario === 'scenario=successor-history') {
      check((await snapshot()).launches === 1, 'Replaced history alone does not block a fictional successor launch');
      check((await snapshot()).calls.filter((call) => call.path === '/v1/attempts').length === 1, 'Duplicate Pay creates only one fictional successor attempt');
    } else {
      check(history.ids.length === 2 && history.activeAttempts.length === 1, 'Two distinct internal attempts belong to their own checkouts');
      check((await snapshot()).launches === 0 && (await snapshot()).calls.every((call) => call.path !== '/v1/attempts'), 'An unresolved successor never creates another order or launches');
      check(await page.locator('.payment-check-status:visible').count() === 1, 'Only one status action is visible');
      await page.locator('.payment-check-status').click();
      await page.waitForFunction(() => document.querySelector('.payment-content').getAttribute('aria-busy') === 'false');
      const calls = (await snapshot()).calls.filter((call) => call.path.endsWith('/reconcile'));
      check(calls.length === 1 && calls[0].path.includes('22222222-2222-4222-8222-222222222222'), 'The single status action checks the active successor, not replaced history');
      check((await internal()).ids.length === 2, 'Repeated hydration retains both attempts without duplicating them');
      await page.evaluate(async () => {
        window.paymentFixture.lateCaptured = true;
        const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
        await getContext(document).initializePayment();
      });
      check(await page.locator('.payment-pay').isDisabled(), 'A backend payment/review block remains enforced');
    }
  });
}

export async function runReplacementJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin, ['scenario=replacement'], async ({
    page, snapshot, pay, check,
  }) => {
    const baseline = await snapshot();
    await pay();
    check(await page.locator('.payment-replace-accept').isVisible(), 'Pay reveals eligible replacement confirmation');
    check((await page.locator('.payment-replace-accept').locator('..').textContent()).includes('could still complete'), 'Earlier-payment completion warning is retained');
    check(await page.locator('.payment-pay').isDisabled(), 'Replacement requires explicit approval');
    check(await page.locator('.payment-history-panel, .payment-record').count() === 0, 'Historical payment is retained internally only');
    await page.locator('.payment-replace-accept').check();
    await pay();
    const result = await snapshot();
    check(isDeepStrictEqual(result.preserved, baseline.preserved), 'Replacement preserves cart, coupon, shipping and customer draft');
    check(result.active === 'fictional-successor' && result.binding === null, 'Successor never inherits historical binding');
    check(result.calls.filter((call) => call.path === '/v1/checkouts').length === 1, 'Duplicate Pay creates one fictional successor command');
    check(!result.accepted && await page.locator('.payment-pay').isDisabled(), 'Successor requires fresh financial acceptance');
    await page.locator('.payment-accept').check();
    check(await page.locator('.payment-pay').isEnabled(), 'Accepted successor can continue');
    check(await page.locator('.payment-check-status').isHidden(), 'Approved replaced history alone needs no status action');
    await page.evaluate(async () => {
      window.paymentFixture.lateCaptured = true;
      window.paymentFixture.status = 'Successful';
      window.paymentFixture.version += 1;
      const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
      await getContext(document).initializePayment();
    });
    await page.waitForFunction(() => window.paymentFixture.lateCaptured
      && document.querySelector('.payment-content').getAttribute('aria-busy') === 'false');
    check(await page.locator('.payment-pay').isDisabled(), 'Discovered late capture blocks further launches');
    check((await page.locator('.payment-status').textContent()).includes('previous payment needs review'), 'Late success has an actionable warning');
    const final = await snapshot();
    check(final.active === 'fictional-successor' && final.binding === null, 'Late success remains historical');
    check(final.calls.every((call) => call.path !== '/v1/attempts') && final.launches === 0, 'Late capture testing creates no attempt or modal');
  });
}

export async function runFxReviewJourney(browser, { origin = 'http://localhost:4191' } = {}) {
  return runCases(browser, origin, ['scenario=fx', 'scenario=fx&replacement=1'], async ({
    page, scenario, snapshot, pay, invalidate, check,
  }) => {
    const replacement = scenario.includes('replacement=1');
    await page.evaluate(async () => {
      await window.paymentBrowserResult;
      const { default: getContext } = await import(new URL('/scripts/controllers/order-context.js', window.location.href).href);
      await getContext(document).preparePaymentReview();
      getContext(document).invalidatePaymentReview();
    });
    const before = await snapshot();
    await page.evaluate(() => { window.paymentFixture.fxRate = 92; });
    await pay();
    const changed = await snapshot();
    check(changed.rate === 92 && changed.requests > before.requests, 'Pay bypasses warm FX cache');
    check(changed.total.minorUnits !== before.total.minorUnits, 'Fresh FX updates total');
    check(isDeepStrictEqual(changed.preserved, before.preserved), 'Fresh FX preserves cart, coupon, shipping and customer draft');
    check(!changed.accepted && await page.locator('.payment-pay').isDisabled(), 'Changed total pauses before payment');
    const amount = (await page.locator('.payment-pay').textContent()).replace(/^Pay /, '');
    check((await page.locator('.order-summary-content').textContent()).includes(amount), 'Summary and Pay show the same fresh amount');
    if (replacement) {
      check(await page.locator('.payment-replace-accept').isVisible(), 'Replacement requires risk approval');
      await page.locator('.payment-replace-accept').check();
    } else await page.locator('.payment-accept').check();
    check(await page.locator('.payment-pay').isEnabled(), 'Explicit confirmation enables continuation');
    if (!replacement) {
      await page.locator('.payment-accept').uncheck();
      await pay();
      const unchecked = await snapshot();
      check(!unchecked.accepted && unchecked.launches === 0
        && await page.locator('.payment-pay').isDisabled(), 'Unchecking changed-total approval cannot bypass confirmation on refresh');
      await page.locator('.payment-accept').check();
    }
    await invalidate();
    await page.evaluate(() => { window.paymentFixture.fxRate = 93; });
    await pay();
    check(!(await snapshot()).accepted && await page.locator('.payment-pay').isDisabled(), 'Invalidated review refreshes and clears old acceptance');
    if (replacement) check(!(await page.locator('.payment-replace-accept').isChecked()), 'New quote resets replacement approval');
    await invalidate();
    await page.evaluate(() => { window.paymentFixture.mismatch = true; });
    await pay();
    const mismatch = await snapshot();
    check(!mismatch.accepted && mismatch.launches === 0, 'Backend Money mismatch fails closed');
    check(await page.locator('.payment-pay').isEnabled(), 'Unaccepted mismatch can be checked again through Pay');
    await page.evaluate(() => {
      window.paymentFixture.mismatch = false;
      window.paymentFixture.fxFailure = true;
    });
    await pay();
    const failed = await snapshot();
    check(failed.rate === undefined && failed.total === undefined, 'FX failure never reuses stale pricing');
    check(!failed.accepted && failed.launches === 0, 'FX failure never launches payment');
    check((await page.locator('.payment-status').textContent()).includes('Exchange rates are unavailable'), 'FX failure has an actionable retry message');
    check(await page.locator('.payment-pay').isEnabled(), 'Pay can retry unavailable FX');
    check(failed.calls.every((call) => ['/v1/session', '/v1/quotes'].includes(call.path)), 'All failed and unconfirmed checks create no order or replacement');
    await page.evaluate(() => { window.paymentFixture.fxFailure = false; });
    await pay();
    const recovered = await snapshot();
    check(recovered.rate === 93 && !recovered.accepted, 'Pay retry recovers fresh FX without accepting old prices');
    if (replacement) {
      await page.locator('.payment-replace-accept').check();
      await pay();
      check((await snapshot()).active === 'fictional-successor', 'Pay continues approved fictional replacement');
      check(await page.locator('.payment-pay').isDisabled(), 'Successor still requires exact total acceptance');
    }
    await page.locator('.payment-accept').check();
    await pay();
    await page.waitForFunction(() => window.paymentFixture.opened === 1);
    const complete = await snapshot();
    check(complete.accepted && !!complete.binding, 'Explicit fresh acceptance binds exact payment');
    check(complete.calls.filter((call) => call.path === '/v1/attempts').length === 1
      && complete.launches === 1, 'Duplicate confirmed Pay launches one fictional attempt');
    check(isDeepStrictEqual(complete.preserved, before.preserved), 'Completed fictional flow preserves customer state');
  });
}

if (process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase()) {
  const require = createRequire(import.meta.url);
  const playwright = require.resolve('playwright', {
    paths: [join(tmpdir(), 'eds-gate6-playwright')],
  });
  const { chromium } = (await import(pathToFileURL(playwright).href)).default;
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const replacement = process.argv.includes('--replacement');
    const fxReview = process.argv.includes('--fx-review');
    const history = process.argv.includes('--history');
    const upi = process.argv.includes('--upi');
    const card = process.argv.includes('--card');
    const cod = process.argv.includes('--cod');
    const billing = process.argv.includes('--billing');
    let runner = runPaymentJourney;
    let name = 'payment-pay-first-results';
    if (replacement) { runner = runReplacementJourney; name = 'replacement-browser-results'; }
    if (fxReview) { runner = runFxReviewJourney; name = 'payment-fx-review-results'; }
    if (history) { runner = runHistoryJourney; name = 'payment-history-results'; }
    if (upi) { runner = runUpiJourney; name = 'payment-upi-results'; }
    if (card) { runner = runCardJourney; name = 'payment-card-results'; }
    if (cod) { runner = runCodJourney; name = 'payment-cod-results'; }
    if (billing) { runner = runBillingJourney; name = 'payment-billing-results'; }
    const result = await runner(browser);
    await writeFile(join(tmpdir(), `${name}.json`), JSON.stringify(result, null, 2));
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally { await browser.close(); }
}
