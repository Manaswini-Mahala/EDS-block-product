const parameters = new URLSearchParams(window.location.search);
const source = parameters.get('source') || 'local';
const id = source === 'local' ? 'commerce-item' : '1';
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

function assert(value, message) {
  if (!value) throw new Error(message);
}

function equal(actual, expected) {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
  );
}

async function fixture() {
  const frame = document.createElement('iframe');
  frame.title = 'Isolated commerce integration';
  frame.style.cssText = 'width:1100px;height:900px';
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  frame.src = `./product-listing.html?fixture&source=${source}`;
  document.body.append(frame);
  await loaded;
  const result = await frame.contentWindow.setupListing([{
    id, name: 'Commerce Item', price: 100, stock: 10, availability: true,
  }]);
  const shell = await result.mountCart({ shell: true });
  await tick();
  return {
    ...result, ...shell, frame, doc: frame.contentDocument, win: frame.contentWindow,
  };
}

const tests = [
  ['cart facts update independent Header, Cart and Summary once and retain lifecycle', async (result) => {
    const {
      store, cart, header, summary, events, win,
    } = result;
    const facts = [];
    const off = events.applicationEvents.subscribe(
      events.APPLICATION_EVENTS.CART_CHANGED,
      (value) => { facts.push(value); },
    );
    equal(header.querySelector('.nav-cart-count').textContent, '0');
    store.addToCart(id, 1);
    equal(store.getState().cart[0].quantity, 1);
    await tick();
    equal(facts.length, 1);
    equal(header.querySelector('.nav-cart-count').textContent, '1');
    equal(cart.querySelector('.shopping-cart-quantity').value, '1');
    assert(summary.textContent.includes('Subtotal (1 items)'), 'Summary uses committed projection');
    const mutations = [[], [], []];
    const targets = [header.querySelector('.nav-cart'), cart, summary.querySelector('.order-summary-content')];
    const observers = targets.map((target, index) => {
      const observer = new win.MutationObserver((values) => mutations[index].push(...values));
      observer.observe(target, {
        attributes: true, attributeFilter: [index === 0 ? 'aria-label' : 'aria-busy'],
      });
      return observer;
    });
    result.redecorateCart();
    await result.redecorateSummary();
    mutations.forEach((values) => { values.length = 0; });
    await tick();
    mutations.forEach((values) => { values.length = 0; });
    store.setCartQuantity(id, 2);
    equal(cart.querySelector('.shopping-cart-quantity').value, '1');
    equal(result.orderContext(result.doc).getSnapshot().order.calculation.itemCount, 2);
    await tick();
    equal(facts.length, 2);
    equal(facts[1].source, source);
    equal(mutations.map((values) => values.length), [1, 1, 1]);
    equal(header.querySelector('.nav-cart-count').textContent, '2');
    store.setCartQuantity(id, 2);
    try { store.setCartQuantity(id, 0); } catch { /* Expected invalid quantity. */ }
    await tick();
    equal(facts.length, 2);
    const increase = cart.querySelector('.shopping-cart-increase');
    Array.from({ length: 5 }).forEach(() => increase.click());
    await tick();
    equal(store.getState().cart[0].quantity, 3);
    equal(header.querySelector('.nav-cart-count').textContent, '3');
    equal(facts.length, 3);
    const save = cart.querySelector('.shopping-cart-save');
    save.focus();
    save.click();
    await tick();
    equal(store.getState().cart.length, 0);
    equal(header.querySelector('.nav-cart-count').textContent, '0');
    assert(
      result.doc.activeElement === cart.querySelector('.shopping-cart-saved-heading'),
      'Save restores focus after named rendering',
    );
    cart.querySelector('.shopping-cart-restore').click();
    await tick();
    equal(store.getState().cart[0].quantity, 1);
    const detached = cart.textContent;
    cart.remove();
    summary.remove();
    header.remove();
    await tick();
    store.setCartQuantity(id, 3);
    await tick();
    equal(cart.textContent, detached);
    observers.forEach((observer) => observer.disconnect());
    off();
    equal(result.errors, []);
  }],
  ['shipping and payment named projections preserve live decisions and initial rendering', async (result) => {
    const { store, events } = result;
    const presentation = await (await fetch('./fixtures/shipping-da-presentation.json')).json();
    const { shipping, redecorate } = await result.mountShipping(presentation);
    await tick();
    const seen = [];
    const context = result.orderContext(result.doc);
    const names = [
      events.APPLICATION_EVENTS.SHIPPING_CHANGED, events.APPLICATION_EVENTS.PAYMENT_STATE_CHANGED,
    ];
    const off = context.subscribeView((value) => seen.push({
      shipping: value.appState.checkout.shippingMethodId,
      payment: value.appState.payment.status,
    }), names);
    equal(seen.length, 1);
    const facts = [];
    const cleanups = names
      .map((name) => events.applicationEvents.subscribe(name, (payload) => facts.push(payload)));
    redecorate();
    store.setShippingMethod('express');
    equal(context.getSnapshot().order.calculation.shipping.id, 'express');
    await tick();
    equal(facts.length, 1);
    equal(shipping.querySelector('input:checked').value, 'express');
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const { session } = await import('./auth-fixtures.mjs');
    result.authState.setIdentity('authenticated', 'login', session(Date.now()));
    const request = store.submitPayment({
      source,
      items: [{ productId: id, quantity: 1 }],
      shippingMethodId: 'express',
      couponCode: null,
      expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 10000 },
      payment: { method: 'card', outcome: 'failure' },
    }, '11111111-1111-4111-8111-111111111111', {
      service: {
        async submitOrder(input, submissionId) {
          await pending;
          return {
            submissionId, status: 'failed', orderId: null, order: null,
          };
        },
      },
    });
    equal(context.getSnapshot().payment.status, 'processing');
    await tick();
    equal(seen.at(-1).payment, 'processing');
    release();
    await request;
    await tick();
    equal(seen.at(-1).payment, 'failed');
    equal(facts.map((value) => value.status || value.methodId), ['express', 'processing', 'failed']);
    cleanups.forEach((cleanup) => cleanup());
    off();
  }],
  ['PDP Header retains source, BFCache and independent named-subscription lifecycle', async (result) => {
    result.header.remove();
    await tick();
    result.win.history.replaceState({}, '', `/product?productId=${id}&source=${source}`);
    const { header, redecorate } = await result.mountHeader();
    await tick();
    equal(header.querySelector('.nav-cart-count').textContent, '0');
    await redecorate();
    await redecorate();
    equal(header.querySelectorAll('.nav-cart').length, 1);
    const changes = [];
    const observer = new result.win.MutationObserver((values) => changes.push(...values));
    observer.observe(header.querySelector('.nav-cart'), {
      attributes: true, attributeFilter: ['aria-label'],
    });
    result.store.addToCart(id, 1);
    await tick();
    equal(header.querySelector('.nav-cart-count').textContent, '1');
    equal(header.querySelector('.nav-cart').getAttribute('href'), source === 'local' ? '/local/cart' : '/cart');
    equal(changes.length, 1);
    result.win.dispatchEvent(new result.win.PageTransitionEvent('pagehide', { persisted: true }));
    result.win.dispatchEvent(new result.win.PageTransitionEvent('pageshow', { persisted: true }));
    await tick();
    changes.length = 0;
    result.store.setCartQuantity(id, 2);
    await tick();
    equal(header.querySelector('.nav-cart-count').textContent, '2');
    equal(changes.length, 1);
    header.remove();
    await tick();
    result.store.setCartQuantity(id, 3);
    await tick();
    equal(header.querySelector('.nav-cart-count').textContent, '2');
    observer.disconnect();
  }],
];

const summary = { passed: 0, failed: 0 };
const only = parameters.get('only');
const selected = only ? tests.filter(([name]) => name.includes(only)) : tests;
await selected.reduce(async (previous, [name, run]) => {
  await previous;
  let result;
  const row = document.createElement('li');
  try {
    result = await fixture();
    await run(result);
    summary.passed += 1;
    row.textContent = `PASS: ${name}`;
  } catch (error) {
    summary.failed += 1;
    row.textContent = `FAIL: ${name}: ${error.message}`;
  } finally { result?.frame.remove(); }
  document.getElementById('test-results').append(row);
}, Promise.resolve());
window.testResults = summary;
document.title = `${summary.passed} passed, ${summary.failed} failed`;
