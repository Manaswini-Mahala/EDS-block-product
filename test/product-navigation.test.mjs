/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { productSources } from '../scripts/config/product-sources.js';
import {
  buildProductUrl, readProductRoute, buildCartUrl, buildHomepageUrl, cartSourceForPath,
  buildCommerceUrl, readCommerceRoute, buildOrderConfirmationUrl, commerceSteps,
} from '../scripts/utils/product-navigation.js';

test('registered sources round trip through source-matched navigation', () => {
  Object.entries(productSources).forEach(([source, definition]) => {
    const metadata = { count: 1, value: source };
    const selection = { source, explicit: true };
    assert.equal(buildHomepageUrl(source), definition.homepagePath);
    assert.equal(cartSourceForPath(buildCartUrl(source)), source);
    commerceSteps.forEach(({ id }) => {
      const url = id === 'order-confirmation'
        ? buildOrderConfirmationUrl(source, 'order-1') : buildCommerceUrl(id, source);
      assert.equal(readCommerceRoute(url, metadata, selection).source, source);
    });
  });
  ['__proto__', 'constructor', 'toString', 'local ', 'LOCAL', 'other'].forEach((source) => {
    assert.throws(() => buildCommerceUrl('cart', source), TypeError);
    assert.throws(() => buildHomepageUrl(source), TypeError);
    assert.equal(readProductRoute(`/product?productId=1&source=${source}`).status, 'invalid');
  });
});

test('Payment and Order Confirmation routes are source-safe and require one order ID', () => {
  ['local', 'dummyjson'].forEach((source) => {
    const metadata = { count: 1, value: source };
    assert.equal(readCommerceRoute(buildCommerceUrl('payment', source), metadata).implemented, true);
    assert.equal(readCommerceRoute(buildCommerceUrl('order-confirmation', source), metadata).status, 'invalid');
    const confirmation = buildOrderConfirmationUrl(source, 'fictional-checkout_1');
    assert.equal(readCommerceRoute(confirmation, metadata).orderId, 'fictional-checkout_1');
    assert.equal(readCommerceRoute(confirmation, metadata).implemented, true);
    assert.equal(readCommerceRoute(`${confirmation}&orderId=again`, metadata).status, 'invalid');
    assert.equal(readCommerceRoute(`${confirmation}&other=x`, metadata).status, 'invalid');
  });
});

test('Checkout destinations preserve exact source and never accept URL source overrides', () => {
  ['local', 'dummyjson'].forEach((source) => {
    const destination = source === 'local' ? '/local/checkout' : '/checkout';
    assert.equal(buildCommerceUrl('checkout', source), destination);
    const metadata = { count: 1, value: source };
    assert.equal(readCommerceRoute(destination, metadata).implemented, true);
    assert.equal(readCommerceRoute(`${destination}?source=${source}`, metadata).status, 'invalid');
    assert.equal(readCommerceRoute(destination, { count: 2, value: source }).status, 'invalid');
    assert.equal(readCommerceRoute(destination, { count: 0, value: '' }).status, 'invalid');
  });
});

test('cart destinations preserve source without query-based source overrides', () => {
  assert.equal(buildCartUrl('local'), '/local/cart');
  assert.equal(buildCartUrl('dummyjson'), '/cart');
  assert.equal(cartSourceForPath('/local/cart'), 'local');
  assert.equal(cartSourceForPath('/cart'), 'dummyjson');
  assert.equal(cartSourceForPath('/product'), null);
  assert.throws(() => buildCartUrl('other'), TypeError);
});

test('Continue Shopping destinations use the source catalogue homepage, not Cart', () => {
  assert.equal(buildHomepageUrl('dummyjson'), '/');
  assert.equal(buildHomepageUrl('local'), '/local/');
  assert.throws(() => buildHomepageUrl('other'), TypeError);
});

test('builds the shared route for local and API-style string IDs', () => {
  assert.equal(buildProductUrl('P001', 'local'), '/product?productId=P001&source=local');
  assert.equal(buildProductUrl('101', 'dummyjson'), '/product?productId=101&source=dummyjson');
  assert.equal(buildProductUrl('00101', 'local'), '/product?productId=00101&source=local');
});

test('optional SKU tokens round trip without changing product and source identity', () => {
  const url = buildProductUrl('001', 'local', 'blue-large');
  assert.equal(url, '/product?productId=001&source=local&skuId=blue-large');
  assert.deepEqual(readProductRoute(url), {
    status: 'selected', productId: '001', source: 'local', skuId: 'blue-large',
  });
  assert.equal(readProductRoute('/product?productId=001&source=local&sku%49d=blue-large').skuId, 'blue-large');
});

test('malformed, prototype, duplicate and oversized SKU tokens are rejected exactly', () => {
  ['', ' bad', 'bad ', '../sku', '__proto__', 'constructor', 'prototype', 'x'.repeat(81)]
    .forEach((value) => {
      assert.throws(() => buildProductUrl('001', 'local', value), TypeError);
      assert.equal(readProductRoute(`/product?productId=001&source=local&skuId=${encodeURIComponent(value)}`).status, 'invalid');
    });
  ['&skuId=a&skuId=a', '&skuId=a&sku%49d=b'].forEach((query) => {
    assert.equal(readProductRoute(`/product?productId=001&source=local${query}`).status, 'invalid');
  });
});
test('encodes reserved and Unicode characters with the ID and exact source parameters', () => {
  const id = 'sku /?&=#+%\u00e9';
  const url = new URL(buildProductUrl(id, 'local'), 'https://example.com');
  assert.equal(url.pathname, '/product');
  assert.deepEqual([...url.searchParams], [['productId', id], ['source', 'local']]);
  assert.equal(url.hash, '');
  assert(url.search.includes('%26'));
  assert(url.search.includes('%23'));
});

test('round trips opaque IDs without case changes or numeric coercion', () => {
  ['P001', '101', '00101', '1e3', '0', 'sku /?&=#+%', 'sku+plus', 'percent%2F', '\u00e9']
    .forEach((id) => {
      const result = readProductRoute(buildProductUrl(id, 'dummyjson'));
      assert.deepEqual(result, { status: 'selected', productId: id, source: 'dummyjson' });
      assert.equal(typeof result.productId, 'string');
    });
});

test('parses absolute URL strings and URL objects', () => {
  ['https://example.com/product?productId=P001&source=local',
    new URL('http://localhost:4173/product?productId=P001&source=local')].forEach((url) => {
    assert.deepEqual(readProductRoute(url), { status: 'selected', productId: 'P001', source: 'local' });
  });
});

test('recognizes encoded allowed parameter names before duplicate validation', () => {
  assert.deepEqual(readProductRoute('/product?product%49d=P001&sour%63e=local'), {
    status: 'selected', productId: 'P001', source: 'local',
  });
});

test('distinguishes missing IDs from invalid IDs', () => {
  ['/product', '/product?', 'https://example.com/product'].forEach((url) => {
    assert.deepEqual(readProductRoute(url), { status: 'missing', productId: null });
  });
  ['/product?productId&source=local', '/product?productId=&source=local',
    '/product?productId=%20&source=local', '/product?productId=%20P001&source=local',
    '/product?productId=P001%20&source=local', '/product?productId=%09P001%0A&source=local']
    .forEach((url) => {
      assert.deepEqual(readProductRoute(url), { status: 'invalid', productId: null });
    });
});

test('rejects duplicate IDs, including identical or encoded parameter names', () => {
  ['/product?productId=P001&productId=P002&source=local',
    '/product?productId=P001&productId=P001&source=local',
    '/product?productId=P001&product%49d=P001&source=local']
    .forEach((url) => {
      assert.deepEqual(readProductRoute(url), { status: 'invalid', productId: null });
    });
});

test('rejects malformed URLs, unsupported inputs and protocols', () => {
  [null, undefined, 101, {}, [], '', 'not a URL', '?productId=P001&source=local',
    'https://[broken/product?productId=P001&source=local', 'https://',
    ['javascript', 'alert(1)'].join(':'), new URL('file:///product?productId=P001&source=local'),
    '//example.com/product?productId=P001&source=local',
    ' /product?productId=P001&source=local', '/product?productId=P001&source=local ']
    .forEach((input) => {
      assert.deepEqual(readProductRoute(input), { status: 'invalid', productId: null });
    });
});

test('rejects wrong routes with otherwise valid ID and source parameters', () => {
  ['/other?productId=P001&source=local', '/product/?productId=P001&source=local']
    .forEach((url) => {
      assert.deepEqual(readProductRoute(url), { status: 'invalid', productId: null });
    });
});

test('rejects unexpected parameters with otherwise valid ID and source parameters', () => {
  ['/product?productId=P001&source=local&utm_source=test',
    '/product?productId=P001&source=local&other=a&other=b',
    '/product?productId=P001&source=local&%75tm_source=test'].forEach((url) => {
    assert.deepEqual(readProductRoute(url), { status: 'invalid', productId: null });
  });
});

test('invalid builder inputs reject rather than being coerced or trimmed', () => {
  [null, undefined, 101, {}, [], '', ' ', ' P001', 'P001 ', '\tP001\n'].forEach((id) => {
    assert.throws(() => buildProductUrl(id, 'local'), TypeError);
  });
});

test('route results are frozen and parsing does not mutate supplied URLs', () => {
  const url = new URL('https://example.com/product?productId=P001&source=local#details');
  const original = url.href;
  const result = readProductRoute(url);
  assert.equal(url.href, original);
  [result, readProductRoute('/product'), readProductRoute(null)].forEach((selection) => {
    assert(Object.isFrozen(selection));
    assert.throws(() => { selection.productId = 'other'; }, TypeError);
  });
});

test('importing navigation does not fetch or access browser globals', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', () => {
    throw new Error('Navigation must not fetch.');
  });
  const url = new URL('../scripts/utils/product-navigation.js?gate1', import.meta.url);
  const module = await import(url.href);
  assert.equal(module.buildProductUrl('P001', 'local'), '/product?productId=P001&source=local');
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('rejects malformed or unsupported source tokens with otherwise valid IDs', () => {
  ['/product?productId=P001&source', '/product?productId=P001&source=',
    '/product?productId=P001&source=LOCAL', '/product?productId=P001&source=%20local',
    '/product?productId=P001&source=local%20', '/product?productId=P001&source=%20',
    '/product?productId=P001&source=other'].forEach((url) => {
    assert.deepEqual(readProductRoute(url), { status: 'invalid', productId: null });
  });
  [undefined, null, '', 'LOCAL', ' local ', 'other'].forEach((source) => {
    assert.throws(() => buildProductUrl('P001', source), TypeError);
  });
});

test('rejects duplicate sources, including encoded names and individually valid values', () => {
  ['/product?productId=P001&source=local&source=local',
    '/product?productId=P001&source=local&source=dummyjson',
    '/product?productId=P001&source=local&sour%63e=dummyjson'].forEach((url) => {
    assert.deepEqual(readProductRoute(url), { status: 'invalid', productId: null });
  });
});

test('rejects missing source on otherwise selected routes, including legacy ID-only links', () => {
  ['/product?productId=P001', 'https://example.com/product?productId=00101#details']
    .forEach((url) => {
      assert.deepEqual(readProductRoute(url), { status: 'invalid', productId: null });
    });
});
