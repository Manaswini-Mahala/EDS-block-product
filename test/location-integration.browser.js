/* eslint-disable no-await-in-loop, no-restricted-syntax */
import decorateContact, { validateContactInformation } from '../blocks/contact-information/contact-information.js';
import decorateAddress, { validateDeliveryAddress } from '../blocks/delivery-address/delivery-address.js';
import * as store from '../scripts/state/app-state.js';
import { locationPayload } from './fixtures/location-options.js';
import { validateCheckoutDetails } from '../scripts/checkout/validation.js';
import { validateAddressDetails } from '../scripts/checkout/address.js';
import createPaymentEntry from '../scripts/checkout/payment-entry.js';
import { createOrderContext } from '../scripts/controllers/order-context.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import { readCommerceRoute } from '../scripts/utils/product-navigation.js';

const results = document.querySelector('#results');
const fixture = document.querySelector('#fixture');
const lines = [];
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function passed(message) {
  lines.push(`PASS ${message}`);
  results.textContent = lines.join('\n');
}
async function until(condition) {
  const deadline = Date.now() + 8000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for location UI.');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}
function authored(name, type) {
  const block = document.createElement('div');
  block.className = name;
  const rows = [
    ['Heading', name === 'contact-information' ? 'Contact Information' : 'Address'],
    ['Description', 'Location integration check'], ['Schema version', '1'],
    ['Fields', name === 'contact-information'
      ? '/test/fixtures/forms-da-contact.json' : '/test/fixtures/forms-da-address.json'],
  ];
  if (type) rows.push(['Address type', type]);
  rows.forEach(([key, value]) => {
    const row = document.createElement('div');
    const label = document.createElement('div');
    const cell = document.createElement('div');
    label.textContent = key;
    if (key === 'Fields') {
      const link = document.createElement('a');
      link.href = value;
      link.textContent = value;
      cell.append(link);
    } else cell.textContent = value;
    row.append(label, cell);
    block.append(row);
  });
  return block;
}
const control = (block, id) => block.querySelector(`[data-field-id="${id}"] :is(input, select)`);
function change(block, id, value) {
  const field = control(block, id);
  assert(field && !field.disabled, `${id} must be enabled.`);
  field.value = value;
  field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

async function run() {
  // Isolate customer draft storage inside this fixture document.
  const memory = new Map();
  Object.defineProperty(window, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, value),
      removeItem: (key) => memory.delete(key),
    },
  });
  const saved = {
    addressLine1: '12 Main Road',
    addressLine2: '',
    country: 'US',
    state: 'US-CA',
    city: 'US-CA-SFO',
    postalCode: '94105',
  };
  const now = Date.now();
  memory.set('product-discovery.checkout-draft.v3.dummyjson', JSON.stringify({
    version: 3,
    source: 'dummyjson',
    checkoutId: null,
    createdAt: now,
    expiresAt: now + 1800000,
    contact: { fieldTypes: { fullName: 'text' }, values: { fullName: 'Unsplit Legacy Name' } },
    billingAddress: null,
    billingSameAsDelivery: true,
    deliveryAddress: {
      values: saved,
      fieldTypes: {
        addressLine1: 'text',
        addressLine2: 'text',
        country: 'select',
        state: 'select',
        city: 'select',
        postalCode: 'text',
      },
    },
  }));
  const nativeFetch = window.fetch;
  let releaseUS;
  let releaseIN;
  let deferIN = false;
  let failCalifornia = true;
  const requests = [];
  window.fetch = async (input, options) => {
    const url = new URL(String(input), window.location.href);
    if (url.hostname !== 'countriesnow.space') return nativeFetch(input, options);
    requests.push(url.href);
    if (url.pathname.endsWith('/states/q') && url.searchParams.get('country') === 'United States') {
      await new Promise((resolve) => { releaseUS = resolve; });
    }
    if (deferIN && url.pathname.endsWith('/states/q') && url.searchParams.get('country') === 'India') {
      await new Promise((resolve) => { releaseIN = resolve; });
    }
    if (url.pathname.endsWith('/state/cities/q') && url.searchParams.get('state') === 'California') {
      if (failCalifornia) { failCalifornia = false; throw new Error('Expected location failure'); }
      return Response.json({
        error: false,
        data: [
          'San Francisco', 'Los Angeles', 'Buffalo',
          ...Array.from({ length: 1120 }, (_, index) => `City ${index}`),
        ],
      });
    }
    return Response.json({ error: false, data: locationPayload(url) });
  };
  store.initializeCheckoutDraft();
  const contact = authored('contact-information');
  const delivery = authored('delivery-address', 'delivery');
  const billing = authored('delivery-address', 'billing');
  fixture.append(contact, delivery, billing);
  decorateContact(contact);
  decorateAddress(delivery);
  decorateAddress(billing);
  await until(() => releaseUS && control(delivery, 'state'));
  assert(store.getState().checkoutDetails.deliveryAddress.city === saved.city, 'Draft city was discarded.');
  assert(control(delivery, 'state').disabled, 'Pending states must be disabled.');
  assert(!fixture.querySelector('.generic-form-error-summary'), 'Checkout summaries must be absent.');
  assert(!fixture.querySelector('.generic-form-error:not([hidden])'), 'Untouched errors must be hidden.');
  assert(control(contact, 'firstName').value === '' && control(contact, 'lastName').value === '', 'Legacy names must never be split.');
  assert(contact.querySelector('.contact-information-legacy-name').textContent.includes('Unsplit Legacy Name'), 'Legacy name must remain available for correction.');
  passed('Asynchronous draft restoration preserves saved IDs; untouched forms have no errors or summaries');
  assert(!validateDeliveryAddress(delivery).valid, 'Unverified mandatory geography must block validation.');
  assert(
    control(delivery, 'state').getAttribute('aria-invalid') === 'false',
    'Disabled pending fields must not show invalid state.',
  );
  assert(
    delivery.querySelector('[data-field-id="state"] .generic-form-error').hidden,
    'Disabled pending fields must hide required errors without weakening eligibility.',
  );
  releaseUS();
  await until(() => delivery.dataset.addressStatus === 'error');
  assert(store.getState().checkoutDetails.deliveryAddress.addressLine1 === saved.addressLine1, 'API failure lost address text.');
  assert(store.getState().checkoutDetails.deliveryAddress.city === saved.city, 'API failure lost saved city.');
  delivery.querySelector('.delivery-address-retry').click();
  await until(() => delivery.dataset.addressStatus === 'ready');
  assert(control(delivery, 'city').options.length === 1124, 'Large city list was truncated.');
  assert(validateDeliveryAddress(delivery).valid, 'Legacy geography did not validate after retry.');
  assert(
    !validateAddressDetails({ ...saved, city: 'US-NY-BUF' }, store.getDeliveryAddressSchema()).valid,
    'A legacy city ID from another state must not validate merely because its name exists.',
  );
  passed('API failure/retry keeps address data; 1,123 cities and legacy selections validate');

  deferIN = true;
  change(delivery, 'country', 'IN');
  await until(() => releaseIN);
  assert(store.getState().checkoutDetails.deliveryAddress.state === '', 'Country change must clear state.');
  assert(store.getState().checkoutDetails.deliveryAddress.city === '', 'Country change must clear city.');
  assert(control(delivery, 'state').getAttribute('aria-invalid') === 'false', 'Disabled state must clear red border.');
  change(delivery, 'country', 'US');
  await until(() => delivery.dataset.addressStatus === 'ready');
  releaseIN();
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert(control(delivery, 'country').value === 'US', 'Stale response changed country.');
  assert(![...control(delivery, 'state').options].some((option) => option.value === 'Karnataka'), 'Stale state options replaced current country.');
  passed('Immediate dependent resets and stale-country response protection');

  change(delivery, 'country', 'IN');
  await until(() => !control(delivery, 'state').disabled);
  change(delivery, 'state', 'Karnataka');
  await until(() => !control(delivery, 'city').disabled);
  change(delivery, 'city', 'Bengaluru');
  change(delivery, 'postalCode', '560001');
  const same = billing.querySelector('.delivery-address-same');
  same.checked = false;
  same.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => !control(billing, 'country').disabled);
  change(billing, 'country', 'US');
  await until(() => !control(billing, 'state').disabled);
  change(billing, 'state', 'New York');
  await until(() => !control(billing, 'city').disabled);
  change(billing, 'city', 'Buffalo');
  change(billing, 'addressLine1', '88 West Street');
  change(billing, 'postalCode', '01234');
  same.checked = true;
  same.dispatchEvent(new Event('change', { bubbles: true }));
  assert(billing.querySelector('form').hidden, 'Inherited billing form must be hidden.');
  same.checked = false;
  same.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => billing.dataset.addressStatus === 'ready');
  assert(store.getState().checkoutDetails.billingAddress.city === 'Buffalo', 'Billing selection was lost.');
  assert(store.getState().checkoutDetails.deliveryAddress.city === 'Bengaluru', 'Billing changed delivery.');
  passed('Independent delivery/billing and Same as delivery preserve selections');

  const email = control(contact, 'email');
  email.focus();
  change(contact, 'email', 'invalid');
  assert(email.getAttribute('aria-invalid') === 'false', 'Untouched email must not show errors.');
  email.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  assert(email.getAttribute('aria-invalid') === 'true', 'Blur must validate email.');
  assert(
    getComputedStyle(email).borderTopColor
    === getComputedStyle(contact.querySelector('[data-field-id="email"] .generic-form-error')).color,
    'Invalid email must have the existing red error border.',
  );
  assert(email.getAttribute('aria-describedby')?.includes('-error'), 'Error must be associated with email.');
  change(contact, 'email', 'test@example.test');
  assert(email.getAttribute('aria-invalid') === 'false', 'Correction must clear error immediately.');
  const invalid = validateContactInformation(contact);
  assert(!invalid.valid && document.activeElement === control(contact, 'firstName'), 'Proceed must focus first invalid field.');
  change(contact, 'firstName', 'Mary Jane');
  change(contact, 'lastName', 'de la Cruz');
  const dialError = contact.querySelector('[data-field-id="dialCountry"] .generic-form-error');
  const mobileError = contact.querySelector('[data-field-id="mobile"] .generic-form-error');
  assert(!dialError.hidden && !mobileError.hidden, 'Each phone control needs its own error.');
  assert(dialError.parentElement.dataset.fieldId === 'dialCountry'
    && mobileError.parentElement.dataset.fieldId === 'mobile', 'Phone errors must stay in their field wrappers.');
  assert(dialError.textContent.length <= 25, 'Country-code error must remain concise.');
  change(contact, 'dialCountry', 'IN');
  change(contact, 'mobile', '9876543210');
  assert(validateContactInformation(contact).valid, 'Existing phone validation changed.');
  const savedContact = JSON.parse(memory.get('product-discovery.checkout-draft.v3.dummyjson')).contact.values;
  assert(savedContact.fullName === 'Unsplit Legacy Name' && savedContact.firstName === 'Mary Jane'
    && savedContact.lastName === 'de la Cruz', 'Draft writes must preserve both new fields and original legacy name.');
  assert(store.associateOrderDraft('stage3_fixture'), 'Fixture draft association failed.');
  assert(
    store.getConfirmedContactDetails('stage3_fixture').fullName === 'Mary Jane de la Cruz',
    'Confirmation must derive a compatible name from new fields.',
  );
  contact.querySelector('.contact-information-dial-flag').dispatchEvent(new Event('error'));
  assert(contact.querySelector('.contact-information-dial-fallback').textContent === 'IN', 'Flag fallback must identify country.');
  passed('Blur/proceed validation, immediate correction, focus, phone rules and accessible flag fallback');

  const app = store.getState();
  const details = validateCheckoutDetails({
    contactSchema: store.getContactSchema(),
    addressSchema: store.getDeliveryAddressSchema(),
    billingSchema: store.getDeliveryAddressSchema('billing'),
    billingRequired: true,
    contactValues: app.checkoutDetails.contact,
    addressValues: app.checkoutDetails.deliveryAddress,
    billingValues: app.checkoutDetails.billingAddress,
    shippingMethodId: 'standard',
    couponStatus: 'none',
    order: {
      reasons: [], merchandiseEligible: true, calculationValid: true, persistenceReady: true,
    },
  });
  assert(details.valid, 'Checkout/Payment details eligibility changed.');
  passed('Combined Checkout/Payment validation and both postal rules');

  const shipping = document.createElement('div');
  shipping.className = 'shipping-method';
  shipping.innerHTML = '<div><div>Heading</div><div>Shipping</div></div><div><div>Description</div><div>Delivery</div></div><div><div>Schema version</div><div>1</div></div><div><div>Methods</div><div><a href="/data/forms/shipping-presentation.json">Methods</a></div></div>';
  const entry = createPaymentEntry({
    source: 'dummyjson',
    document,
    state: {
      initializeCheckoutDraft() {},
      initializeContactDetails() {},
      initializeDeliveryAddressDetails() {},
      releaseContactDetails() {},
      releaseDeliveryAddressDetails() {},
      getState: () => ({
        checkoutDetails: {
          deliveryAddress: {
            ...saved, country: 'IN', state: 'IN-MH', city: 'IN-MH-PNQ', postalCode: '411001',
          },
        },
      }),
    },
    fetchImpl: async () => new Response(`<html><head><meta name="custom-meta-key" content="product-source"><meta name="custom-meta-value" content="dummyjson"></head><body><main>${authored('contact-information').outerHTML}${authored('delivery-address', 'delivery').outerHTML}${shipping.outerHTML}</main></body></html>`),
    loadFields: async (url) => (url.includes('contact') ? store.getContactSchema() : store.getDeliveryAddressSchema()),
    loadShipping: async () => undefined,
  });
  await entry.load();
  assert(entry.getStatus() === 'ready', 'Payment headless schemas must load geography.');
  assert(requests.some((url) => url.includes('state=Maharashtra')), 'Payment entry skipped geography fetch.');
  assert(validateAddressDetails({
    ...saved, country: 'IN', state: 'IN-MH', city: 'IN-MH-PNQ', postalCode: '411001',
  }, store.getDeliveryAddressSchema()).valid, 'Recovered payment address must validate.');
  entry.dispose();
  passed('Headless Payment entry loads and verifies recovered geographical selections');

  const summary = document.createElement('div');
  summary.className = 'order-summary';
  fixture.append(shipping, summary);
  const currencyService = createCurrencyService();
  const quote = await currencyService.getRate('USD', 'USD');
  const checkedApp = {
    ...store.getState(),
    status: 'ready',
    products: [{
      id: 'fixture-item', name: 'Fixture item', price: 100, sourceCurrency: 'USD', stock: 10,
    }],
    cart: [{ productId: 'fixture-item', quantity: 1 }],
    catalogueRefresh: { status: 'ready' },
    commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
    checkout: { ...store.getState().checkout, persistence: { readStatus: 'empty', writeStatus: 'idle' } },
  };
  const destinations = [];
  const checkoutState = {
    getState: () => checkedApp,
    getContactSchema: store.getContactSchema,
    getDeliveryAddressSchema: store.getDeliveryAddressSchema,
    initializeCheckoutDraft() {},
    initializeCheckoutPreferences() {},
    refreshProducts: async () => undefined,
    subscribe(callback) { callback(); return () => {}; },
  };
  const lifecycle = {
    head: document.head,
    body: fixture,
    location: { href: new URL('/checkout', window.location.href).href },
    querySelectorAll: document.querySelectorAll.bind(document),
    querySelector: document.querySelector.bind(document),
    addEventListener: document.addEventListener.bind(document),
    removeEventListener: document.removeEventListener.bind(document),
    get activeElement() { return document.activeElement; },
    defaultView: {
      MutationObserver: window.MutationObserver,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      location: { assign: (url) => destinations.push(url) },
    },
  };
  const context = createOrderContext({
    state: checkoutState,
    currencyService,
    lifecycle,
    route: readCommerceRoute('/checkout', { count: 1, value: 'dummyjson' }),
    pricing: {
      getSnapshot: () => ({
        status: 'ready',
        quote,
        amounts: { 'fixture-item': currencyService.convertAmount(100, quote) },
      }),
      subscribe() { return () => {}; },
    },
  });
  const offContext = context.subscribe(() => {});
  const registrations = [
    [contact, 'contact'], [delivery, 'address'], [shipping, 'shipping'], [summary, 'summary'],
  ].map(([block, role]) => context.registerSection(block, role));
  registrations.forEach((registration) => registration.update('ready'));
  assert(await context.proceedToPayment(), 'Valid new-name checkout must proceed to Payment.');
  assert(destinations[0] === '/payment', 'Checkout must retain the existing Payment destination.');
  checkedApp.checkoutDetails = {
    ...checkedApp.checkoutDetails,
    contact: { ...checkedApp.checkoutDetails.contact, lastName: '' },
  };
  assert(
    !await context.proceedToPayment() && destinations.length === 1,
    'Missing last name must block Checkout-to-Payment navigation.',
  );
  registrations.forEach((registration) => registration.dispose());
  offContext();
  shipping.remove();
  summary.remove();
  passed('Order Context navigates new-name checkout to /payment and blocks incomplete names');

  await document.fonts.ready;
  for (const width of [320, 768, 1024]) {
    fixture.style.width = `${width}px`;
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
    assert([...fixture.querySelectorAll('.contact-information-content, .delivery-address-content')]
      .every((node) => node.scrollWidth <= node.clientWidth + 1), `Form overflow at ${width}px.`);
    const first = control(contact, 'firstName').getBoundingClientRect();
    const last = control(contact, 'lastName').getBoundingClientRect();
    const emailBox = control(contact, 'email').getBoundingClientRect();
    const dialBox = control(contact, 'dialCountry').getBoundingClientRect();
    const mobileBox = control(contact, 'mobile').getBoundingClientRect();
    assert(Math.abs(dialBox.top - mobileBox.top) < 1, 'Phone controls must stay together.');
    assert(
      [last, emailBox, dialBox, mobileBox].every((box) => Math.abs(box.height - first.height) < 1),
      `Control heights must match at ${width}px.`,
    );
    if (width >= 768) {
      assert(
        Math.abs(first.top - last.top) < 1 && Math.abs(first.width - last.width) < 1,
        `Names must share equal columns at ${width}px.`,
      );
      assert(Math.abs(emailBox.top - mobileBox.top) < 1, 'Email and phone must share a row.');
      assert(Math.abs(emailBox.width - (mobileBox.right - dialBox.left)) < 1, 'Email and phone group widths must match.');
    } else assert(last.top > first.top && emailBox.top > last.top, 'Small-screen fields must stack.');
    change(contact, 'mobile', '');
    change(contact, 'dialCountry', '');
    assert(Math.abs(dialError.getBoundingClientRect().left - dialBox.left) < 1, 'Country error must align with selector.');
    assert(Math.abs(mobileError.getBoundingClientRect().left - mobileBox.left) < 1, 'Mobile error must align with input.');
    assert(
      mobileError.getBoundingClientRect().top - control(contact, 'mobile').getBoundingClientRect().bottom <= 6,
      'Phone errors must be close to their corresponding controls.',
    );
    change(contact, 'dialCountry', 'IN');
    change(contact, 'mobile', '9876543210');
    for (const block of [delivery, billing]) {
      const postal = control(block, 'postalCode');
      const { value } = postal;
      change(block, 'postalCode', 'invalid');
      validateDeliveryAddress(block);
      const error = block.querySelector('[data-field-id="postalCode"] .generic-form-error');
      const inputBox = postal.getBoundingClientRect();
      const errorBox = error.getBoundingClientRect();
      assert(
        !error.hidden && Math.abs(errorBox.left - inputBox.left) < 1
        && errorBox.top - inputBox.bottom >= 3.9 && errorBox.top - inputBox.bottom <= 6.1,
        `Delivery and Billing errors must appear immediately below their corresponding control: ${errorBox.top - inputBox.bottom}px at ${width}px.`,
      );
      change(block, 'postalCode', value);
      assert(error.hidden, 'Correcting a postal code must clear its error immediately.');
    }
  }
  assert(!fixture.textContent.includes('Select a country first.')
    && !fixture.textContent.includes('Select a state first.'), 'Prerequisite instructional messages must not return.');
  passed('Desktop/tablet/mobile: equal rows, consistent heights, separate aligned phone errors, no overflow');
  window.fetch = nativeFetch;
  results.textContent += '\nFocused checks complete.';
}

run().catch((error) => {
  results.textContent = `${lines.join('\n')}\nFAIL ${error.message}`;
});
