import decorate from '../blocks/shipping-method/shipping-method.js';
import decorateOrder from '../blocks/order-summary/order-summary.js';
import * as store from '../scripts/state/app-state.js';
import { getDiscoveryPricing } from '../scripts/controllers/product-discovery-context.js';

const previewUrl = window.location.href;
const source = new URL(previewUrl).searchParams.get('source') === 'local' ? 'local' : 'dummyjson';
document.querySelector('meta[name="custom-meta-value"]').content = source;
window.hlx = { ...window.hlx, codeBasePath: '' };
const host = document.getElementById('shipping-preview');
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(input.url ?? input.href ?? input, window.location.href);
  if (url.pathname === '/index.plain.html') {
    if (document.getElementById('unavailable-pricing').checked) {
      return Promise.resolve(new Response('Unavailable', { status: 503 }));
    }
    const currency = document.getElementById('currency').value;
    return Promise.resolve(new Response(`<div class="product-listing"><div><div>Currency</div><div>${currency}</div></div></div>`, {
      headers: { 'Content-Type': 'text/html', 'Cache-Control': 'max-age=60' },
    }));
  }
  return originalFetch(input, init);
};

export default function addShippingBlock(reference = '/test/fixtures/shipping-da-presentation.json') {
  const block = document.createElement('div');
  block.className = 'shipping-method';
  [['Heading', 'Shipping Method'], ['Description', 'Choose a delivery option that works for you.'],
    ['Schema version', '1'], ['Methods', reference]].forEach(([key, value]) => {
    const row = document.createElement('div');
    const label = document.createElement('div');
    const cell = document.createElement('div');
    label.textContent = key;
    if (key === 'Methods') {
      const link = document.createElement('a');
      link.href = value;
      link.textContent = value;
      cell.append(link);
    } else cell.textContent = value;
    row.append(label, cell);
    block.append(row);
  });
  host.append(block);
  decorate(block);
  return block;
}

document.getElementById('container-width').addEventListener('change', (event) => {
  host.style.width = event.target.value;
});
['currency', 'unavailable-pricing'].forEach((id) => {
  document.getElementById(id).addEventListener('change', () => getDiscoveryPricing(document).refresh());
});
document.getElementById('reload-restored').addEventListener('click', () => {
  localStorage.setItem(`product-discovery.checkout-preferences.v1.${source}`, JSON.stringify({
    version: 1,
    source,
    shippingMethodId: document.getElementById('restore-method').value,
    couponCode: null,
  }));
  window.location.assign(previewUrl);
});
document.getElementById('add-instance').addEventListener('click', () => addShippingBlock());
document.getElementById('integration').addEventListener('change', (event) => {
  const target = document.getElementById('order-preview');
  target.replaceChildren();
  const cartUrl = source === 'local' ? '/local/cart' : '/cart';
  window.history.replaceState(null, '', event.target.checked ? cartUrl : previewUrl);
  if (!event.target.checked) return;
  const first = store.getState().products.find((product) => product.availability !== false
    && (product.stock === undefined || product.stock > 0));
  if (first && !store.getState().cart.length) store.addToCart(first.id, 1);
  const summary = document.createElement('div');
  summary.className = 'order-summary';
  target.append(summary);
  decorateOrder(summary);
});
addShippingBlock();
