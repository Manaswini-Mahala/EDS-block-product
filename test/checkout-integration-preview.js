import decorateContact from '../blocks/contact-information/contact-information.js';
import decorateAddress from '../blocks/delivery-address/delivery-address.js';
import decorateShipping from '../blocks/shipping-method/shipping-method.js';
import decorateSummary from '../blocks/order-summary/order-summary.js';
import getOrderContext from '../scripts/utils/order-context.js';
import { getDiscoveryPricing } from '../scripts/utils/product-discovery-context.js';
import * as store from '../scripts/state/app-state.js';

window.hlx = { ...window.hlx, codeBasePath: '' };
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(input.url ?? input.href ?? input, window.location.href);
  if (url.pathname !== '/index.plain.html') return originalFetch(input, init);
  const failed = document.getElementById('unavailable-pricing').checked;
  const currency = document.getElementById('currency').value;
  return Promise.resolve(new Response(failed ? 'Unavailable' : `<div class="product-listing"><div><div>Currency</div><div>${currency}</div></div></div>`, {
    status: failed ? 503 : 200, headers: { 'Content-Type': 'text/html' },
  }));
};

function authoredBlock(name, heading, key, reference) {
  const block = document.createElement('div');
  block.className = name;
  [['Heading', heading], ['Description', `Your ${heading.toLowerCase()}.`], ['Schema version', '1'], [key, reference]]
    .forEach(([label, value]) => {
      const row = document.createElement('div');
      const first = document.createElement('div');
      const second = document.createElement('div');
      first.textContent = label;
      if (label === key) {
        const anchor = document.createElement('a');
        anchor.href = value; anchor.textContent = value; second.append(anchor);
      } else second.textContent = value;
      row.append(first, second); block.append(row);
    });
  return block;
}
function mount() {
  const extended = document.getElementById('extended').checked;
  const contact = authoredBlock('contact-information', 'Contact Information', 'Fields', extended
    ? '/test/fixtures/forms-contact-extended.json' : '/test/fixtures/forms-da-contact.json');
  const address = authoredBlock('delivery-address', 'Delivery Address', 'Fields', extended
    ? '/test/fixtures/forms-address-extended.json' : '/test/fixtures/forms-da-address.json');
  const shipping = authoredBlock('shipping-method', 'Shipping Method', 'Methods', '/test/fixtures/shipping-da-presentation.json');
  const summary = document.createElement('div'); summary.className = 'order-summary';
  document.getElementById('checkout-sections').replaceChildren(contact, address, shipping);
  document.getElementById('checkout-summary').replaceChildren(summary);
  document.getElementById('validation-result').textContent = '';
  queueMicrotask(() => {
    decorateContact(contact); decorateAddress(address);
    decorateShipping(shipping); decorateSummary(summary);
  });
}
let offValidation;
function showValidation(result) {
  document.getElementById('validation-result').textContent = result?.validationReady
    ? 'Checkout validation passed. Payment navigation performs fresh verification.'
    : result?.reasons.join(' ') ?? 'Use a source-matched Checkout preview route.';
}
document.getElementById('validate-checkout').addEventListener('click', () => {
  const context = getOrderContext(document);
  showValidation(context.attemptValidation());
  if (!offValidation) {
    offValidation = context.subscribe((snapshot) => {
      if (snapshot.attempted) showValidation(snapshot.checkout);
    });
  }
});
window.addEventListener('pagehide', (event) => { if (!event.persisted) offValidation?.(); });
document.getElementById('add-product').addEventListener('click', () => {
  const product = store.getState().products.find((item) => item.availability !== false
    && (item.stock === undefined || item.stock > 0));
  if (product) store.addToCart(product.id, 1);
});
document.getElementById('remount').addEventListener('click', mount);
document.getElementById('extended').addEventListener('change', mount);
document.getElementById('container-width').addEventListener('change', (event) => {
  document.querySelector('.checkout-viewport').style.width = event.target.value;
});
['currency', 'unavailable-pricing'].forEach((id) => {
  document.getElementById(id).addEventListener('change', () => getDiscoveryPricing(document).refresh());
});
mount();
