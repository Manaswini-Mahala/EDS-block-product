/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import createProductCard from '../components/product-card/product-card.js';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const product = Object.freeze({
  id: 'zero',
  name: 'Zero product',
  price: 0,
  rating: 0,
  sourceCurrency: 'USD',
  availability: false,
  category: 'Category',
  image: 'https://images.example/product.png',
});

function fixture(presentation, extra = {}) {
  const { document, Event } = parseHTML('<html><body></body></html>');
  const card = createProductCard(product, {
    document, source: 'local', presentation, priceText: '$0.00', ...extra,
  });
  document.body.append(card.element);
  return {
    document, Event, card, node: card.element,
  };
}

test('wishlist toggles are opt-in, authoritative, accessible and disconnect cleanly', () => {
  let clicks = 0;
  const { card, node, Event } = fixture('full', { onWishlist: () => { clicks += 1; } });
  const heart = node.querySelector('.product-card-view-heart');
  assert.equal(heart.getAttribute('aria-pressed'), 'false');
  assert.equal(heart.closest('a'), null);
  heart.click();
  assert.equal(clicks, 1);
  assert.equal(heart.getAttribute('aria-pressed'), 'false');
  card.update({ wishlistSelected: true, wishlistBusy: true, wishlistDisabled: true });
  assert.equal(heart.getAttribute('aria-label'), 'Remove Zero product from wishlist');
  assert.equal(heart.getAttribute('aria-pressed'), 'true');
  assert.equal(heart.getAttribute('aria-busy'), 'true');
  assert.equal(heart.disabled, true);
  card.disconnect();
  heart.dispatchEvent(new Event('click'));
  assert.equal(clicks, 1);
  ['full', 'summary', 'recommendation'].forEach((presentation) => {
    assert.equal(fixture(presentation).node.querySelector('.product-card-view-heart'), null);
  });
});

test('compact Wishlist presentation omits descriptions/highlights and preserves hearts, reviews and removal', () => {
  const { document, Event } = parseHTML('<html><body></body></html>');
  let removed = 0;
  const card = createProductCard({
    ...product,
    description: 'Long description',
    highlights: ['OLED display', 'Lightweight'],
    rating: 4.5,
    reviewCount: 0,
  }, {
    document,
    source: 'local',
    presentation: 'wishlist',
    priceText: '$0.00',
    onAdd() {},
    onRemove() { removed += 1; },
    addLabel: 'Add to Cart',
    removeLabel: 'Remove',
  });
  document.body.append(card.element);
  const heart = card.element.querySelector('.product-card-view-heart');
  const remove = card.element.querySelector('.product-card-view-remove');
  assert.equal(heart.getAttribute('aria-pressed'), 'true');
  assert.equal(card.element.querySelectorAll('.ds-rating-star').length, 5);
  assert.equal(card.element.querySelector('.product-card-view-review-count').textContent, '(0)');
  assert.equal(card.element.querySelector('.product-card-view-highlights'), null);
  assert.equal(card.element.querySelector('.product-card-view-description'), null);
  heart.click(); remove.click();
  assert.equal(removed, 2);
  card.update({ removeDisabled: true, removeBusy: true });
  assert.equal(heart.disabled, true);
  assert.equal(remove.disabled, true);
  assert.equal(heart.getAttribute('aria-busy'), 'true');
  card.disconnect();
  heart.dispatchEvent(new Event('click'));
  assert.equal(removed, 2);
});

test('full cards preserve optional fields and update controls without replacing focused nodes', () => {
  let adds = 0;
  let comparisons = 0;
  const { card, node, Event } = fixture('full', {
    headingTag: 'h4',
    onAdd(id, button, link) {
      assert.equal(id, product.id);
      assert.equal(button, node.querySelector('button'));
      assert.equal(link, card.link);
      adds += 1;
    },
    onCompare(id, checkbox) {
      assert.equal(id, product.id);
      assert.equal(checkbox.checked, true);
      comparisons += 1;
    },
  });
  const title = node.querySelector('h4');
  const button = node.querySelector('button');
  const checkbox = node.querySelector('input');
  assert.equal(card.link.getAttribute('href'), '/product?productId=zero&source=local');
  assert.equal(node.querySelector('.ds-rating').getAttribute('aria-label'), 'Rating: 0 out of 5');
  assert.equal(node.querySelector('.product-card-view-availability').textContent, 'Out of stock');
  assert.equal(node.querySelector('.product-card-view-description'), null);
  button.click();
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event('change'));
  card.update({
    priceText: 'Loading price...',
    layout: 'list',
    added: true,
    addDisabled: true,
    comparisonChecked: false,
    comparisonDisabled: true,
  });
  assert.equal(node.querySelector('h4'), title);
  assert.equal(node.querySelector('button'), button);
  assert.equal(node.dataset.layout, 'list');
  assert.equal(node.querySelector('.product-card-view-price').textContent, 'Loading price...');
  assert.equal(button.disabled, true);
  assert.equal(checkbox.disabled, true);
  assert.equal(checkbox.checked, false);
  assert.equal(button.dataset.added, 'true');
  card.disconnect();
  button.disabled = false;
  button.click();
  assert.equal(adds, 1);
  card.connect();
  card.connect();
  button.click();
  assert.equal(adds, 2);
  assert.equal(comparisons, 1);
  card.update({ added: false });
  assert.equal(button.dataset.added, undefined);
  assert.equal(node.querySelector('.product-card-view-add-success').hidden, true);
});

test('summary cards reconcile cached and failed images on reconnect without removing them', () => {
  const { card, node, Event } = fixture('summary');
  const image = node.querySelector('img');
  const fallback = node.querySelector('.product-card-view-image-fallback');
  let width = 480;
  Object.defineProperties(image, {
    complete: { get: () => true },
    naturalWidth: { get: () => width },
  });

  image.dispatchEvent(new Event('load'));
  assert.equal(fallback.hidden, true);
  width = 0;
  image.dispatchEvent(new Event('error'));
  assert.equal(image.hidden, true);
  assert.equal(fallback.hidden, false);
  assert.equal(node.querySelector('img'), image);
  card.disconnect();
  width = 480;
  card.connect();
  assert.equal(image.hidden, false);
  assert.equal(fallback.hidden, true);
  assert.equal(node.querySelector('button, input'), null);
});

test('pending Add to Cart is accessible without replacing controls or blocking comparison', () => {
  const { card, node } = fixture('full', { onAdd() {}, onCompare() {} });
  const button = node.querySelector('button');
  const comparison = node.querySelector('input');
  card.update({ addBusy: true, addDisabled: true });
  assert.equal(node.querySelector('button'), button);
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.equal(button.disabled, true);
  assert.equal(comparison.disabled, false);
  card.update({ addBusy: false, addDisabled: false });
  assert.equal(button.getAttribute('aria-busy'), 'false');
  assert.equal(button.disabled, false);
  card.disconnect();
});

test('full cards retain eager loading and remove failed images; absent images keep the placeholder', () => {
  const { card, node, Event } = fixture('full', { imageLoading: 'eager' });
  const image = node.querySelector('img');
  assert.equal(image.loading, 'eager');
  assert.equal(image.width, 480);
  image.dispatchEvent(new Event('error'));
  assert.equal(node.querySelector('img'), null);
  assert.equal(node.querySelector('.product-card-view-image-fallback').hidden, false);
  card.disconnect();
  card.connect();
  assert.equal(node.querySelector('img'), null);
  const empty = createProductCard({ ...product, image: ' ' }, {
    document: node.ownerDocument, source: 'dummyjson', presentation: 'summary', priceText: 'Unavailable',
  });
  assert.equal(empty.element.querySelector('img'), null);
  assert.equal(empty.link.getAttribute('href'), '/product?productId=zero&source=dummyjson');
});

test('recommendation cards preserve plain titles, inline metadata and native image behavior', () => {
  const { card, node, Event } = fixture('recommendation');
  assert.equal(node.tagName, 'ARTICLE');
  assert.equal(node.querySelector('a, button, input, .ds-rating'), null);
  assert.equal(node.querySelector('.ai-product-recommendation-meta').textContent, '$0.00 \u2022 \u2605 0 \u2022 Category');
  assert.equal(node.querySelector('.ai-product-recommendation-desc').textContent, '');
  const image = node.querySelector('img');
  image.dispatchEvent(new Event('error'));
  assert.equal(node.querySelector('img'), image);
  const title = node.querySelector('h3');
  card.update({ priceText: 'Price unavailable' });
  assert.equal(node.querySelector('h3'), title);
  assert.equal(node.querySelector('.ai-product-recommendation-meta').textContent, 'Price unavailable \u2022 \u2605 0 \u2022 Category');
});
