/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import test from 'node:test';
import { fixture } from '../../EDS-payment-backend/test/customer-payment-fixtures.mjs';
import { createHttpServer } from '../../EDS-payment-backend/src/http-server.mjs';
import { authHttpPolicy } from '../../EDS-payment-backend/src/auth-http-config.mjs';
import { validateStoredCommerceResult } from '../../EDS-payment-backend/src/customer-commerce-validation.mjs';
import createCommerceService, { CommerceServiceError } from '../scripts/services/commerce-service.js';
import commerceConfig from '../scripts/config/commerce.js';
import { fixture as controllerFixture } from './commerce-controller-fixtures.mjs';

async function producer(t, settings = {}) {
  const f = await fixture(t, settings);
  const server = createHttpServer(f.config, null, {
    customerHttp: f.app.customerHttp,
    customerCommerceHttp: f.app.customerCommerceHttp,
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.shutdown());
  const calls = [];
  function client(index = 0) {
    const jar = new Map([[authHttpPolicy.sessionCookie, f.sessions[index].identifier]]);
    const api = createCommerceService({
      configuration: { ...commerceConfig, backendOrigin: `http://127.0.0.1:${server.address().port}` },
      origin: () => 'http://localhost:3000',
      fetchImpl(url, requestOptions) {
        calls.push({ url, options: requestOptions, index });
        return new Promise((resolve, reject) => {
          const outgoing = httpRequest(url, {
            method: requestOptions.method,
            headers: {
              ...requestOptions.headers,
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
              incoming.rawHeaders.forEach((value, headerIndex) => {
                if (headerIndex % 2 === 0) {
                  headers.append(value, incoming.rawHeaders[headerIndex + 1]);
                }
              });
              resolve(new Response(incoming.statusCode === 204 ? null : Buffer.concat(chunks), {
                status: incoming.statusCode, headers,
              }));
            } catch (error) { reject(error); }
          });
          outgoing.once('error', reject);
          const abort = () => outgoing.destroy(new Error('Synthetic request cancelled.'));
          requestOptions.signal.addEventListener('abort', abort, { once: true });
          outgoing.once('close', () => requestOptions.signal.removeEventListener('abort', abort));
          outgoing.end(requestOptions.body);
        });
      },
    });
    t.after(() => api.dispose());
    return { api, access: { customerId: f.identities[index].customerId, canDispatch: () => true } };
  }
  const first = client();
  async function options() {
    return {
      ...first.access,
      operationId: randomUUID(),
      revision: (await first.api.readSnapshot('local', first.access)).revision,
    };
  }
  return {
    ...first, f, calls, client, options,
  };
}
const input = { productId: 'synthetic', variantId: null, quantity: 2 };

test('unified account consumer intents preserve producer identities and authoritative snapshots', async (t) => {
  const p = await producer(t);
  const f = controllerFixture(t, {}, {}, {
    service: p.api, customerId: p.access.customerId, operationId: randomUUID,
  });
  await f.activate();
  const results = [
    await f.controller.addToCart('synthetic', 2),
    await f.controller.setCartQuantity('synthetic', 3),
    await f.controller.setWishlistSelected('synthetic', true),
    await f.controller.moveCartItemToSaved('synthetic'),
    await f.controller.restoreSavedItem('synthetic'),
    await f.controller.removeFromCart('synthetic'),
    await f.controller.setWishlistSelected('synthetic', false),
  ];
  results.forEach((result) => {
    assert.equal(result.outcome, 'committed');
    assert.equal(result.refresh, 'succeeded');
    assert.equal(result.mode, 'account');
    assert.equal(Object.hasOwn(result, 'receipt'), false);
    assert.equal(Object.hasOwn(result, 'snapshot'), false);
  });
  assert.equal(new Set(results.map((result) => result.operationId)).size, results.length);
  assert.deepEqual(f.state.getState().cart, []);
  assert.deepEqual(f.state.getState().wishlistIds, []);
  assert.deepEqual(f.state.getState().savedForLater, []);
  assert.equal(f.recovery.read(f.state.getState().commerce.owner), null);
});

test('controller producer merge is additive, durable and preserves unmigrated guest lists', async (t) => {
  const p = await producer(t);
  await p.api.addCartEntry('local', input, await p.options());
  const f = controllerFixture(t, {}, {
    cart: [{ productId: 'synthetic', quantity: 2, referenceUnitPriceMinor: null }],
    wishlistIds: ['other'],
  }, { service: p.api, customerId: p.access.customerId });
  await f.activate();
  const result = await f.controller.mergeGuestCart(randomUUID());
  assert.equal(result.outcome, 'committed');
  assert.equal(result.cleanup, 'succeeded');
  assert.equal(result.refresh, 'succeeded');
  assert.equal(f.state.getState().cart[0].quantity, 4);
  assert.equal(f.guestStorage.value.data.cart.length, 0);
  assert.deepEqual(f.guestStorage.value.data.wishlistIds, ['other']);
  assert.equal(f.recovery.fenced('local'), false);
});
['mergeGuestCart', 'addCartEntry'].forEach((method) => {
  test(`controller producer ${method} recovery survives reload with a single mutation`, async (t) => {
    const p = await producer(t);
    const service = {
      ...p.api,
      dispose() {},
      async [method](...args) {
        await p.api[method](...args);
        throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
      },
    };
    const guest = method === 'mergeGuestCart'
      ? { cart: [{ productId: 'synthetic', quantity: 2, referenceUnitPriceMinor: null }] } : {};
    const f = controllerFixture(t, {}, guest, { service, customerId: p.access.customerId });
    await f.activate();
    const operationId = randomUUID();
    const first = method === 'mergeGuestCart'
      ? await f.controller.mergeGuestCart(operationId)
      : await f.controller.addCartEntry(input, operationId);
    assert.equal(first.outcome, 'uncertain');
    f.controller.dispose();
    const loaded = controllerFixture(t, {}, {}, {
      service: { ...p.api, dispose() {} },
      customerId: p.access.customerId,
      registryStorage: f.registryStorage,
      guestStorage: f.guestStorage,
    });
    await loaded.activate();
    const result = await loaded.controller.recoverPendingOperation();
    assert.equal(result.operationId, operationId);
    assert.equal(result.outcome, 'committed');
    assert.equal(loaded.state.getState().cart[0].quantity, 2);
    const endpoint = method === 'mergeGuestCart' ? '/guest-cart-merges' : '/cart';
    assert.equal(p.calls.filter((call) => call.options.method === 'POST'
      && new URL(call.url).pathname.endsWith(endpoint)).length, 1);
    assert.equal(loaded.recovery.read(loaded.state.getState().commerce.owner), null);
  });
});
test('producer rejected merge survives reload without clearing intent or repeating the mutation', async (t) => {
  const p = await producer(t);
  const environment = { service: { ...p.api, dispose() {} }, customerId: p.access.customerId };
  const f = controllerFixture(t, {}, {
    cart: [{ productId: 'synthetic', quantity: 11, referenceUnitPriceMinor: null }],
  }, environment);
  await f.activate();
  const original = await f.controller.mergeGuestCart(randomUUID());
  assert.equal(original.outcome, 'rejected');
  f.controller.dispose();
  const loaded = controllerFixture(t, {}, {}, {
    ...environment, registryStorage: f.registryStorage, guestStorage: f.guestStorage,
  });
  await loaded.activate();
  assert.equal((await loaded.controller.recoverPendingOperation()).outcome, 'rejected');
  assert.equal(loaded.guestStorage.value.data.cart[0].quantity, 11);
  assert.equal(loaded.state.getState().cart.length, 0);
  assert.equal(loaded.recovery.fenced('local'), true);
  assert.equal(p.calls.filter((call) => call.options.method === 'POST'
    && new URL(call.url).pathname.endsWith('/guest-cart-merges')).length, 1);
});

test('real producers support every commerce endpoint and original lookup envelopes', async (t) => {
  const p = await producer(t);
  const initial = await p.api.readSnapshot('local', p.access);
  assert.equal(initial.revision, 0);
  const addedOptions = await p.options();
  const added = await p.api.addCartEntry('local', input, addedOptions);
  assert.equal(added.status, 201);
  assert.equal(added.body.entry.reservedQuantity, 0);
  const recovered = await p.api.getOperation('local', addedOptions.operationId, { ...p.access, kind: 'cart-add' });
  assert.deepEqual(recovered, added);
  assert.deepEqual(validateStoredCommerceResult({
    status: recovered.status, revision: recovered.revision, body: recovered.body,
  }).body, added.body);
  const updated = await p.api.updateCartEntry('local', added.body.entry.entryId, { quantity: 3 }, await p.options());
  assert.equal(updated.body.entry.quantity, 3);
  const saved = await p.api.saveCartEntry('local', added.body.entry.entryId, await p.options());
  assert.equal(Object.hasOwn(saved.body.entry, 'quantity'), false);
  const restored = await p.api.restoreSavedEntry('local', saved.body.entry.entryId, await p.options());
  assert.equal(restored.body.entry.quantity, 1);
  const removalOptions = await p.options();
  const removed = await p.api.removeCartEntry('local', restored.body.entry.entryId, removalOptions);
  assert.equal(removed.status, 204);
  assert.deepEqual(await p.api.getOperation('local', removalOptions.operationId, { ...p.access, kind: 'cart-remove' }), removed);
  const wish = await p.api.addWishlistEntry('local', { productId: 'other' }, await p.options());
  assert.equal(typeof wish.body.entry.addedAt, 'number');
  assert.equal((await p.api.removeWishlistEntry('local', wish.body.entry.entryId, await p.options())).status, 204);
  const again = await p.api.addCartEntry('local', input, await p.options());
  const savedAgain = await p.api.saveCartEntry('local', again.body.entry.entryId, await p.options());
  assert.equal((await p.api.removeSavedEntry('local', savedAgain.body.entry.entryId, await p.options())).status, 204);
  const merged = await p.api.mergeGuestCart('local', { items: [input, input] }, { ...p.access, operationId: randomUUID() });
  assert.equal(merged.body.items[0].addedQuantity, 4);
  assert.equal(p.f.calls.length, 0);
});

test('real revision conflicts, idempotency and operation recovery preserve original outcomes', async (t) => {
  const p = await producer(t);
  const options = await p.options();
  const added = await p.api.addCartEntry('local', input, options);
  assert.deepEqual(await p.api.addCartEntry('local', input, options), added);
  assert.equal((await p.api.readSnapshot('local', p.access)).cart[0].quantity, 2);
  await assert.rejects(p.api.addCartEntry('local', { ...input, quantity: 1 }, options), { code: 'IDEMPOTENCY_CONFLICT' });
  const conflictOptions = { ...options, operationId: randomUUID() };
  const conflict = await p.api.addCartEntry('local', input, conflictOptions);
  assert.equal(conflict.outcome, 'rejected');
  assert.equal(conflict.body.code, 'COMMERCE_REVISION_CONFLICT');
  assert.deepEqual(await p.api.getOperation('local', conflictOptions.operationId, p.access), conflict);
  await p.api.updateCartEntry('local', added.body.entry.entryId, { quantity: 3 }, await p.options());
  assert.equal((await p.api.getOperation('local', options.operationId, p.access)).revision, 1);
});

test('real atomic guest merge preserves unknown-stock warnings without dropping raw duplicates', async (t) => {
  const p = await producer(t, { rows: [{ id: 'synthetic', name: 'Synthetic product', price: 10 }] });
  const options = { ...p.access, operationId: randomUUID() };
  const body = { items: [input, input] };
  const committed = await p.api.mergeGuestCart('local', body, options);
  assert.equal(committed.body.warnings[0].code, 'STOCK_UNVERIFIED');
  assert.equal(committed.body.items[0].addedQuantity, 4);
  assert.deepEqual(await p.api.mergeGuestCart('local', body, options), committed);
  assert.deepEqual(await p.api.getOperation('local', options.operationId, { ...p.access, kind: 'merge' }), committed);
  const failed = await p.api.mergeGuestCart('local', { items: [input, { ...input, productId: 'missing' }] }, {
    ...p.access, operationId: randomUUID(),
  });
  assert.equal(failed.outcome, 'rejected');
  assert.equal((await p.api.readSnapshot('local', p.access)).cart[0].quantity, 4);
});

test('real producers reject insufficient stock and preserve customer/source isolation', async (t) => {
  const p = await producer(t);
  const quantityLimit = await p.api.addCartEntry(
    'local',
    { ...input, quantity: 1001 },
    await p.options(),
  );
  assert.equal(quantityLimit.outcome, 'rejected');
  assert.equal(quantityLimit.body.conflicts[0].code, 'QUANTITY_LIMIT');
  const tooMany = await p.api.addCartEntry('local', { ...input, quantity: 11 }, await p.options());
  assert.equal(tooMany.outcome, 'rejected');
  assert.equal(tooMany.body.conflicts[0].code, 'STOCK_INSUFFICIENT');
  const options = await p.options();
  const added = await p.api.addCartEntry('local', input, options);
  const second = p.client(1);
  for (const id of [added.body.entry.entryId, randomUUID()]) {
    await assert.rejects(second.api.removeCartEntry('local', id, {
      ...second.access, revision: 0, operationId: randomUUID(),
    }), { code: 'NOT_FOUND' });
  }
  await assert.rejects(second.api.getOperation('local', options.operationId, second.access), { code: 'NOT_FOUND' });
  await assert.rejects(p.api.getOperation('dummyjson', options.operationId, p.access), { code: 'NOT_FOUND' });
  assert.equal((await p.api.readSnapshot('dummyjson', p.access)).cart.length, 0);
});

test('real legacy default normalization preserves nondefault composite merchandise identities', async (t) => {
  const group = {
    id: 'color',
    label: 'Color',
    defaultVariantId: 'red',
    provenance: 'demonstration',
    options: ['red', 'blue'].map((id) => ({
      id, label: id, sku: `SHIRT-${id}`, attributes: { color: id }, overrides: {},
    })),
  };
  const p = await producer(t, {
    rows: [{
      id: 'synthetic', name: 'Synthetic product', price: 10, stock: 20, variantGroups: [group],
    }],
  });
  const merged = await p.api.mergeGuestCart('local', {
    items: [
      { ...input, variantId: 'red', quantity: 1 },
      { ...input, variantId: null, quantity: 1 },
      { ...input, variantId: 'blue', quantity: 1 },
    ],
  }, { ...p.access, operationId: randomUUID() });
  assert.deepEqual(merged.body.items.map(({ variantId, addedQuantity }) => ({
    variantId, addedQuantity,
  })), [{ variantId: null, addedQuantity: 2 }, { variantId: 'blue', addedQuantity: 1 }]);
  const snapshot = await p.api.readSnapshot('local', p.access);
  assert.equal(snapshot.cart.length, 2);
  assert.equal(new Set(snapshot.cart.map((entry) => entry.entryId)).size, 2);
});

test('real reserved snapshots and commerce mutations preserve outstanding payment reservations', async (t) => {
  let providerCalls = 0;
  const p = await producer(t, {
    provider: {
      async submitWithEvidence() {
        providerCalls += 1;
        throw new Error('Synthetic uncertain provider outcome');
      },
    },
  });
  const added = await p.api.addCartEntry('local', input, await p.options());
  const snapshot = await p.api.readSnapshot('local', p.access);
  const { items, ...request } = await p.f.request({
    items: [{ productId: input.productId, quantity: input.quantity }],
  });
  assert.equal(items[0].quantity, 2);
  const payment = await p.f.app.orders.submitCart(p.f.sessions[0].identifier, {
    ...request,
    version: 2,
    cart: {
      revision: snapshot.revision,
      entries: snapshot.cart.map(({
        entryId, productId, variantId, quantity,
      }) => ({
        entryId, productId, variantId, quantity,
      })),
    },
  }, randomUUID());
  assert.equal(payment.payment.status, 'unknown');
  assert.equal(payment.cart.status, 'reserved');
  const held = await p.api.readSnapshot('local', p.access);
  assert.equal(held.cart[0].reservedQuantity, 2);
  assert.equal(held.revision, snapshot.revision + 1);
  const reduced = await p.api.updateCartEntry(
    'local',
    added.body.entry.entryId,
    { quantity: 1 },
    await p.options(),
  );
  const removed = await p.api.removeCartEntry('local', added.body.entry.entryId, await p.options());
  const saved = await p.api.saveCartEntry('local', added.body.entry.entryId, await p.options());
  for (const receipt of [reduced, removed, saved]) {
    assert.equal(receipt.outcome, 'rejected');
    assert.equal(receipt.body.conflicts[0].code, 'CART_QUANTITY_RESERVED');
    assert.equal(receipt.body.conflicts[0].reservedQuantity, 2);
  }
  await p.api.mergeGuestCart('local', { items: [{ ...input, quantity: 1 }] }, {
    ...p.access, operationId: randomUUID(),
  });
  const after = await p.api.readSnapshot('local', p.access);
  assert.equal(after.cart[0].quantity, 3);
  assert.equal(after.cart[0].reservedQuantity, 2);
  assert.equal(providerCalls, 1);
});
