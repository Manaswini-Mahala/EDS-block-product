/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import defaultSelector, { selectRelatedProducts } from '../scripts/selectors/related-product-selectors.js';

const product = (id, category = 'Laptop', extra = {}) => Object.freeze({
  id, name: id, sourceCurrency: 'USD', category, ...extra,
});
const current = product('current');

test('matches trimmed case-insensitive exact categories, not substrings', () => {
  const match = product('match', '  LAPTOP  ');
  assert.deepEqual(selectRelatedProducts(current, [current, match, product('other', 'Laptop case')]), [match]);
});

test('excludes exact current IDs even when references differ', () => {
  const differentCase = product('CURRENT');
  assert.deepEqual(selectRelatedProducts(current, [product('current'), differentCase]), [differentCase]);
});

test('preserves opaque IDs without coercion or normalization', () => {
  const selected = product('sku &/+ item');
  const matches = [product('001'), product('1'), product('sku &/+ other')];
  assert.deepEqual(selectRelatedProducts(selected, [selected, ...matches]), matches);
});

test('missing and blank candidate categories are skipped', () => {
  assert.deepEqual(selectRelatedProducts(current, [{ ...product('missing'), category: undefined },
    product('blank', ' '), product('other', 'Phone')]), []);
});

test('missing or blank current category does not match missing candidate categories', () => {
  [undefined, null, '', ' \n '].forEach((value) => {
    assert.deepEqual(selectRelatedProducts({ ...current, category: value }, [product('other', value)]), []);
  });
});

test('brand, price and availability are not matching constraints', () => {
  const matches = [product('missing'), product('unavailable', 'Laptop', { availability: false }),
    product('zero', 'Laptop', { price: 0, brand: 'Other' })];
  assert.deepEqual(selectRelatedProducts(current, matches), matches);
});

test('empty catalogues and zero matches return empty arrays', () => {
  assert.deepEqual(selectRelatedProducts(current, []), []);
  assert.deepEqual(selectRelatedProducts(current, [current, product('phone', 'Phone')]), []);
});

test('fewer than three matches are returned without unrelated backfill', () => {
  const match = product('match');
  assert.deepEqual(selectRelatedProducts(current, [product('phone', 'Phone'), match]), [match]);
});

test('default limit preserves the first three matching catalogue entries', () => {
  const matches = ['z', 'a', 'm', 'b'].map((id) => product(id));
  assert.deepEqual(selectRelatedProducts(current, matches), matches.slice(0, 3));
});

test('explicit limits support zero, one and more than the available count', () => {
  const matches = [product('a'), product('b')];
  assert.deepEqual(selectRelatedProducts(current, matches, 0), []);
  assert.deepEqual(selectRelatedProducts(current, matches, 1), matches.slice(0, 1));
  assert.deepEqual(selectRelatedProducts(current, matches, 10), matches);
});

test('six-item selection preserves order, exact ID exclusion and original references', () => {
  const selected = product('001');
  const matches = ['1', 'CURRENT', 'z', 'a', 'm', 'b', 'last'].map((id) => product(id));
  const catalogue = Object.freeze([
    product('001'), matches[0], product('phone', 'Phone'), ...matches.slice(1),
  ]);
  const result = selectRelatedProducts(selected, catalogue, 6);
  assert.deepEqual(result, matches.slice(0, 6));
  result.forEach((value, index) => assert.equal(value, matches[index]));
  assert.equal(selectRelatedProducts(selected, catalogue).length, 3);
  assert.deepEqual(selectRelatedProducts(selected, [selected, matches[0]], 6), [matches[0]]);
});

test('results are deterministic fresh arrays containing original references', () => {
  const catalogue = Object.freeze([current, product('z'), product('a')]);
  const first = selectRelatedProducts(current, catalogue);
  const second = selectRelatedProducts(current, catalogue);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.equal(first[0], catalogue[1]);
  assert.equal(first[1], catalogue[2]);
});

test('selection never mutates a frozen catalogue or its products', () => {
  const catalogue = Object.freeze([product('z'), current, product('a')]);
  const before = JSON.stringify(catalogue);
  selectRelatedProducts(current, catalogue).reverse();
  assert.equal(JSON.stringify(catalogue), before);
});

test('invalid products and catalogues reject with TypeError', () => {
  [null, undefined, 1, [], {}, { id: 1 }, { id: ' ' }, { id: ' padded' }].forEach((value) => {
    assert.throws(() => selectRelatedProducts(value, []), TypeError);
    assert.throws(() => selectRelatedProducts(current, [value]), TypeError);
  });
  [null, undefined, {}, 'catalogue', 1, new Array(1)].forEach((value) => {
    assert.throws(() => selectRelatedProducts(current, value), TypeError);
  });
});

test('invalid limit types and ranges reject consistently, even without matches', () => {
  [null, '3', {}, true].forEach((value) => {
    assert.throws(() => selectRelatedProducts(current, [], value), TypeError);
  });
  [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].forEach((value) => {
    assert.throws(() => selectRelatedProducts(current, [], value), RangeError);
  });
});

test('named and default exports share one pure implementation', () => {
  assert.equal(defaultSelector, selectRelatedProducts);
});
