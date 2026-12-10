import * as store from '../state/app-state.js';
import readProductSource from '../config/product-source.js';
import createCurrencyService from '../services/currency-service.js';
import { getDiscoveryPricing, registerCommerceLifecycle } from './product-discovery-context.js';
import { readCommerceRoute, buildCommerceUrl } from './product-navigation.js';
import { selectOrder } from '../selectors/order-selectors.js';
import validateCheckout, { validateCheckoutDetails } from '../checkout/validation.js';
import createPaymentEntry, { paymentDraftReady } from '../checkout/payment-entry.js';
import { selectPayment, selectPaymentReview } from '../selectors/payment-selectors.js';
import { PaymentServiceError } from '../services/payment-service.js';

const contexts = new WeakMap();
const sectionSelectors = {
  contact: '.contact-information',
  address: '.delivery-address:not([data-address-type="billing"])',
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
  let paymentEntryLoader;
  let entryRequest;
  const registrations = new Map();
  const checkoutRoute = route.status === 'selected' && route.step === 'checkout';
  const paymentRoute = route.status === 'selected' && route.implemented && route.step === 'payment';
  const confirmationRoute = route.status === 'selected' && route.implemented
    && route.step === 'order-confirmation';
  const calculationAvailable = route.status === 'selected' && (route.implemented || checkoutRoute);
  function authoredSections() {
    const selectors = paymentRoute
      ? { billing: '.delivery-address[data-address-type="billing"]' } : sectionSelectors;
    return Object.fromEntries(Object.entries(selectors).map(([role, selector]) => [
      role, [...(lifecycle?.querySelectorAll(`main ${selector}`) ?? [])],
    ]));
  }
  function validationInputs(app, price) {
    return [app.checkoutDetails.contact, app.checkoutDetails.deliveryAddress,
      app.checkoutDetails.billingAddress, app.checkoutDetails.billingSameAsDelivery,
      state.getDeliveryAddressSchema('billing'),
      state.getContactSchema(), state.getDeliveryAddressSchema(), app.cart, app.products,
      app.catalogueRefresh, app.commercePersistence, app.checkout, app.checkoutDraft, price,
      paymentEntryLoader?.getStatus(),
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
    if (!calculationAvailable || confirmationRoute) {
      return Object.freeze({
        route,
        appState: app,
        pricing: null,
        order: null,
        ...(app.payment ? { payment: selectPayment(app.payment, route.source, Date.now()) } : {}),
      });
    }
    const price = pricing.getSnapshot();
    const order = selectOrder(app, price, app.checkout, currencyService);
    const details = paymentRoute ? validateCheckoutDetails({
      billingRequired: true,
      billingSchema: state.getDeliveryAddressSchema('billing'),
      billingValues: app.checkoutDetails.billingSameAsDelivery
        ? app.checkoutDetails.deliveryAddress : app.checkoutDetails.billingAddress,
      contactSchema: state.getContactSchema(),
      addressSchema: state.getDeliveryAddressSchema(),
      contactValues: app.checkoutDetails.contact,
      addressValues: app.checkoutDetails.deliveryAddress,
      shippingMethodId: app.checkout.shippingMethodId,
      order,
      couponStatus: app.checkout.coupon.status,
    }) : null;
    const paymentReady = !!details?.valid && paymentEntryLoader?.getStatus() === 'ready'
      && sectionStatuses(authoredSections()).billing === 'ready'
      && paymentDraftReady(state, Date.now(), true);
    return Object.freeze({
      route,
      appState: app,
      pricing: price,
      order,
      checking,
      navigationMessage,
      cartCompleted: (checkoutRoute || paymentRoute) && order.canProceed,
      checkoutCompleted: paymentReady,
      ...((checkoutRoute || paymentRoute) ? {
        paymentEntry: {
          status: paymentEntryLoader?.getStatus() ?? 'idle',
          ready: paymentReady,
          details,
          draftReady: paymentDraftReady(state, Date.now(), paymentRoute),
        },
      } : {}),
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
    if (!confirmationRoute && app.status === 'ready') {
      state.initializeCheckoutPreferences(); app = state.getState();
    }
    const price = confirmationRoute ? null : pricing.getSnapshot();
    const sections = checkoutRoute || paymentRoute ? authoredSections() : {};
    const inputs = [app, price, attempted, validatedInputs, checking, navigationMessage,
      paymentEntryLoader?.getStatus(),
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
      try { return listener(snapshot); } catch (error) {
        console.warn('[Payment Debug] Reactive listener caught exception', {
          code: typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code)
            ? error.code : 'UNCLASSIFIED',
          typeError: error instanceof TypeError,
          paymentRoute,
        });
        return undefined;
      }
    });
  }
  function preparePaymentEntry() {
    if (!active || !paymentRoute || !lifecycle?.documentElement) {
      return Promise.reject(new PaymentServiceError('CHECKOUT_INVALID'));
    }
    if (entryRequest) return entryRequest;
    paymentEntryLoader ??= createPaymentEntry({ state, document: lifecycle, source: route.source });
    entryRequest = paymentEntryLoader.load().then(() => {
      update();
      return getSnapshot().paymentEntry;
    }).finally(() => { entryRequest = null; update(); });
    update();
    return entryRequest;
  }
  function resume(event) {
    const returning = event.type === 'pageshow' ? event.persisted : lifecycle.visibilityState === 'visible';
    if (!returning) return;
    if (state.getState().status === 'ready') state.initializeCheckoutPreferences(true);
    if (checkoutRoute || paymentRoute) {
      state.initializeCheckoutDraft();
      state.resumeCommerce();
      state.refreshProducts().catch(() => {});
    }
    if (paymentRoute) preparePaymentEntry().catch(() => {});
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
      if (checkoutRoute || paymentRoute) state.initializeCheckoutDraft?.();
      if (!confirmationRoute) offPricing = pricing.subscribe(update);
      offState = state.subscribe(update);
      if (calculationAvailable && !confirmationRoute) {
        if (lifecycle) {
          if (!checkoutRoute && !paymentRoute) offLifecycle = registerCommerceLifecycle(lifecycle);
          else {
            lifecycle.addEventListener('visibilitychange', resume);
            if (checkoutRoute || paymentRoute) {
              observer = new lifecycle.defaultView.MutationObserver((records) => {
                const nodes = records.flatMap(({ addedNodes, removedNodes }) => [
                  ...addedNodes, ...removedNodes,
                ]);
                const structural = nodes.some((node) => node.nodeType === 1
                && (node.matches(requiredSelector) || node.querySelector(requiredSelector)));
                if (structural) update();
              });
            }
            observer?.observe(lifecycle.body, { childList: true, subtree: true });
          }
          lifecycle.defaultView.addEventListener('pageshow', resume);
        }
        if (!confirmationRoute) state.refreshProducts().catch(() => {});
        if (paymentRoute) preparePaymentEntry().catch(() => {});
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
      paymentEntryLoader?.dispose();
      paymentEntryLoader = null;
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
    if ((!checkoutRoute && !(paymentRoute && role === 'billing'))
      || !element.closest('main')) return { update() {}, dispose() {} };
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
  async function checkCheckout() {
    if (!active || !checkoutRoute || !attemptValidation()?.validationReady) return false;
    checking = true;
    navigationMessage = 'Checking checkout details...';
    update();
    const before = reviewedOrder(getSnapshot());
    try {
      state.initializeCheckoutDraft();
      await state.refreshProducts();
      pricing.refresh?.();
      const { coupon } = state.getState().checkout;
      if (coupon.code && ['idle', 'pending'].includes(coupon.status)) await state.applyCoupon(coupon.code);
      await settledChecks();
      const current = resolveCommerceRoute(lifecycle);
      if (!active || current.status !== 'selected' || current.source !== route.source
        || current.step !== 'checkout' || !attemptValidation()?.validationReady) return false;
      if (!paymentDraftReady(state)) {
        navigationMessage = 'Save valid checkout details before leaving. Additional required fields must support approved draft recovery.';
        return false;
      }
      if (before !== reviewedOrder(getSnapshot())) {
        navigationMessage = 'Prices updated. Review your order before continuing to Payment.';
        return false;
      }
      lifecycle.defaultView.location.assign(buildCommerceUrl('payment', route.source));
      return true;
    } catch {
      navigationMessage = 'Checkout could not be verified. Your details remain here; please retry.';
      return false;
    } finally { checking = false; update(); }
  }
  function proceedToPayment() {
    if (navigationRequest) return navigationRequest;
    navigationRequest = checkCheckout().finally(() => { navigationRequest = null; });
    return navigationRequest;
  }
  function requirePayment() {
    if (!active || (!checkoutRoute && !paymentRoute)) {
      console.warn('[Payment Debug] Payment guard rejected', {
        code: 'PAYMENT_DISABLED', active, checkoutRoute, paymentRoute,
      });
      throw new PaymentServiceError('PAYMENT_DISABLED');
    }
    if (lifecycle?.documentElement) {
      const current = resolveCommerceRoute(lifecycle);
      if (current.status !== 'selected' || current.source !== route.source || current.step !== route.step) {
        console.warn('[Payment Debug] Payment guard rejected', { code: 'SOURCE_MISMATCH' });
        throw new PaymentServiceError('SOURCE_MISMATCH');
      }
    }
  }
  function initializePayment(service) {
    console.warn('[Payment Debug] Session recovery start');
    requirePayment();
    paymentController ??= new AbortController();
    if (paymentController.signal.aborted) paymentController = new AbortController();
    paymentActive = true;
    paymentInputs = null;
    state.invalidatePaymentReview();
    return state.initializePayment(service).then((result) => {
      const { payment } = state.getState();
      console.warn('[Payment Debug] Session recovery result', {
        status: payment.session.status,
        hasActiveCheckout: !!payment.activeCheckoutId,
        recoveryRequired: !!payment.recoveryRequired,
      });
      return result;
    }).catch((error) => {
      console.warn('[Payment Debug] Session recovery failed', {
        code: typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code)
          ? error.code : 'UNCLASSIFIED',
      });
      throw error;
    });
  }
  function logPaymentValidation(stage) {
    const current = getSnapshot();
    const details = current.paymentEntry?.details;
    const contactInvalid = !details || !!Object.keys(details.errors.contact).length;
    const addressInvalid = !details || !!Object.keys(details.errors.address).length;
    const shippingInvalid = !details || !!Object.keys(details.errors.shipping).length;
    const reasons = [
      ...(!state.getContactSchema() ? ['CONTACT_CONFIGURATION_UNAVAILABLE'] : []),
      ...(!state.getDeliveryAddressSchema() ? ['ADDRESS_CONFIGURATION_UNAVAILABLE'] : []),
      ...(contactInvalid ? ['CONTACT_INVALID'] : []),
      ...(addressInvalid ? ['DELIVERY_ADDRESS_INVALID'] : []),
      ...(shippingInvalid ? ['SHIPPING_INVALID'] : []),
      ...(!current.appState.cart.length ? ['CART_EMPTY'] : []),
      ...(!current.order?.merchandiseEligible ? ['CART_INELIGIBLE'] : []),
      ...(!current.order?.calculationValid ? ['PRICING_UNAVAILABLE'] : []),
      ...(!current.order?.persistenceReady ? ['SELECTIONS_NOT_SAVED'] : []),
      ...(current.appState.checkout.coupon.status === 'pending' ? ['COUPON_PENDING'] : []),
      ...(!current.paymentEntry?.draftReady ? ['DRAFT_NOT_READY'] : []),
    ];
    console.warn('[Payment Debug] Checkout validation result', {
      stage,
      ready: !!current.paymentEntry?.ready,
      valid: !!details?.valid,
      contactValid: !contactInvalid,
      deliveryAddressValid: !addressInvalid,
      shippingValid: !shippingInvalid,
      cartEligible: !!current.order?.merchandiseEligible,
      calculationValid: !!current.order?.calculationValid,
      persistenceReady: !!current.order?.persistenceReady,
      reasons,
    });
  }
  function revealBillingErrors() {
    if (!paymentRoute || state.getState().checkoutDetails.billingSameAsDelivery) return;
    const errors = getSnapshot().paymentEntry.details.errors.billing;
    const elements = authoredSections().billing;
    elements.forEach((element) => registrations.get(element)?.handlers.reveal?.(errors));
    if (!Object.keys(errors).length) return;
    elements.some((element) => registrations.get(element)?.handlers.focus?.(errors));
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
    console.warn('[Payment Debug] Review preparation entered');
    requirePayment();
    const before = reviewedOrder(getSnapshot());
    paymentInputs = null;
    state.invalidatePaymentReview();
    console.warn('[Payment Debug] Local checkout validation start');
    if (paymentRoute) await preparePaymentEntry();
    logPaymentValidation('before-session');
    if (!(paymentRoute ? getSnapshot().paymentEntry.ready : attemptValidation()?.validationReady)
      && pricing.getSnapshot().status !== 'error') {
      console.warn('[Payment Debug] Review stopped before session', { code: 'CHECKOUT_INVALID' });
      revealBillingErrors();
      throw new PaymentServiceError('CHECKOUT_INVALID');
    }
    await initializePayment();
    console.warn('[Payment Debug] Product refresh start');
    await state.refreshProducts();
    console.warn('[Payment Debug] Product refresh completed; fresh pricing start');
    pricing.refresh?.({ refreshRates: true });
    const { coupon } = state.getState().checkout;
    if (coupon.code && ['idle', 'pending'].includes(coupon.status)) await state.applyCoupon(coupon.code);
    await settledChecks();
    console.warn('[Payment Debug] Fresh pricing result', {
      status: pricing.getSnapshot().status,
      couponPending: state.getState().checkout.coupon.status === 'pending',
    });
    requirePayment();
    if (pricing.getSnapshot().status !== 'ready') {
      console.warn('[Payment Debug] Review stopped after pricing', { code: 'FX_REFRESH_FAILED' });
      throw new PaymentServiceError('FX_REFRESH_FAILED');
    }
    state.initializeCheckoutDraft();
    if (!state.associateCheckoutDraft(state.getState().payment.activeCheckoutId)) {
      throw new PaymentServiceError('CHECKOUT_INVALID');
    }
    logPaymentValidation('after-fresh-pricing');
    if (!(paymentRoute ? getSnapshot().paymentEntry.ready : attemptValidation()?.validationReady)) {
      console.warn('[Payment Debug] Review stopped after validation', { code: 'CHECKOUT_INVALID' });
      revealBillingErrors();
      throw new PaymentServiceError('CHECKOUT_INVALID');
    }
    const pricesChanged = before !== reviewedOrder(getSnapshot());
    const app = state.getState();
    const inputs = validationInputs(app, pricing.getSnapshot());
    console.warn('[Payment Debug] Backend quote request start');
    await state.executePayment('quote', {
      checkoutId: app.payment.activeCheckoutId,
      source: route.source,
      items: app.cart.map(({ productId, quantity }) => ({ productId, quantity })),
      shippingMethodId: app.checkout.shippingMethodId,
      couponCode: app.checkout.appliedCoupon?.definition.code ?? null,
    }, { signal: paymentController.signal });
    console.warn('[Payment Debug] Backend quote request completed');
    requirePayment();
    if (!sameInputs(inputs, validationInputs(state.getState(), pricing.getSnapshot()))) {
      console.warn('[Payment Debug] Quote reconciliation stopped: inputs changed', {
        code: 'REVIEW_REQUIRED',
      });
      throw new PaymentServiceError('REVIEW_REQUIRED');
    }
    const review = paymentReview();
    console.warn('[Payment Debug] Backend quote reconciliation result', {
      matches: review.matches, reason: review.reason,
    });
    if (!review.matches) throw new PaymentServiceError(review.reason);
    paymentInputs = inputs;
    state.reviewPaymentQuote(JSON.stringify({
      source: route.source,
      order: reviewedOrder(getSnapshot()),
      shippingMethodId: app.checkout.shippingMethodId,
      couponCode: app.checkout.appliedCoupon?.definition.code ?? null,
    }));
    return { ...review, pricesChanged };
  }
  function preparePaymentReview() {
    if (paymentRequest) {
      console.warn('[Payment Debug] Review early return: existing preparation in flight');
      return paymentRequest;
    }
    paymentRequest = prepareReview().catch((error) => {
      console.warn('[Payment Debug] Review preparation caught exception', {
        code: typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code)
          ? error.code : 'UNCLASSIFIED',
        typeError: error instanceof TypeError,
      });
      throw error;
    }).finally(() => { paymentRequest = null; });
    return paymentRequest;
  }
  function acceptPaymentReview(quoteId) {
    requirePayment();
    const app = state.getState();
    const { review } = app.payment;
    if (!review || quoteId !== review.quoteId || !paymentReview().matches
      || !sameInputs(paymentInputs, validationInputs(app, pricing.getSnapshot()))
      || !(paymentRoute ? getSnapshot().paymentEntry.ready
        : getSnapshot().checkout.validationReady)) {
      state.invalidatePaymentReview();
      throw new PaymentServiceError('REVIEW_REQUIRED');
    }
    return state.reviewPaymentQuote(review.fingerprint, true);
  }
  async function replacePaymentCheckout({ acknowledged, operationId }) {
    requirePayment();
    const current = getSnapshot();
    const app = current.appState;
    const previous = app.payment.checkouts[app.payment.activeCheckoutId];
    if (acknowledged !== true || !previous?.replacementAvailable || previous.paymentBlocked
      || !current.paymentEntry?.ready || !paymentReview().matches
      || !sameInputs(paymentInputs, validationInputs(app, pricing.getSnapshot()))) {
      throw new PaymentServiceError('REPLACEMENT_BLOCKED');
    }
    await state.executePayment('createCheckout', {
      previousCheckoutId: previous.checkoutId,
      replacement: {
        quoteId: app.payment.quote.quoteId,
        expectedMoney: app.payment.quote.money,
        expectedVersion: previous.version,
        acknowledged: true,
      },
    }, { operationId, signal: paymentController.signal });
    paymentInputs = null;
    await preparePaymentReview();
  }
  function executePayment(operation, input, options = {}) {
    requirePayment();
    if (!paymentActive) return Promise.reject(new PaymentServiceError('SESSION_REQUIRED'));
    if ((['createAttempt', 'resumeAttempt'].includes(operation)
      || (operation === 'createCheckout' && !input.replacement))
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
  async function completePaymentOrder(checkoutId, attemptId) {
    requirePayment();
    const app = state.getState();
    const attempt = app.payment.attempts[attemptId];
    if (app.payment.activeCheckoutId !== checkoutId || !attempt
      || attempt.checkoutId !== checkoutId || attempt.successfulAttemptId !== attemptId
      || attempt.status !== 'Successful'
      || (attempt.kind === 'razorpay-test'
        ? !attempt.paymentVerified || attempt.providerOrderStatus !== 'paid'
        : attempt.paymentVerified || attempt.provider !== null
          || !['card-simulated', 'upi-simulated', 'cod-simulated'].includes(attempt.kind))) {
      throw new PaymentServiceError('PAYMENT_BLOCKED');
    }
    await state.executePayment('getCheckout', { checkoutId });
    let checkout = state.getState().payment.checkouts[checkoutId];
    if (checkout?.lifecycle === 'completed') return checkout;
    if (!checkout || checkout.lifecycle !== 'open' || !checkout.canComplete
      || !checkout.attemptIds.includes(attemptId)) throw new PaymentServiceError('PAYMENT_BLOCKED');
    await state.executePayment('completeCheckout', { checkoutId });
    checkout = state.getState().payment.checkouts[checkoutId];
    if (checkout?.lifecycle !== 'completed') throw new PaymentServiceError('PAYMENT_BLOCKED');
    return checkout;
  }
  async function loadCompletedOrder(checkoutId) {
    if (!confirmationRoute || route.checkoutId !== checkoutId) {
      throw new PaymentServiceError('CHECKOUT_INVALID');
    }
    state.initializeCheckoutDraft();
    await state.initializePayment();
    await state.executePayment('getCheckout', { checkoutId });
    return state.getState().payment.checkouts[checkoutId] ?? null;
  }
  return {
    subscribe,
    getSnapshot,
    registerSection,
    attemptValidation,
    proceedToCheckout,
    proceedToPayment,
    preparePaymentEntry,
    initializePayment,
    preparePaymentReview,
    acceptPaymentReview,
    replacePaymentCheckout,
    invalidatePaymentReview() { paymentInputs = null; return state.invalidatePaymentReview(); },
    executePayment,
    completePaymentOrder,
    loadCompletedOrder,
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
  if (route.status !== 'selected' || !['checkout', 'payment'].includes(route.step)) {
    return { update() {}, dispose() {} };
  }
  return getOrderContext(doc).registerSection(element, role, handlers);
}
