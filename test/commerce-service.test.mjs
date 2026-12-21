/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createCommerceService, { CommerceServiceError } from '../scripts/services/commerce-service.js';
import createCustomerHttpService from '../scripts/services/customer-http-service.js';
import commerceConfig, { commercePolicy } from '../scripts/config/commerce.js';
import authConfig from '../scripts/config/auth.js';
import accountConfig from '../scripts/config/account.js';
import paymentConfig from '../scripts/config/payment.js';

const owner = '11111111-1111-4111-8111-111111111111';
const operationId = '22222222-2222-4222-8222-222222222222';
const entryId = '33333333-3333-4333-8333-333333333333';
const foreign = '44444444-4444-4444-8444-444444444444';
const input = { productId: 'synthetic', variantId: null, quantity: 1 };
const access = () => ({ customerId: owner, canDispatch: () => true });
const mutation = () => ({ ...access(), operationId, revision: 0 });
const tag = (revision = 1, source = 'local') => `"commerce-${source}-${revision}"`;
const snapshot = (revision = 1) => ({
  source: 'local',
  revision,
  cart: [{ entryId, ...input, reservedQuantity: 0 }],
  wishlist: [],
  savedForLater: [],
});
function committed(kind = 'cart-add', revision = 1) {
  const cart = { entryId, ...input, reservedQuantity: 0 };
  let entry = cart;
  if (kind === 'merge') entry = null;
  else if (kind === 'save') entry = { entryId, productId: input.productId, variantId: null };
  else if (kind === 'wishlist-add') entry = { entryId, productId: input.productId, addedAt: 123 };
  return {
    operation: {
      operationId, kind, outcome: 'committed', revision,
    },
    entry,
    items: ['cart-add', 'cart-update', 'restore', 'merge'].includes(kind) ? [
      {
        productId: input.productId,
        variantId: null,
        addedQuantity: 1,
        previousQuantity: 0,
        resultingQuantity: 1,
      },
    ] : [],
    warnings: [],
  };
}
function rejected(revision = 1) {
  return {
    code: 'COMMERCE_REVISION_CONFLICT', operationId, revision, conflicts: [], warnings: [],
  };
}
function response(body, status = 200, headers = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner, ETag: tag(), ...headers,
    },
  });
}
function fixture(t, handle, { csrf, ...configuration } = {}) {
  const calls = [];
  const api = createCommerceService({
    configuration: { ...commerceConfig, ...configuration },
    origin: () => 'http://localhost:3000',
    async fetchImpl(url, request) {
      calls.push({ url, request });
      if (url.endsWith('/auth/csrf')) {
        return csrf ? csrf(url, request) : response({ csrfToken: 'c'.repeat(43), expiresAt: 1000 });
      }
      return handle(url, request);
    },
  });
  t.after(() => api.dispose());
  return { api, calls };
}

test('all commerce endpoints construct exact requests through credentialed transport', async (t) => {
  const f = fixture(t, (url, request) => {
    if (url.endsWith('/commerce/local')) return response(snapshot());
    if (url.includes('/operations/')) return response({ status: 201, revision: 1, body: committed() });
    if (request.method === 'DELETE') return response(undefined, 204);
    let kind = 'cart-add';
    if (url.endsWith('/guest-cart-merges')) kind = 'merge';
    else if (url.endsWith('/save-for-later')) kind = 'save';
    else if (url.endsWith('/restore')) kind = 'restore';
    else if (url.endsWith('/wishlist')) kind = 'wishlist-add';
    else if (request.method === 'PATCH') kind = 'cart-update';
    return response(committed(kind), kind === 'cart-add' || kind === 'wishlist-add' ? 201 : 200);
  });
  await f.api.readSnapshot('local', access());
  await f.api.addCartEntry('local', input, mutation());
  await f.api.updateCartEntry('local', entryId, { quantity: 1 }, mutation());
  await f.api.removeCartEntry('local', entryId, mutation());
  await f.api.addWishlistEntry('local', { productId: input.productId }, mutation());
  await f.api.removeWishlistEntry('local', entryId, mutation());
  await f.api.saveCartEntry('local', entryId, mutation());
  await f.api.restoreSavedEntry('local', entryId, mutation());
  await f.api.removeSavedEntry('local', entryId, mutation());
  await f.api.mergeGuestCart('local', { items: [input] }, { ...access(), operationId });
  await f.api.getOperation('local', operationId, access());
  assert.equal(f.calls.length, 20);
  assert.equal(f.calls.filter(({ url }) => url.endsWith('/auth/csrf')).length, 9);
  for (const { url, request } of f.calls) {
    assert.equal(request.credentials, 'include');
    assert.equal(request.redirect, 'error');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.referrerPolicy, 'no-referrer');
    assert.equal(request.headers['X-EDS-Customer'], '1');
    assert.equal(Object.hasOwn(request.headers, 'X-EDS-Customer-Id'), false);
    if (request.method === 'GET') {
      assert.equal(request.headers['If-Match'], undefined);
      assert.equal(request.headers['Idempotency-Key'], undefined);
      assert.equal(request.headers['X-EDS-CSRF'], undefined);
    } else {
      assert.equal(request.headers['Idempotency-Key'], operationId);
      assert.equal(request.headers['X-EDS-CSRF'], 'c'.repeat(43));
      assert.equal(request.headers['If-Match'], url.endsWith('/guest-cart-merges') ? undefined : tag(0));
    }
    if (request.method === 'DELETE' || url.endsWith('/restore') || url.endsWith('/save-for-later')) {
      assert.equal(request.body, undefined);
      assert.equal(request.headers['Content-Type'], undefined);
    }
  }
  const additions = f.calls.filter(({ request }) => request.body !== undefined);
  assert.deepEqual(additions.map(({ request }) => JSON.parse(request.body)), [
    input, { quantity: 1 }, { productId: input.productId }, { items: [input] },
  ]);
});

test('inputs are detached before CSRF and operation IDs normalize without replacement', async (t) => {
  const mutable = { ...input };
  const f = fixture(t, (url, request) => {
    assert.deepEqual(JSON.parse(request.body), input);
    assert.equal(request.headers['Idempotency-Key'], operationId);
    return response(committed(), 201);
  }, {
    csrf() {
      mutable.quantity = 7;
      return response({ csrfToken: 'c'.repeat(43), expiresAt: 1000 });
    },
  });
  const value = await f.api.addCartEntry('local', mutable, mutation());
  assert.equal(value.outcome, 'committed');
  assert.equal(Object.isFrozen(value.body.entry), true);
  assert.equal(Object.isFrozen(value.body.items), true);
  assert.equal(Object.isFrozen(value), true);
});

test('strict invalid inputs reject before any CSRF or mutation dispatch', async (t) => {
  const f = fixture(t, () => response(snapshot()));
  for (const value of [{ ...input, quantity: 0 }, { ...input, quantity: 1.5 },
    { ...input, password: 'not-allowed' }, { ...input, variantId: undefined }, { ...input, productId: ' x ' }]) {
    await assert.rejects(f.api.addCartEntry('local', value, mutation()), { code: 'INVALID_REQUEST' });
  }
  await assert.rejects(f.api.removeCartEntry('local', 'invalid', mutation()), { code: 'INVALID_REQUEST' });
  await assert.rejects(f.api.addCartEntry('local', input, { ...mutation(), revision: -1 }), { code: 'INVALID_REQUEST' });
  await assert.rejects(f.api.readSnapshot('foreign', access()), { code: 'INVALID_REQUEST' });
  await assert.rejects(f.api.mergeGuestCart('local', { items: [] }, { ...access(), operationId }), { code: 'INVALID_REQUEST' });
  await assert.rejects(f.api.mergeGuestCart('local', { items: [input] }, mutation()), { code: 'INVALID_REQUEST' });
  const sparse = new Array(1);
  await assert.rejects(f.api.mergeGuestCart('local', { items: sparse }, { ...access(), operationId }), { code: 'INVALID_REQUEST' });
  assert.equal(f.calls.length, 0);
});

test('oversized valid merge input rejects before CSRF acquisition', async (t) => {
  const f = fixture(t, () => response(committed('merge')));
  const items = Array.from({ length: 100 }, () => ({
    productId: '\u6f22'.repeat(100), variantId: 'a'.repeat(80), quantity: Number.MAX_SAFE_INTEGER,
  }));
  assert.ok(new TextEncoder().encode(JSON.stringify({ items })).length
    > commercePolicy.maximumMergeBytes);
  await assert.rejects(f.api.mergeGuestCart('local', { items }, { ...access(), operationId }), {
    code: 'REQUEST_TOO_LARGE', uncertain: false,
  });
  assert.equal(f.calls.length, 0);
});

const malformedSnapshots = {
  'missing reservations': () => { const value = snapshot(); delete value.cart[0].reservedQuantity; return value; },
  'excess reservations': () => { const value = snapshot(); value.cart[0].reservedQuantity = 2; return value; },
  'duplicate Cart identity': () => { const value = snapshot(); value.cart.push({ ...value.cart[0], entryId: foreign }); return value; },
  'overlapping saved identity': () => ({ ...snapshot(), savedForLater: [{ entryId: foreign, productId: input.productId, variantId: null }] }),
  'extra private fields': () => ({ ...snapshot(), customer: 'private' }),
  'foreign source': () => ({ ...snapshot(), source: 'dummyjson' }),
  'unsafe revision': () => ({ ...snapshot(), revision: Number.MAX_SAFE_INTEGER + 1 }),
  'over-limit quantity': () => ({ ...snapshot(), cart: [{ ...snapshot().cart[0], quantity: 1001 }] }),
  'invalid Wishlist timestamp': () => ({ ...snapshot(), wishlist: [{ entryId, productId: 'other', addedAt: -1 }] }),
};
for (const [name, build] of Object.entries(malformedSnapshots)) {
  test(`snapshot rejects ${name} instead of fabricating empty commerce`, async (t) => {
    const f = fixture(t, () => response(build()));
    await assert.rejects(f.api.readSnapshot('local', access()), { code: 'COMMERCE_RESPONSE_INVALID', uncertain: false });
  });
}

for (const etag of ['', 'W/"commerce-local-1"', '"commerce-dummyjson-1"', '"commerce-local-01"',
  '"commerce-local-9007199254740992"', '"commerce-local-2"']) {
  test(`source revision metadata fails closed: ${etag}`, async (t) => {
    const f = fixture(t, () => response(snapshot(), 200, { ETag: etag }));
    await assert.rejects(f.api.readSnapshot('local', access()), { code: 'COMMERCE_RESPONSE_INVALID' });
  });
}

test('private success and rejection metadata require the expected owner', async (t) => {
  for (const status of [201, 409, 204]) {
    for (const badOwner of ['', foreign]) {
      const f = fixture(t, () => response(status === 409 ? rejected() : committed(), status, {
        'X-EDS-Customer-Id': badOwner,
      }));
      const promise = status === 204 ? f.api.removeCartEntry('local', entryId, mutation())
        : f.api.addCartEntry('local', input, mutation());
      await assert.rejects(promise, { code: 'COMMERCE_IDENTITY_CHANGED', uncertain: true });
    }
  }
});

test('204 deletion requires valid ETag metadata and preserves a null receipt body', async (t) => {
  const f = fixture(t, () => response(undefined, 204, { ETag: '' }));
  await assert.rejects(f.api.removeCartEntry('local', entryId, mutation()), {
    code: 'COMMERCE_RESPONSE_INVALID', uncertain: true,
  });
  const valid = fixture(t, () => response(undefined, 204));
  const result = await valid.api.removeCartEntry('local', entryId, mutation());
  assert.equal(result.body, null);
  assert.equal(result.operationId, operationId);
  assert.equal(result.status, 204);
});

for (const [name, alter] of [
  ['incorrect operation ID', (body) => { body.operation.operationId = foreign; }],
  ['incorrect operation kind', (body) => { body.operation.kind = 'restore'; }],
  ['wrong endpoint entry shape', (body) => { delete body.entry.quantity; }],
  ['wrong product', (body) => { body.entry.productId = 'other'; body.items[0].productId = 'other'; }],
  ['inconsistent arithmetic', (body) => { body.items[0].resultingQuantity = 2; }],
  ['extra server data', (body) => { body.private = 'not-for-errors'; }],
]) {
  test(`committed mutation rejects ${name}`, async (t) => {
    const body = committed();
    alter(body);
    const f = fixture(t, () => response(body, 201));
    await assert.rejects(f.api.addCartEntry('local', input, mutation()), { code: 'COMMERCE_RESPONSE_INVALID', uncertain: true });
  });
}

test('quantity updates reject unrelated entry IDs and unexpected absolute quantities', async (t) => {
  const changes = [(entry) => { entry.entryId = foreign; }, (entry) => { entry.quantity = 2; }];
  for (const change of changes) {
    const body = committed('cart-update');
    change(body.entry);
    const f = fixture(t, () => response(body));
    await assert.rejects(f.api.updateCartEntry('local', entryId, { quantity: 1 }, mutation()), { code: 'COMMERCE_RESPONSE_INVALID' });
  }
});

test('durable conflicts retain stock evidence, reservations and large decimal quantities', async (t) => {
  const body = {
    code: 'COMMERCE_CONFLICT',
    operationId,
    revision: 1,
    warnings: [
      { productId: 'other', variantId: null, code: 'STOCK_UNVERIFIED' },
    ],
    conflicts: [
      {
        productId: input.productId,
        variantId: null,
        code: 'QUANTITY_LIMIT',
        requestedQuantity: Number.MAX_SAFE_INTEGER,
        existingQuantity: 1,
        proposedQuantity: '9007199254740992',
        availableQuantity: null,
      },
      {
        productId: input.productId,
        variantId: null,
        code: 'CART_QUANTITY_RESERVED',
        requestedQuantity: 0,
        existingQuantity: 1,
        proposedQuantity: '0',
        availableQuantity: null,
        reservedQuantity: 1,
      },
    ],
  };
  const f = fixture(t, () => response(body, 409));
  const value = await f.api.addCartEntry('local', { ...input, quantity: Number.MAX_SAFE_INTEGER }, {
    ...mutation(), revision: 1,
  });
  assert.equal(value.outcome, 'rejected');
  assert.equal(value.body.conflicts[0].proposedQuantity, '9007199254740992');
  assert.equal(value.body.conflicts[1].reservedQuantity, 1);
  assert.equal(value.body.warnings[0].code, 'STOCK_UNVERIFIED');
  assert.equal(Object.isFrozen(value.body.conflicts[0]), true);
});

test('generic 409 cannot masquerade as a durable receipt or bypass private attestation', async (t) => {
  const generic = fixture(t, () => response({ code: 'IDEMPOTENCY_CONFLICT' }, 409, { 'X-EDS-Customer-Id': '' }));
  await assert.rejects(generic.api.addCartEntry('local', input, mutation()), { code: 'IDEMPOTENCY_CONFLICT', uncertain: false });
  for (const body of [{ code: 'COMMERCE_CONFLICT' }, { code: 'IDEMPOTENCY_CONFLICT', operationId },
    { ...rejected(), operationId: foreign }]) {
    const f = fixture(t, () => response(body, 409));
    await assert.rejects(f.api.addCartEntry('local', input, mutation()), { code: 'COMMERCE_RESPONSE_INVALID', uncertain: true });
  }
  const privateWithoutOwner = fixture(t, () => response({ code: 'IDEMPOTENCY_CONFLICT', operationId }, 409, {
    'X-EDS-Customer-Id': '',
  }));
  await assert.rejects(privateWithoutOwner.api.addCartEntry('local', input, mutation()), { code: 'COMMERCE_IDENTITY_CHANGED' });
});

test('lookup envelopes retain original statuses, revisions, warnings and absent historical reservations', async (t) => {
  const historical = committed('cart-add', 3);
  delete historical.entry.reservedQuantity;
  historical.warnings = [{ productId: input.productId, variantId: null, code: 'STOCK_UNVERIFIED' }];
  for (const original of [
    { status: 201, revision: 3, body: historical },
    { status: 409, revision: 3, body: rejected(3) },
    { status: 204, revision: 3, body: null },
  ]) {
    const f = fixture(t, (url) => (url.includes('/operations/')
      ? response(original, 200, { ETag: tag(3) })
      : response(snapshot(20), 200, { ETag: tag(20) })));
    assert.equal((await f.api.readSnapshot('local', access())).revision, 20);
    const recovered = await f.api.getOperation('local', operationId, access());
    assert.equal(recovered.status, original.status);
    assert.equal(recovered.revision, 3);
    assert.deepEqual(recovered.body, original.body);
    if (original.status === 201) assert.equal(Object.hasOwn(recovered.body.entry, 'reservedQuantity'), false);
  }
});

test('lookup rejects direct-response envelopes, incorrect IDs and known incompatible kinds', async (t) => {
  for (const body of [committed(), {
    status: 201,
    revision: 1,
    body: {
      ...committed(),
      operation: {
        ...committed().operation, operationId: foreign,
      },
    },
  }, { status: 204, revision: 1, body: null }]) {
    const f = fixture(t, () => response(body));
    await assert.rejects(f.api.getOperation('local', operationId, { ...access(), kind: 'cart-add' }), { code: 'COMMERCE_RESPONSE_INVALID' });
  }
  const old = fixture(t, () => response({ status: 200, revision: 1, body: committed('restore') }));
  await assert.rejects(old.api.getOperation('local', operationId, { ...access(), kind: 'cart-add' }), { code: 'COMMERCE_RESPONSE_INVALID' });
});

test('uncertain mutation and lookup 404 never cause automatic replay or replacement IDs', async (t) => {
  const f = fixture(t, (url) => {
    if (url.includes('/operations/')) return response({ code: 'NOT_FOUND' }, 404);
    throw new Error('private transport detail');
  });
  await assert.rejects(f.api.addCartEntry('local', input, mutation()), { code: 'COMMERCE_UNAVAILABLE', uncertain: true });
  assert.equal(f.calls.length, 2);
  await assert.rejects(f.api.getOperation('local', operationId, access()), { code: 'NOT_FOUND' });
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[1].request.headers['Idempotency-Key'], operationId);
});

for (const [status, code, uncertain] of [
  [401, 'INVALID_SESSION', true], [403, 'FORBIDDEN', false], [404, 'NOT_FOUND', false],
  [428, 'COMMERCE_PRECONDITION_REQUIRED', false], [429, 'RATE_LIMITED', false],
  [503, 'COMMERCE_CAPACITY_UNAVAILABLE', true], [503, 'STORAGE_UNAVAILABLE', true],
]) {
  test(`sanitized ${code} preserves status, retry information and uncertainty`, async (t) => {
    const f = fixture(t, () => response({ code }, status, { 'Retry-After': '5' }));
    await assert.rejects(f.api.addCartEntry('local', input, mutation()), (error) => {
      assert.ok(error instanceof CommerceServiceError);
      assert.equal(error.httpStatus, status);
      assert.equal(error.code, code);
      assert.equal(error.uncertain, uncertain);
      assert.equal(error.retryAfter, 5);
      assert.equal(error.retryable, status === 429 || status === 503);
      assert.equal(error.message, 'Commerce request could not be completed.');
      return true;
    });
    assert.equal(f.calls.length, 2);
  });
}

test('unknown or private generic failures expose no raw body', async (t) => {
  const f = fixture(t, () => response({ code: 'PRIVATE_CUSTOMER_DETAIL', message: 'private' }, 500));
  await assert.rejects(f.api.addCartEntry('local', input, mutation()), (error) => {
    assert.equal(error.code, 'COMMERCE_RESPONSE_INVALID');
    assert.equal(JSON.stringify(error).includes('private'), false);
    return true;
  });
});

test('source-specific snapshots preserve reservations without granting stock eligibility', async (t) => {
  const value = { ...snapshot(), source: 'dummyjson', cart: [{ ...snapshot().cart[0], quantity: 3, reservedQuantity: 2 }] };
  const f = fixture(t, (url) => {
    assert.ok(url.endsWith('/commerce/dummyjson'));
    return response(value, 200, { ETag: tag(1, 'dummyjson') });
  });
  const result = await f.api.readSnapshot('dummyjson', access());
  assert.equal(result.cart[0].quantity - result.cart[0].reservedQuantity, 1);
  assert.equal(Object.hasOwn(result.cart[0], 'availableQuantity'), false);
});

test('response body limits enforce the exact 128 KiB UTF-8 boundary', async (t) => {
  const json = JSON.stringify(snapshot());
  for (const extra of [0, 1]) {
    const f = fixture(t, () => new Response(json + ' '.repeat(131072 - Buffer.byteLength(json) + extra), {
      headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner, ETag: tag() },
    }));
    if (extra) await assert.rejects(f.api.readSnapshot('local', access()), { code: 'COMMERCE_RESPONSE_INVALID' });
    else assert.equal((await f.api.readSnapshot('local', access())).cart.length, 1);
  }
});

test('CSRF responses retain original limits and never inherit commerce headers', async (t) => {
  const f = fixture(t, () => response(committed(), 201), {
    csrf(url, request) {
      assert.equal(request.headers['If-Match'], undefined);
      assert.equal(request.headers['Idempotency-Key'], undefined);
      assert.equal(request.body, undefined);
      const json = JSON.stringify({ csrfToken: 'c'.repeat(43), expiresAt: 1000 });
      return new Response(json + ' '.repeat(16385 - Buffer.byteLength(json)), {
        headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner },
      });
    },
  });
  await assert.rejects(f.api.addCartEntry('local', input, mutation()), { code: 'COMMERCE_RESPONSE_INVALID', uncertain: false });
  assert.equal(f.calls.length, 1);
});

test('original Auth, Account and Payment transport limits remain unchanged', async (t) => {
  for (const configuration of [authConfig, accountConfig, paymentConfig]) {
    for (const extra of [0, 1]) {
      const transport = createCustomerHttpService({
        configuration: () => configuration,
        origin: () => 'http://localhost:3000',
        fetchImpl: async () => new Response(`{}${' '.repeat(configuration.maximumBytes - 2 + extra)}`, {
          headers: { 'Content-Type': 'application/json' },
        }),
      });
      t.after(() => transport.dispose());
      const request = transport.request('/v1/customer/profile', 'GET', undefined);
      if (extra) await assert.rejects(request, { code: 'CUSTOMER_RESPONSE_INVALID' });
      else assert.deepEqual((await request).data, {});
    }
  }
  assert.deepEqual([
    authConfig.maximumBytes, accountConfig.maximumBytes, paymentConfig.maximumBytes,
  ], [16384, 65536, 1048576]);
});

test('transport request byte boundary is enforced before CSRF, including UTF-8', async (t) => {
  for (const maximum of [16384, 32768]) {
    const body = { text: `\u6f22${'x'.repeat(maximum - Buffer.byteLength(JSON.stringify({ text: '\u6f22' })))}` };
    for (const extra of [0, 1]) {
      let calls = 0;
      const transport = createCustomerHttpService({
        configuration: () => commerceConfig,
        origin: () => 'http://localhost:3000',
        fetchImpl: async (url) => {
          calls += 1;
          return url.endsWith('/csrf') ? response({ csrfToken: 'c'.repeat(43), expiresAt: 1000 }) : response({});
        },
      });
      t.after(() => transport.dispose());
      const request = transport.request(
        '/v1/customer/commerce/local/cart',
        'POST',
        { text: body.text + 'x'.repeat(extra) },
        { maximumRequestBytes: maximum },
      );
      if (extra) {
        await assert.rejects(request, { code: 'CUSTOMER_REQUEST_TOO_LARGE', uncertain: false });
        assert.equal(calls, 0);
      } else {
        await request;
        assert.equal(calls, 2);
      }
    }
  }
});

test('owner retirement during streaming cannot disclose stale private results', async (t) => {
  let current = true;
  const data = new TextEncoder().encode(JSON.stringify(snapshot()));
  const f = fixture(t, () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(data.slice(0, 10));
      setTimeout(() => {
        current = false;
        controller.enqueue(data.slice(10));
        controller.close();
      }, 0);
    },
  }), { headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner, ETag: tag() } }));
  await assert.rejects(f.api.readSnapshot('local', { customerId: owner, canDispatch: () => current }), {
    code: 'COMMERCE_SUPERSEDED', uncertain: false,
  });
});

test('retirement during CSRF prevents mutation dispatch', async (t) => {
  let current = true;
  const f = fixture(t, () => response(committed(), 201), {
    csrf() {
      current = false;
      return response({ csrfToken: 'c'.repeat(43), expiresAt: 1000 });
    },
  });
  await assert.rejects(f.api.addCartEntry('local', input, { ...mutation(), canDispatch: () => current }), {
    code: 'COMMERCE_SUPERSEDED', uncertain: false,
  });
  assert.equal(f.calls.length, 1);
});

test('cancellation before dispatch and timeout after dispatch preserve outcome uncertainty', async (t) => {
  const controller = new AbortController();
  controller.abort();
  const f = fixture(t, () => new Promise(() => {}), { timeoutMs: 5 });
  await assert.rejects(f.api.addCartEntry('local', input, { ...mutation(), signal: controller.signal }), {
    code: 'COMMERCE_CANCELLED', uncertain: false,
  });
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.api.addCartEntry('local', input, mutation()), { code: 'COMMERCE_TIMEOUT', uncertain: true });
  assert.equal(f.calls.length, 2);
});

test('retirement during private conflict streaming suppresses durable private results', async (t) => {
  let current = true;
  const data = new TextEncoder().encode(JSON.stringify(rejected()));
  const f = fixture(t, () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(data.slice(0, 10));
      setTimeout(() => {
        current = false;
        controller.enqueue(data.slice(10));
        controller.close();
      }, 0);
    },
  }), {
    status: 409,
    headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner, ETag: tag() },
  }));
  await assert.rejects(f.api.addCartEntry('local', input, {
    ...mutation(), canDispatch: () => current,
  }), { code: 'COMMERCE_SUPERSEDED', uncertain: true });
  assert.equal(f.calls.length, 2);
});

test('cancellation during dispatched response processing remains uncertain', async (t) => {
  const abort = new AbortController();
  const data = new TextEncoder().encode(JSON.stringify(committed()));
  const f = fixture(t, () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(data.slice(0, 10));
      setTimeout(() => { abort.abort(); controller.close(); }, 0);
    },
  }), {
    status: 201,
    headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner, ETag: tag() },
  }));
  await assert.rejects(f.api.addCartEntry('local', input, {
    ...mutation(), signal: abort.signal,
  }), { code: 'COMMERCE_CANCELLED', uncertain: true });
  assert.equal(f.calls.length, 2);
});

test('snapshot cardinality, total quantities and product-level Wishlist uniqueness are enforced', async (t) => {
  const entries = Array.from({ length: 101 }, (_, index) => ({
    ...input,
    productId: `synthetic-${index}`,
    reservedQuantity: 0,
    entryId: `${String(index).padStart(8, '0')}-3333-4333-8333-333333333333`,
  }));
  for (const value of [
    { ...snapshot(), cart: entries },
    { ...snapshot(), cart: entries.slice(0, 11).map((entry) => ({ ...entry, quantity: 1000 })) },
    {
      ...snapshot(),
      wishlist: [{ entryId, productId: 'other', addedAt: 1 },
        { entryId: foreign, productId: 'other', addedAt: 2 }],
    },
  ]) {
    const f = fixture(t, () => response(value));
    await assert.rejects(f.api.readSnapshot('local', access()), { code: 'COMMERCE_RESPONSE_INVALID' });
  }
});

test('malformed JSON, media type, UTF-8 and declared oversized bodies fail closed', async (t) => {
  const headers = { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner, ETag: tag() };
  for (const makeResponse of [
    () => new Response('{', { headers }),
    () => new Response(JSON.stringify(snapshot()), { headers: { ...headers, 'Content-Type': 'text/html' } }),
    () => new Response(new Uint8Array([0xff]), { headers }),
    () => new Response(JSON.stringify(snapshot()), { headers: { ...headers, 'Content-Length': '131073' } }),
  ]) {
    const f = fixture(t, makeResponse);
    await assert.rejects(f.api.readSnapshot('local', access()), { code: 'COMMERCE_RESPONSE_INVALID' });
  }
});

test('historical snapshot substitution and incompatible success statuses are rejected', async (t) => {
  const original = { status: 201, revision: 1, body: committed() };
  const f = fixture(t, () => response(original));
  await assert.rejects(f.api.readSnapshot('local', access()), { code: 'COMMERCE_RESPONSE_INVALID' });
  const badLookup = fixture(t, () => response(original, 201));
  await assert.rejects(badLookup.api.getOperation('local', operationId, access()), {
    code: 'COMMERCE_RESPONSE_INVALID',
  });
  const badSave = fixture(t, () => response(committed('save'), 201));
  await assert.rejects(badSave.api.saveCartEntry('local', entryId, mutation()), {
    code: 'COMMERCE_RESPONSE_INVALID',
  });
});

test('receipt byte bounds reject oversized private receipts without disclosing their data', async (t) => {
  const merchandise = { productId: '\u6f22'.repeat(100), variantId: 'a'.repeat(80) };
  const body = {
    code: 'COMMERCE_CONFLICT',
    operationId,
    revision: 1,
    conflicts: Array.from({ length: 100 }, () => ({
      ...merchandise,
      code: 'QUANTITY_LIMIT',
      requestedQuantity: Number.MAX_SAFE_INTEGER,
      existingQuantity: 1000,
      proposedQuantity: '900719925474099100',
      availableQuantity: null,
    })),
    warnings: Array.from({ length: 100 }, (_, index) => ({
      ...merchandise, variantId: `variant-${index}`, code: 'STOCK_UNVERIFIED',
    })),
  };
  assert.ok(Buffer.byteLength(JSON.stringify(body)) > commercePolicy.maximumReceiptBytes);
  const f = fixture(t, () => response(body, 409));
  await assert.rejects(f.api.addCartEntry('local', input, mutation()), {
    code: 'COMMERCE_RESPONSE_INVALID', uncertain: true,
  });
});

test('consumer options cannot override private receipt owner verification', async (t) => {
  const f = fixture(t, () => response(rejected(), 409, { 'X-EDS-Customer-Id': foreign }));
  await assert.rejects(f.api.addCartEntry('local', input, {
    ...mutation(), requiresOwnerOnError: () => false, canUseResponse: () => true,
  }), { code: 'COMMERCE_IDENTITY_CHANGED', uncertain: true });
});

test('merge receipts cannot silently omit submitted quantities or substitute merchandise', async (t) => {
  for (const alter of [
    (body) => { body.items[0].productId = 'other'; },
    (body) => { body.items[0].variantId = 'other'; },
    () => {},
  ]) {
    const body = committed('merge');
    alter(body);
    const f = fixture(t, () => response(body));
    await assert.rejects(f.api.mergeGuestCart('local', { items: [input, input] }, {
      ...access(), operationId,
    }), { code: 'COMMERCE_RESPONSE_INVALID', uncertain: true });
  }
});

test('nondefault variant substitution is rejected without guessing legacy defaults', async (t) => {
  const body = committed();
  body.entry.variantId = 'different';
  body.items[0].variantId = 'different';
  const f = fixture(t, () => response(body, 201));
  await assert.rejects(f.api.addCartEntry('local', { ...input, variantId: 'blue' }, mutation()), {
    code: 'COMMERCE_RESPONSE_INVALID',
  });
});

test('ordinary committed receipts must match their original admission revision', async (t) => {
  for (const revision of [0, 3]) {
    const f = fixture(t, () => response(committed('cart-add', revision), 201, { ETag: tag(revision) }));
    await assert.rejects(f.api.addCartEntry('local', input, {
      ...mutation(), revision: 1,
    }), { code: 'COMMERCE_RESPONSE_INVALID' });
  }
  const deleted = fixture(t, () => response(undefined, 204, { ETag: tag(0) }));
  await assert.rejects(deleted.api.removeCartEntry('local', entryId, mutation()), {
    code: 'COMMERCE_RESPONSE_INVALID',
  });
});
