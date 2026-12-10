import * as store from '../state/app-state.js';
import readProductSource from '../config/product-source.js';
import createCurrencyService from '../services/currency-service.js';
import { getDiscoveryPricing, registerCommerceLifecycle } from './product-discovery-context.js';
import { readCommerceRoute, buildCommerceUrl } from './product-navigation.js';
import { selectOrder } from '../selectors/order-selectors.js';
import validateCheckout from '../checkout/validation.js';
import { selectPayment, selectPaymentReview } from '../selectors/payment-selectors.js';
import { PaymentServiceError } from '../services/payment-service.js';

const contexts = new WeakMap();
const sectionSelectors = {
  contact: '.contact-information',
  address: '.delivery-address',
  shipping: '.shipping-method',
  summary: '.order-summary',
};
const requiredSelector = Object.values(sectionSelectors).join(',');

export function resolveCommerceRoute(doc) {
  const metadata = readProductSource(doc);
  const route = readCommerceRoute(doc.location.href, metadata);
  if (route.status !== 'selected') return route;
  try {
    return readCommerceRoute(doc.location.href, metadata, store.resolveProductSourceSelection());
  } catch {
    return Object.freeze({
      status: 'invalid',
      step: null,
      source: null,
      message: 'The commerce catalogue source is unavailable.',
    });
  }
}

export function createOrderContext({
  state = store, pricing, route, lifecycle,
  currencyService = createCurrencyService(),
}) {
  const listeners = new Set();
  let offState;
  let offPricing;
  let offLifecycle;
  let active = false;
  let snapshot;
  let observer;
  let attempted = false;
  let previousInputs;
  let validatedInputs;
  let checking = false;
  let navigationRequest;
  let navigationMessage = '';
  let paymentActive = false;
  let paymentRequest;
  let paymentInputs;
  let paymentController;
  const registrations = new Map();
  const checkoutRoute = route.status === 'selected' && route.step === 'checkout';
  const calculationAvailable = route.status === 'selected' && (route.implemented || checkoutRoute);
  function authoredSections() {
    return Object.fromEntries(Object.entries(sectionSelectors).map(([role, selector]) => [
      role, [...(lifecycle?.querySelectorAll(`main ${selector}`) ?? [])],
    ]));
  }
  function validationInputs(app, price) {
    return [app.checkoutDetails.contact, app.checkoutDetails.deliveryAddress,
      state.getContactSchema(), state.getDeliveryAddressSchema(), app.cart, app.products,
      app.catalogueRefresh, app.commercePersistence, app.checkout, price,
      ...Object.entries(authoredSections()).flatMap(([role, elements]) => [
        role, elements.length, ...elements.flatMap((element) => [
          element, registrations.get(element), registrations.get(element)?.status,
        ]),
      ])];
  }
  function sameInputs(first, second) {
    return first?.length === second.length
      && first.every((value, index) => value === second[index]);
  }
  function sectionStatuses(authored) {
    return Object.fromEntries(Object.entries(authored).map(([role, elements]) => {
      const entry = registrations.get(elements[0]);
      let status = 'missing';
      if (elements.length > 1) status = 'duplicate';
      else if (elements.length === 1) status = entry?.role === role ? entry.status : 'loading';
      return [role, status];
    }));
  }
  function getSnapshot() {
    const app = state.getState();
    if (!calculationAvailable) {
      return Object.freeze({
        route, appState: app, pricing: null, order: null,
      });
    }
    const price = pricing.getSnapshot();
    const order = selectOrder(app, price, app.checkout, currencyService);
    return Object.freeze({
      route,
      appState: app,
      pricing: price,
      order,
      checking,
      navigationMessage,
      cartCompleted: checkoutRoute && order.canProceed,
      ...(app.payment ? { payment: selectPayment(app.payment, route.source, Date.now()) } : {}),
      ...(checkoutRoute ? {
        checkout: validateCheckout({
          contactSchema: state.getContactSchema(),
          addressSchema: state.getDeliveryAddressSchema(),
          contactValues: app.checkoutDetails.contact,
          addressValues: app.checkoutDetails.deliveryAddress,
          shippingMethodId: app.checkout.shippingMethodId,
          sections: sectionStatuses(authoredSections()),
          order,
          couponStatus: app.checkout.coupon.status,
        }),
        attempted,
        validationStatus: attempted && !sameInputs(validatedInputs, validationInputs(app, price))
          ? 'stale' : 'current',
      } : {}),
    });
  }
  function update() {
    if (!active) return;
    let app = state.getState();
    if (app.status === 'ready') { state.initializeCheckoutPreferences(); app = state.getState(); }
    const price = pricing.getSnapshot();
    const sections = checkoutRoute ? authoredSections() : {};
    const inputs = [app, price, attempted, validatedInputs, checking, navigationMessage,
      ...(checkoutRoute ? [state.getContactSchema(), state.getDeliveryAddressSchema()] : []),
      ...Object.entries(sections).flatMap(([role, elements]) => [
        role, elements.length, ...elements.flatMap((element) => [
          element, registrations.get(element)?.status,
        ]),
      ]),
    ];
    if (previousInputs?.length === inputs.length
      && inputs.every((value, index) => value === previousInputs[index])) return;
    previousInputs = inputs;
    snapshot = getSnapshot();
    [...listeners].forEach((listener) => {
      try { return listener(snapshot); } catch { return undefined; }
    });
  }
  function resume(event) {
    const returning = event.type === 'pageshow' ? event.persisted : lifecycle.visibilityState === 'visible';
    if (!returning) return;
    if (state.getState().status === 'ready') state.initializeCheckoutPreferences(true);
    if (checkoutRoute) {
      state.initializeCheckoutDraft();
      state.resumeCommerce();
      state.refreshProducts().catch(() => {});
    }
    if (paymentActive) {
      paymentInputs = null;
      state.invalidatePaymentReview();
      state.initializePayment().catch(() => {});
    }
  }
  function subscribe(listener) {
    if (!calculationAvailable) {
      listener(getSnapshot());
      return () => {};
    }
    let notified = false;
    const notify = (value) => { notified = true; listener(value); };
    listeners.add(notify);
    if (!active) {
      active = true;
      if (checkoutRoute) state.initializeCheckoutDraft?.();
      offPricing = pricing.subscribe(update);
      offState = state.subscribe(update);
      if (calculationAvailable) {
        if (lifecycle) {
          if (!checkoutRoute) offLifecycle = registerCommerceLifecycle(lifecycle);
          else {
            lifecycle.addEventListener('visibilitychange', resume);
            observer = new lifecycle.defaultView.MutationObserver((records) => {
              const nodes = records.flatMap(({ addedNodes, removedNodes }) => [
                ...addedNodes, ...removedNodes,
              ]);
              const structural = nodes.some((node) => node.nodeType === 1
                && (node.matches(requiredSelector) || node.querySelector(requiredSelector)));
              if (structural) update();
            });
            observer.observe(lifecycle.body, { childList: true, subtree: true });
          }
          lifecycle.defaultView.addEventListener('pageshow', resume);
        }
        state.refreshProducts().catch(() => {});
      }
    }
    update();
    if (!notified) {
      try { notify(snapshot ?? getSnapshot()); } catch { notified = true; }
    }
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      listeners.delete(notify);
      if (listeners.size) return;
      active = false;
      paymentActive = false;
      paymentInputs = null;
      paymentController?.abort();
      offState?.();
      offPricing?.();
      offLifecycle?.();
      observer?.disconnect();
      lifecycle?.removeEventListener('visibilitychange', resume);
      lifecycle?.defaultView.removeEventListener('pageshow', resume);
      previousInputs = null;
    };
  }
  function registerSection(element, role, handlers = {}) {
    if (!checkoutRoute || !element.closest('main')) return { update() {}, dispose() {} };
    const entry = { role, status: 'loading', handlers };
    registrations.set(element, entry);
    update();
    return {
      update(status) {
        if (registrations.get(element) !== entry || entry.status === status) return;
        entry.status = status;
        update();
      },
      dispose() {
        if (registrations.get(element) !== entry) return;
        if (element.isConnected) registrations.set(element, { role, status: 'detached', handlers: {} });
        else registrations.delete(element);
        update();
      },
    };
  }
  function attemptValidation() {
    if (!checkoutRoute) return null;
    attempted = true;
    validatedInputs = validationInputs(state.getState(), pricing.getSnapshot());
    const result = getSnapshot().checkout;
    const authored = authoredSections();
    Object.entries(authored).forEach(([role, elements]) => {
      elements.forEach((element) => {
        registrations.get(element)?.handlers.reveal?.(result.sections[role].errors);
      });
    });
    update();
    const elements = [...(lifecycle.querySelector('main')?.querySelectorAll(requiredSelector) ?? [])];
    const focused = elements.some((element) => {
      const selectors = Object.entries(sectionSelectors);
      const [role] = selectors.find(([, selector]) => element.matches(selector));
      if (result.sections[role].valid) return false;
      const entry = registrations.get(element);
      if (entry?.handlers.focus?.(result.sections[role].errors)) return true;
      const target = element.querySelector('h2') ?? element;
      target.tabIndex = -1;
      target.focus();
      return lifecycle.activeElement === target;
    });
    if (!result.validationReady && !focused) {
      const target = lifecycle.querySelector('.order-summary-content') ?? lifecycle.querySelector('main');
      if (target) { target.tabIndex = -1; target.focus(); }
    }
    return result;
  }
  function reviewedOrder(value) {
    const { order } = value;
    return JSON.stringify({
      lines: order.cart.lines.map((line) => [line.productId, line.quantity, line.product?.price]),
      payable: order.display?.total,
    });
  }
  function settledChecks() {
    const pending = () => ['idle', 'loading'].includes(pricing.getSnapshot().status)
      || state.getState().checkout.coupon.status === 'pending';
    if (!pending()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let done = false;
      let offApp = () => {};
      let offPrice = () => {};
      let timer;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        offApp(); offPrice();
        if (error) reject(error);
        else resolve();
      };
      timer = setTimeout(() => finish(new Error('Verification timed out.')), 15000);
      const changed = () => { if (!pending()) finish(); };
      offApp = state.subscribe(changed);
      if (done) { offApp(); return; }
      offPrice = pricing.subscribe(changed);
      if (done) offPrice();
      changed();
    });
  }
  async function checkCart() {
    const before = getSnapshot();
    if (route.step !== 'cart' || !before.order?.canProceed) return false;
    checking = true;
    navigationMessage = 'Checking your cart...';
    update();
    try {
      await state.refreshProducts();
      pricing.refresh?.();
      const { coupon } = state.getState().checkout;
      if (coupon.code && ['idle', 'pending'].includes(coupon.status)) {
        await state.applyCoupon(coupon.code);
      }
      await settledChecks();
      const after = getSnapshot();
      if (lifecycle?.documentElement) {
        const current = resolveCommerceRoute(lifecycle);
        if (!active || current.status !== 'selected' || current.source !== route.source
          || current.step !== 'cart') return false;
      }
      if (!after.order.canProceed) {
        navigationMessage = 'Your cart could not be verified. Review the issues below and retry.';
        return false;
      }
      if (reviewedOrder(before) !== reviewedOrder(after)) {
        navigationMessage = 'Prices updated. Review your order, then proceed to Checkout again.';
        return false;
      }
      lifecycle.defaultView.location.assign(buildCommerceUrl('checkout', route.source));
      return true;
    } catch {
      navigationMessage = 'Your cart could not be verified. Retry checking current prices and stock.';
      return false;
    } finally { checking = false; update(); }
  }
  function proceedToCheckout() {
    if (navigationRequest) return navigationRequest;
    navigationRequest = checkCart().finally(() => { navigationRequest = null; });
    return navigationRequest;
  }
  function requirePayment() {
    if (!active || !checkoutRoute) throw new PaymentServiceError('PAYMENT_DISABLED');
    if (lifecycle?.documentElement) {
      const current = resolveCommerceRoute(lifecycle);
      if (current.status !== 'selected' || current.source !== route.source || current.step !== 'checkout') {
        throw new PaymentServiceError('SOURCE_MISMATCH');
      }
    }
  }
  function initializePayment(service) {
    requirePayment();
    paymentController ??= new AbortController();
    if (paymentController.signal.aborted) paymentController = new AbortController();
    paymentActive = true;
    paymentInputs = null;
    state.invalidatePaymentReview();
    return state.initializePayment(service);
  }
  function paymentReview() {
    const current = getSnapshot();
    return selectPaymentReview(
      current.appState.payment.quote,
      current.order,
      route.source,
      current.appState.payment.activeCheckoutId,
      Date.now(),
    );
  }
  async function prepareReview() {
    requirePayment();
    if (!paymentActive) throw new PaymentServiceError('SESSION_REQUIRED');
    paymentInputs = null;
    state.invalidatePaymentReview();
    if (!attemptValidation()?.validationReady) throw new PaymentServiceError('CHECKOUT_INVALID');
    const before = reviewedOrder(getSnapshot());
    await state.refreshProducts();
    pricing.refresh?.();
    const { coupon } = state.getState().checkout;
    if (coupon.code && ['idle', 'pending'].includes(coupon.status)) await state.applyCoupon(coupon.code);
    await settledChecks();
    requirePayment();
    if (!attemptValidation()?.validationReady) throw new PaymentServiceError('CHECKOUT_INVALID');
    if (before !== reviewedOrder(getSnapshot())) throw new PaymentServiceError('REVIEW_REQUIRED');
    const app = state.getState();
    const inputs = validationInputs(app, pricing.getSnapshot());
    await state.executePayment('quote', {
      checkoutId: app.payment.activeCheckoutId,
      source: route.source,
      items: app.cart.map(({ productId, quantity }) => ({ productId, quantity })),
      shippingMethodId: app.checkout.shippingMethodId,
      couponCode: app.checkout.appliedCoupon?.definition.code ?? null,
    }, { signal: paymentController.signal });
    requirePayment();
    if (!sameInputs(inputs, validationInputs(state.getState(), pricing.getSnapshot()))) {
      throw new PaymentServiceError('REVIEW_REQUIRED');
    }
    const review = paymentReview();
    if (!review.matches) throw new PaymentServiceError(review.reason);
    paymentInputs = inputs;
    state.reviewPaymentQuote(JSON.stringify({
      source: route.source,
      order: reviewedOrder(getSnapshot()),
      shippingMethodId: app.checkout.shippingMethodId,
      couponCode: app.checkout.appliedCoupon?.definition.code ?? null,
    }));
    return review;
  }
  function preparePaymentReview() {
    if (paymentRequest) return paymentRequest;
    paymentRequest = prepareReview().finally(() => { paymentRequest = null; });
    return paymentRequest;
  }
  function acceptPaymentReview(quoteId) {
    requirePayment();
    const app = state.getState();
    const { review } = app.payment;
    if (!review || quoteId !== review.quoteId || !paymentReview().matches
      || !sameInputs(paymentInputs, validationInputs(app, pricing.getSnapshot()))
      || !getSnapshot().checkout.validationReady) {
      state.invalidatePaymentReview();
      throw new PaymentServiceError('REVIEW_REQUIRED');
    }
    return state.reviewPaymentQuote(review.fingerprint, true);
  }
  function executePayment(operation, input, options = {}) {
    requirePayment();
    if (!paymentActive) return Promise.reject(new PaymentServiceError('SESSION_REQUIRED'));
    if (['createAttempt', 'resumeAttempt', 'createCheckout'].includes(operation)
      && selectPayment(state.getState().payment, route.source, Date.now()).otherSourceUnresolved) {
      return Promise.reject(new PaymentServiceError('RECOVERY_REQUIRED'));
    }
    if (['createAttempt', 'resumeAttempt'].includes(operation)) {
      const app = state.getState();
      if (!app.payment.review?.accepted) return Promise.reject(new PaymentServiceError('REVIEW_REQUIRED'));
      acceptPaymentReview(input.quoteId);
      if (operation === 'resumeAttempt') {
        const previous = app.payment.attempts[input.attemptId];
        if (!previous || previous.source !== route.source
          || previous.checkoutId !== app.payment.activeCheckoutId) {
          return Promise.reject(new PaymentServiceError('SOURCE_MISMATCH'));
        }
      }
    }
    const signal = options.signal ?? paymentController.signal;
    return state.executePayment(operation, input, { ...options, signal });
  }
  return {
    subscribe,
    getSnapshot,
    registerSection,
    attemptValidation,
    proceedToCheckout,
    initializePayment,
    preparePaymentReview,
    acceptPaymentReview,
    executePayment,
  };
}

export default function getOrderContext(doc = document) {
  if (!contexts.has(doc)) {
    contexts.set(doc, createOrderContext({
      pricing: getDiscoveryPricing(doc), route: resolveCommerceRoute(doc), lifecycle: doc,
    }));
  }
  return contexts.get(doc);
}

export function registerCheckoutSection(element, role, handlers) {
  const doc = element.ownerDocument;
  const route = readCommerceRoute(doc.location.href, readProductSource(doc));
  if (route.status !== 'selected' || route.step !== 'checkout') return { update() {}, dispose() {} };
  return getOrderContext(doc).registerSection(element, role, handlers);
}
