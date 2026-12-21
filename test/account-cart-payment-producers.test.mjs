/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import test from 'node:test';
import { fixture, deferred } from '../../EDS-payment-backend/test/customer-payment-fixtures.mjs';
import { createHttpServer } from '../../EDS-payment-backend/src/http-server.mjs';
import { authHttpPolicy } from '../../EDS-payment-backend/src/auth-http-config.mjs';
import createPaymentService from '../scripts/services/payment-service.js';
import configuration from '../scripts/config/payment.js';
import createRecovery from '../scripts/services/payment-recovery-service.js';
import createWorkflow from '../scripts/checkout/payment-workflow.js';

async function producer(t, settings = {}) {
  const f = await fixture(t, settings);
  const server = createHttpServer(f.config, null, {
    customerHttp: f.app.customerHttp,
    customerPaymentHttp: f.app.customerPaymentHttp,
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.shutdown());
  const calls = [];
  function client(index = 0) {
    const jar = new Map([[authHttpPolicy.sessionCookie, f.sessions[index].identifier]]);
    const service = createPaymentService({
      configuration: {
        ...configuration,
        accountCartEnabled: true,
        backendOrigin: `http://127.0.0.1:${server.address().port}`,
      },
      origin: () => 'http://localhost:3000',
      fetchImpl(url, options) {
        calls.push({ url, method: options.method, index });
        return new Promise((resolve, reject) => {
          const outgoing = httpRequest(url, {
            method: options.method,
            headers: {
              ...options.headers,
              Origin: 'http://localhost:3000',
              Host: 'localhost:3003',
              Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
            },
          }, async (incoming) => {
            try {
              const chunks = [];
              for await (const chunk of incoming) chunks.push(chunk);
              (incoming.headers['set-cookie'] ?? []).forEach((cookie) => {
                const pair = cookie.split(';')[0];
                const separator = pair.indexOf('=');
                jar.set(pair.slice(0, separator), pair.slice(separator + 1));
              });
              const headers = new Headers();
              incoming.rawHeaders.forEach((value, indexOfHeader) => {
                if (indexOfHeader % 2 === 0) {
                  headers.append(value, incoming.rawHeaders[indexOfHeader + 1]);
                }
              });
              resolve(new Response(incoming.statusCode === 204 ? null : Buffer.concat(chunks), {
                status: incoming.statusCode, headers,
              }));
            } catch (error) { reject(error); }
          });
          outgoing.once('error', reject);
          const abort = () => outgoing.destroy(new Error('Synthetic cancelled request'));
          options.signal.addEventListener('abort', abort, { once: true });
          outgoing.once('close', () => options.signal.removeEventListener('abort', abort));
          outgoing.end(options.body);
        });
      },
    });
    t.after(() => service.dispose());
    return {
      service, options: { customerId: f.identities[index].customerId, canDispatch: () => true },
    };
  }
  const read = () => f.app.commerce.read(f.sessions[0].identifier, 'local');
  async function add(quantity = 2) {
    return f.app.commerce.mutate(
      f.sessions[0].identifier,
      'local',
      randomUUID(),
      read().revision,
      { kind: 'cart-add', input: { productId: 'synthetic', variantId: null, quantity } },
    );
  }
  async function input() {
    const cart = read();
    const { items, ...financial } = await f.request({
      items: cart.cart.map(({ productId, quantity }) => ({ productId, quantity })),
    });
    return {
      ...financial,
      version: 2,
      cart: {
        revision: cart.revision,
        entries: cart.cart.map(({
          entryId, productId, variantId, quantity,
        }) => ({
          entryId, productId, variantId, quantity,
        })),
      },
    };
  }
  return {
    f, calls, read, add, input, client, ...client(),
  };
}

test('environment enforcement rejects new legacy admission and accepts full-Cart payment', async (t) => {
  const p = await producer(t, {
    runtimeEnv: { CUSTOMER_REQUIRE_ACCOUNT_CART_PAYMENTS: '1' },
  });
  assert.equal(p.f.config.requireAccountCartPayments, true);
  await assert.rejects(
    p.service.submitOrder(await p.f.request(), randomUUID(), p.options),
    { code: 'ACCOUNT_CART_REQUIRED', uncertain: false },
  );
  await p.add();
  const result = await p.service.submitCartOrder(await p.input(), randomUUID(), p.options);
  assert.equal(result.status, 'successful');
  assert.equal(result.cart.status, 'reconciled');
});

test('producer-backed account payment admits authoritative full Cart and backend reconciles exactly once', async (t) => {
  const p = await producer(t);
  await p.add();
  const input = await p.input();
  const id = randomUUID();
  const result = await p.service.submitCartOrder(input, id, p.options);
  assert.equal(result.status, 'successful');
  assert.equal(result.cart.mode, 'account-cart');
  assert.equal(result.cart.admittedRevision, input.cart.revision);
  assert.equal(result.cart.status, 'reconciled');
  assert.equal(p.read().cart.length, 0);
  assert.deepEqual(await p.service.getCartSubmission(id, p.options), result);
  assert.deepEqual(await p.service.submitCartOrder(input, id, p.options), result);
  assert.equal(p.f.calls.length, 1);
  const other = p.client(1);
  await assert.rejects(other.service.getCartSubmission(id, other.options), { code: 'NOT_FOUND' });
  assert.equal(await other.service.getCartUnresolved('local', other.options), null);
  assert.equal(await p.service.getCartUnresolved('dummyjson', p.options), null);
});

test('producer-backed reservations reject competing admission and discovery is GET-only until settlement', async (t) => {
  const entered = deferred();
  const release = deferred();
  const p = await producer(t, {
    beforeClose: async () => release.resolve(),
    provider: {
      async submitWithEvidence(method, outcome) {
        entered.resolve();
        await release.promise;
        return { outcome, transactionId: randomUUID() };
      },
    },
  });
  await p.add();
  const input = await p.input();
  const id = randomUUID();
  const payment = p.service.submitCartOrder(input, id, p.options);
  await entered.promise;
  assert.equal(p.read().cart[0].reservedQuantity, 2);
  const discovered = await p.service.getCartUnresolved('local', p.options);
  assert.equal(discovered.submissionId, id);
  assert.equal(discovered.cart.status, 'reserved');
  const postsBefore = p.calls.filter((call) => call.method === 'POST').length;
  assert.equal((await p.service.getCartSubmission(id, p.options)).status, 'processing');
  assert.equal(p.calls.filter((call) => call.method === 'POST').length, postsBefore);
  await assert.rejects(
    p.service.submitCartOrder(input, randomUUID(), p.options),
    { code: 'COMMERCE_REVISION_CONFLICT', uncertain: false },
  );
  release.resolve();
  assert.equal((await payment).status, 'successful');
  assert.equal(p.read().cart.length, 0);
});

test('producer-backed lost response recovers original account submission and never invokes browser subtraction', async (t) => {
  const p = await producer(t);
  await p.add();
  const input = await p.input();
  const values = new Map();
  const id = randomUUID();
  const recovery = createRecovery({
    source: 'local',
    customerId: p.options.customerId,
    isCurrent: () => true,
    getStorage: () => ({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    }),
  });
  let refreshes = 0;
  const workflow = createWorkflow({
    source: 'local',
    mode: 'account-cart',
    recovery,
    createSubmissionId: () => id,
    discoverPaymentSubmission: () => p.service.getCartUnresolved('local', p.options),
    checkPaymentSubmission: (original) => p.service.getCartSubmission(original, p.options),
    submitPayment: async (payment, original, options) => {
      options.onPrepared(
        input.cart.entries.map(({ productId, quantity }) => ({ productId, quantity })),
        input.cart.revision,
      );
      await p.service.submitCartOrder(input, original, {
        ...p.options, onDispatch: options.onDispatch,
      });
      throw Object.assign(new Error('Synthetic dropped response'), { code: 'PAYMENT_UNAVAILABLE', uncertain: true });
    },
    refreshAccountCart: async () => { refreshes += 1; assert.equal(p.read().cart.length, 0); },
    clearPurchasedCartOnce: () => assert.fail('Account orders must not subtract browser quantities'),
  });
  const owner = { isCurrent: () => true, authorizeSubmission: () => true };
  assert.equal((await workflow.recoverOrSubmitPayment(input.payment, owner)).kind, 'unknown');
  const result = await workflow.recoverOrSubmitPayment(input.payment, owner);
  assert.equal(result.kind, 'successful');
  assert.equal(result.submission.submissionId, id);
  assert.equal(result.cart, 'reconciled');
  assert.equal(refreshes, 1);
  assert.equal(p.calls.filter((call) => new URL(call.url).pathname.endsWith('/cart-orders')).length, 1);
});
