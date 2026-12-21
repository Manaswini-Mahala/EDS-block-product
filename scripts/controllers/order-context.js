import * as store from '../state/app-state.js';
import readProductSource from '../config/product-source.js';
import createCurrencyService from '../services/currency-service.js';
import { getDiscoveryPricing, registerCommerceLifecycle } from './product-discovery-context.js';
import { readCommerceRoute, buildCommerceUrl } from '../utils/product-navigation.js';
import { selectOrder } from '../selectors/order-selectors.js';
import validateCheckout, { validateCheckoutDetails } from '../checkout/validation.js';
import createPaymentEntry, { paymentDraftReady } from '../checkout/payment-entry.js';
import { PaymentServiceError } from '../services/payment-service.js';
import createPaymentRecoveryService from '../services/payment-recovery-service.js';
import createPaymentWorkflow from '../checkout/payment-workflow.js';
import { MAX_TIMER_DELAY_MS } from '../constants/runtime-constants.js';
import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';
import { commerceViewInputs, sameCommerceInputs } from './commerce-subscriptions.js';
import getProtectedNavigation from './protected-navigation.js';
import { authState, captureCustomerAccess } from '../state/auth-state.js';
import createFulfillment from '../checkout/fulfillment.js';
import { accountCartPaymentsEnabled } from '../config/payment.js';
import { getCommerceController } from './commerce-controller.js';

const PAYMENT_READINESS_TIMEOUT_MS = 15000;
const contexts = new WeakMap();
const sectionSelectors = {
  contact: '.contact-information',
  address: '.delivery-address:not([data-address-type="billing"])',
  shipping: '.shipping-method',
  summary: '.order-summary',
};
const requiredSelector = Object.values(sectionSelectors).join(',');

function reportSubscriberFailure() {
  try { console.error('Order Context subscriber failed.'); } catch {
    // Diagnostics must not interrupt notifications or cleanup.
  }
}

function notifySubscriber(listener, value) {
  try {
    Promise.resolve(listener(value)).catch(reportSubscriberFailure);
  } catch {
    reportSubscriberFailure();
  }
}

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
  paymentRecovery,
  createSubmissionId = () => lifecycle.defaultView.crypto.randomUUID(),
  access = lifecycle?.documentElement ? getProtectedNavigation(lifecycle) : null,
  authentication = authState,
  accountPaymentsEnabled = accountCartPaymentsEnabled,
  commerceController,
}) {
  const listeners = new Set();
  let offState;
  let offPricing;
  let offLifecycle;
  let offAccess;
  let active = false;
  let publishing = false;
  let projectionRevision = 0;
  let snapshot;
  let observer;
  let attempted = false;
  let previousInputs;
  let validatedInputs;
  let checking = false;
  let navigationRequest;
  let navigationMessage = '';
  let paymentRequest;
  let paymentPreparationRequest;
  let paymentController;
  let workflow;
  let workflowScope;
  let getPaymentWorkflow;
  let recoverySnapshot;
  let paymentEntryLoader;
  let entryRequest;
  let entryStatus = 'idle';
  let codReviewedOrder = null;
  let couponTimer = null;
  let couponDeadline = null;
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
      app.catalogueRefresh, app.commercePersistence, app.commerce,
      app.checkout, app.checkoutDraft, price,
      paymentEntryLoader?.getStatus(), entryStatus,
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
        ...(app.payment ? { payment: app.payment } : {}),
        paymentRecovery: recoverySnapshot,
      });
    }
    const price = pricing.getSnapshot();
    const order = selectOrder(app, price, app.checkout, currencyService, accountPaymentsEnabled);
    const details = paymentRoute ? validateCheckoutDetails({
      billingRequired: !app.checkoutDetails.billingSameAsDelivery,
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
    const checkoutVerified = entryStatus === 'ready'
      && !!details?.checkoutValid && paymentEntryLoader?.getStatus() === 'ready'
      && sectionStatuses(authoredSections()).billing === 'ready'
      && paymentDraftReady(state);
    const paymentReady = (!access || access.canAccess('payment')) && checkoutVerified && details.valid
      && paymentDraftReady(state, Date.now(), true);
    return Object.freeze({
      route,
      appState: app,
      pricing: price,
      order,
      checking,
      navigationMessage,
      paymentRecovery: recoverySnapshot,
      cartCompleted: (checkoutRoute || paymentRoute) && order.canProceed,
      checkoutCompleted: paymentReady,
      ...((checkoutRoute || paymentRoute) ? {
        paymentEntry: {
          status: entryStatus,
          ready: paymentReady,
          verified: checkoutVerified,
          details,
          draftReady: paymentDraftReady(state, Date.now(), paymentRoute),
        },
      } : {}),
      ...(app.payment ? { payment: app.payment } : {}),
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
  function syncCouponExpiry(app) {
    const expiry = app.checkout?.appliedCoupon?.definition.expiresAt;
    const deadline = active && lifecycle?.documentElement && lifecycle.visibilityState !== 'hidden'
      && state.revalidateCoupon && expiry ? Date.parse(expiry) : null;
    if (deadline === couponDeadline) return;
    if (couponTimer !== null) clearTimeout(couponTimer);
    couponTimer = null;
    couponDeadline = deadline;
    if (deadline === null) return;
    couponTimer = setTimeout(() => {
      couponTimer = null;
      couponDeadline = null;
      if (!active) return;
      if (Date.now() >= deadline) state.revalidateCoupon();
      else syncCouponExpiry(state.getState());
    }, Math.min(Math.max(0, deadline - Date.now()), MAX_TIMER_DELAY_MS));
  }
  function notifySubscribers(value) {
    [...listeners].forEach((listener) => {
      if (active && snapshot === value && listeners.has(listener)) listener(value);
    });
  }
  function reviewedOrder(value) {
    const { order } = value;
    return JSON.stringify({
      lines: order.cart.lines.map((line) => [
        line.productId, line.variantId ?? null, line.quantity, line.product?.price,
      ]),
      payable: order.display?.total,
    });
  }
  function codIntentIdentity(value = getSnapshot()) {
    const app = value.appState;
    return JSON.stringify([route.source, app.checkoutDetails,
      app.checkout.shippingMethodId, app.checkout.appliedCoupon?.definition.code ?? null,
      app.commerce?.mode, app.commerce?.backendRevision,
      app.cart.map((line) => [line.entryId, line.productId, line.variantId, line.quantity]),
      value.order && value.pricing?.status === 'ready' ? reviewedOrder(value) : codReviewedOrder]);
  }
  function update() {
    if (!active) return;
    const revision = projectionRevision;
    let app = state.getState();
    if (!confirmationRoute && app.status === 'ready') {
      state.initializeCheckoutPreferences(); app = state.getState();
    }
    syncCouponExpiry(app);
    const price = confirmationRoute ? null : pricing.getSnapshot();
    const sections = checkoutRoute || paymentRoute ? authoredSections() : {};
    const inputs = [app, price, attempted, validatedInputs, checking,
      navigationMessage, recoverySnapshot,
      paymentEntryLoader?.getStatus(), entryStatus,
      ...(checkoutRoute ? [state.getContactSchema(), state.getDeliveryAddressSchema()] : []),
      ...Object.entries(sections).flatMap(([role, elements]) => [
        role, elements.length, ...elements.flatMap((element) => [
          element, registrations.get(element)?.status,
        ]),
      ]),
    ];
    if (!active || revision !== projectionRevision) return;
    if (previousInputs?.length === inputs.length
      && inputs.every((value, index) => value === previousInputs[index])) return;
    const next = getSnapshot();
    // A refresh is not a changed financial review until fresh pricing has settled.
    if (price?.status === 'ready' && next.order) codReviewedOrder = reviewedOrder(next);
    if (app.payment?.codVerification?.intent
      && app.payment.codVerification.intent !== codIntentIdentity(next)) {
      state.clearCodVerification();
      return;
    }
    if (!active || revision !== projectionRevision) return;
    previousInputs = inputs;
    snapshot = next;
    projectionRevision += 1;
    if (publishing) return;
    publishing = true;
    try {
      let current;
      do {
        current = snapshot;
        notifySubscribers(current);
      } while (active && current !== snapshot);
    } finally {
      publishing = false;
    }
  }
  function settledChecks(signal) {
    if (signal?.aborted) return Promise.reject(new PaymentServiceError('PAYMENT_DISABLED'));
    const pending = () => ['idle', 'loading'].includes(pricing.getSnapshot().status)
      || state.getState().checkout.coupon.status === 'pending';
    if (!pending()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let done = false;
      let offApp = () => {};
      let offPrice = () => {};
      let cancel = () => {};
      let timer;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        offApp(); offPrice();
        if (error) reject(error);
        else resolve();
      };
      cancel = () => finish(new PaymentServiceError('PAYMENT_DISABLED'));
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) { cancel(); return; }
      timer = setTimeout(() => finish(new Error('Verification timed out.')), PAYMENT_READINESS_TIMEOUT_MS);
      const changed = () => { if (!pending()) finish(); };
      offApp = state.subscribe(changed);
      if (done) { offApp(); return; }
      offPrice = pricing.subscribe(changed);
      if (done) offPrice();
      changed();
    });
  }
  function requirePayment(signal = paymentController?.signal) {
    if (signal?.aborted || !active || (!checkoutRoute && !paymentRoute)) {
      throw new PaymentServiceError('PAYMENT_DISABLED');
    }
    if (access && !access.canAccess(paymentRoute ? 'payment' : 'checkout')) {
      throw new PaymentServiceError('AUTHENTICATION_REQUIRED');
    }
    if (lifecycle?.documentElement) {
      const current = resolveCommerceRoute(lifecycle);
      if (current.status !== 'selected' || current.source !== route.source || current.step !== route.step) {
        throw new PaymentServiceError('SOURCE_MISMATCH');
      }
    }
  }
  async function refreshPaymentPricing(signal) {
    requirePayment(signal);
    await state.refreshProducts();
    requirePayment(signal);
    pricing.refresh?.({ refreshRates: true });
    requirePayment(signal);
    await state.revalidateCoupon?.();
    requirePayment(signal);
    await settledChecks(signal);
    requirePayment(signal);
    if (pricing.getSnapshot().status !== 'ready') {
      throw new PaymentServiceError('FX_REFRESH_FAILED');
    }
    const { coupon, appliedCoupon } = state.getState().checkout;
    if (coupon.status === 'error' || (appliedCoupon && coupon.status !== 'valid')) {
      throw new PaymentServiceError('COUPON_INVALID');
    }
  }
  /** Shared entry verification settles fresh pricing; failed entries can be retried. */
  function preparePaymentEntry() {
    if (!active || !paymentRoute || !lifecycle?.documentElement) {
      return Promise.reject(new PaymentServiceError('CHECKOUT_INVALID'));
    }
    if (entryRequest) return entryRequest;
    if (entryStatus === 'ready') return Promise.resolve(getSnapshot().paymentEntry);
    paymentEntryLoader ??= createPaymentEntry({ state, document: lifecycle, source: route.source });
    const loader = paymentEntryLoader;
    const { signal } = paymentController;
    entryStatus = 'loading';
    const request = Promise.resolve().then(async () => {
      requirePayment(signal);
      await loader.load();
      requirePayment(signal);
      await refreshPaymentPricing(signal);
      requirePayment(signal);
      entryStatus = 'ready';
      return getSnapshot().paymentEntry;
    }).catch((error) => {
      if (!signal.aborted) entryStatus = 'error';
      throw error;
    }).finally(() => {
      if (entryRequest !== request) return;
      entryRequest = null;
      update();
    });
    entryRequest = request;
    update();
    return entryRequest;
  }
  function resume(event) {
    syncCouponExpiry(state.getState());
    const returning = event.type === 'pageshow' ? event.persisted : lifecycle.visibilityState === 'visible';
    if (!returning) return;
    if (paymentRoute) getPaymentWorkflow().refreshRecovery();
    if (state.getState().status === 'ready') state.initializeCheckoutPreferences(true);
    if (checkoutRoute || paymentRoute) {
      if (access && !access.canAccess()) return;
      state.initializeCheckoutDraft();
      if (state.getState().commerce?.mode === 'guest') state.resumeCommerce();
      if (!paymentRoute) state.refreshProducts().catch(() => {});
    }
    if (paymentRoute) {
      if (!entryRequest) entryStatus = 'idle';
      preparePaymentEntry().catch(() => {});
    } else {
      state.revalidateCoupon?.();
    }
  }
  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('A subscriber must be a function.');
    if (!calculationAvailable) {
      notifySubscriber(listener, getSnapshot());
      return () => {};
    }
    let notified = false;
    let lastSnapshot;
    const notify = (value) => {
      if (notified && lastSnapshot === value) return;
      notified = true;
      lastSnapshot = value;
      notifySubscriber(listener, value);
    };
    listeners.add(notify);
    if (!active) {
      active = true;
      if (paymentRoute) {
        paymentController = new AbortController();
        getPaymentWorkflow().refreshRecovery();
      }
      if (access && (checkoutRoute || paymentRoute)) {
        let epoch = access.getEpoch();
        let principal = captureCustomerAccess(authentication);
        offAccess = access.subscribe((decision) => {
          const allowed = access.canAccess();
          if (decision.epoch === epoch && allowed && !paymentController?.signal.aborted) return;
          epoch = decision.epoch;
          paymentController?.abort();
          workflow?.retire();
          workflow = null;
          workflowScope = null;
          recoverySnapshot = undefined;
          entryRequest = null;
          entryStatus = 'idle';
          paymentPreparationRequest = null;
          if (!principal?.isCurrent()) {
            codReviewedOrder = null;
            state.resetPayment?.();
          } else if (['loading', 'sending', 'verifying'].includes(state.getState().payment?.codVerification?.status)) {
            state.clearCodVerification?.();
          }
          if (allowed && paymentRoute) {
            principal = captureCustomerAccess(authentication);
            paymentController = new AbortController();
            getPaymentWorkflow().refreshRecovery();
            preparePaymentEntry().catch(() => {});
          }
          update();
        });
      }
      if ((checkoutRoute || paymentRoute) && (!access || access.canAccess())) {
        state.initializeCheckoutDraft?.();
      }
      if (!confirmationRoute) offPricing = pricing.subscribe(update);
      offState = state.subscribe(update);
      if (calculationAvailable && !confirmationRoute) {
        if (lifecycle) {
          lifecycle.addEventListener('visibilitychange', resume);
          if (!checkoutRoute && !paymentRoute) offLifecycle = registerCommerceLifecycle(lifecycle);
          else {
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
        if (!confirmationRoute && !paymentRoute) state.refreshProducts().catch(() => {});
        if (paymentRoute && (!access || access.canAccess('payment'))) preparePaymentEntry().catch(() => {});
      }
    }
    update();
    if (!notified) notify(snapshot ?? getSnapshot());
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      listeners.delete(notify);
      if (listeners.size) return;
      active = false;
      projectionRevision += 1;
      if (couponTimer !== null) clearTimeout(couponTimer);
      couponTimer = null;
      couponDeadline = null;
      paymentController?.abort();
      workflow?.retire();
      paymentEntryLoader?.dispose();
      paymentEntryLoader = null;
      entryRequest = null;
      entryStatus = 'idle';
      paymentPreparationRequest = null;
      paymentRequest = null;
      offState?.();
      offPricing?.();
      offLifecycle?.();
      offAccess?.();
      observer?.disconnect();
      lifecycle?.removeEventListener('visibilitychange', resume);
      lifecycle?.defaultView.removeEventListener('pageshow', resume);
      previousInputs = null;
      codReviewedOrder = null;
    };
  }
  /**
   * Named rendering notifications read this Context's live projection. Workflow and
   * validation subscriptions remain synchronous and independent of event delivery.
   */
  function subscribeView(listener, eventNames = [
    APPLICATION_EVENTS.CART_CHANGED, APPLICATION_EVENTS.SHIPPING_CHANGED,
  ]) {
    if (typeof listener !== 'function') throw new TypeError('A subscriber must be a function.');
    let connected = true;
    let previousOther;
    let previousAll;
    let previousApp;
    function viewInputs(value, includeEvents) {
      const app = value.appState;
      return [
        ...commerceViewInputs(app, Object.keys(app), eventNames, includeEvents),
        value.pricing, value.route, value.checking, value.navigationMessage,
        value.paymentRecovery, value.attempted, value.validationStatus,
        value.paymentEntry?.status,
        ...Object.values(value.checkout?.sections ?? {}).map((section) => section.status),
      ];
    }
    function deliver(value) {
      const inputs = viewInputs(value, true);
      if (!connected || sameCommerceInputs(previousAll, inputs)) return;
      previousAll = inputs;
      notifySubscriber(listener, value);
    }
    const cleanups = eventNames.map((name) => applicationEvents.subscribe(name, ({ source }) => {
      if (connected && route.status === 'selected' && route.source === source) {
        deliver(getSnapshot());
      }
    }));
    const offProjection = subscribe((value) => {
      const inputs = viewInputs(value, false);
      const paymentOnly = eventNames.includes(APPLICATION_EVENTS.PAYMENT_STATE_CHANGED)
        && previousApp?.payment.status === value.appState.payment.status
        && previousApp.payment !== value.appState.payment;
      previousApp = value.appState;
      if (sameCommerceInputs(previousOther, inputs) && !paymentOnly) return;
      previousOther = inputs;
      deliver(value);
    });
    return () => {
      if (!connected) return;
      connected = false;
      offProjection();
      cleanups.forEach((cleanup) => cleanup());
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
  async function checkCart() {
    const before = getSnapshot();
    if (route.step !== 'cart' || !before.order?.canProceed) return false;
    checking = true;
    navigationMessage = 'Checking your cart...';
    update();
    try {
      await state.refreshProducts();
      pricing.refresh?.();
      await state.revalidateCoupon?.();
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
      if (access) {
        const navigated = await access.navigate(buildCommerceUrl('checkout', route.source));
        if (!navigated) navigationMessage = 'Your session could not be verified. Retry before continuing.';
        return navigated;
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
    if (access && !access.canAccess('checkout')) return false;
    if (!active || !checkoutRoute || !attemptValidation()?.validationReady) return false;
    checking = true;
    navigationMessage = 'Checking checkout details...';
    update();
    const before = reviewedOrder(getSnapshot());
    try {
      state.initializeCheckoutDraft();
      await state.refreshProducts();
      pricing.refresh?.();
      await state.revalidateCoupon?.();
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
      if (access) return access.navigate(buildCommerceUrl('payment', route.source));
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
  function validatePaymentBilling() {
    requirePayment();
    if (!paymentRoute || state.getState().checkoutDetails.billingSameAsDelivery) return true;
    const errors = getSnapshot().paymentEntry.details.errors.billing;
    if (!Object.keys(errors).length) return true;
    const elements = authoredSections().billing;
    elements.forEach((element) => registrations.get(element)?.handlers.reveal?.(errors));
    elements.some((element) => registrations.get(element)?.handlers.focus?.(errors));
    return false;
  }
  async function preparePayment() {
    const signal = paymentController?.signal;
    requirePayment(signal);
    const before = reviewedOrder(getSnapshot());
    await preparePaymentEntry();
    requirePayment(signal);
    await paymentEntryLoader.load();
    requirePayment(signal);
    await state.revalidateCoupon?.();
    requirePayment(signal);
    if (!getSnapshot().paymentEntry.ready) {
      validatePaymentBilling();
      throw new PaymentServiceError('CHECKOUT_INVALID');
    }
    await refreshPaymentPricing(signal);
    requirePayment(signal);
    if (!getSnapshot().paymentEntry.ready) {
      validatePaymentBilling();
      throw new PaymentServiceError('CHECKOUT_INVALID');
    }
    const pricesChanged = before !== reviewedOrder(getSnapshot());
    if (pricesChanged) return { status: 'order_changed' };
    const app = state.getState();
    if (!app.cart.length || !getSnapshot().order?.canProceed
      || !paymentDraftReady(state, Date.now(), true)) {
      throw new PaymentServiceError('CHECKOUT_INVALID');
    }
    const details = app.checkoutDetails;
    const account = app.commerce?.mode === 'account';
    if (account && (!accountPaymentsEnabled || !app.commerce.owner
      || app.commerce.backendRevision === null)) throw new PaymentServiceError('PAYMENT_DISABLED');
    return {
      inputs: validationInputs(app, pricing.getSnapshot()),
      order: {
        source: route.source,
        ...(account ? {
          version: 2,
          cart: {
            revision: app.commerce.backendRevision,
            entries: app.cart.map((line) => {
              if (!('entryId' in line)) throw new PaymentServiceError('INVALID_DATA');
              return {
                entryId: line.entryId,
                productId: line.productId,
                variantId: line.variantId ?? null,
                quantity: line.quantity,
              };
            }),
          },
        } : {
          items: app.cart.map(({ productId, variantId, quantity }) => ({
            productId, quantity, ...(variantId === undefined ? {} : { variantId }),
          })),
        }),
        shippingMethodId: app.checkout.shippingMethodId,
        couponCode: app.checkout.appliedCoupon?.definition.code ?? null,
        expectedMoney: getSnapshot().order.display.total,
        fulfillment: createFulfillment(details.contact, details.deliveryAddress),
      },
    };
  }
  function preparePaymentReview() {
    if (paymentPreparationRequest) return paymentPreparationRequest;
    const request = preparePayment().finally(() => {
      if (paymentPreparationRequest === request) paymentPreparationRequest = null;
    });
    paymentPreparationRequest = request;
    return request;
  }
  function submitPayment(payment, submissionId, {
    canSubmit = () => true, onPrepared = () => {}, onDispatch,
  } = {}) {
    requirePayment();
    if (paymentRequest) return paymentRequest;
    paymentController ??= new AbortController();
    if (paymentController.signal.aborted) paymentController = new AbortController();
    const { signal } = paymentController;
    const accessEpoch = access?.getEpoch();
    const principal = captureCustomerAccess(authentication);
    const commerceOwner = state.getState().commerce?.owner;
    const commerceMode = state.getState().commerce?.mode;
    const authorized = () => !!principal?.isCurrent() && canSubmit() && (!access
      || (access.getEpoch() === accessEpoch && access.canAccess('payment')))
      && state.getState().commerce?.mode === commerceMode
      && state.getState().commerce?.owner === commerceOwner;
    const request = preparePaymentReview().then((prepared) => {
      requirePayment(signal);
      if (prepared.status === 'order_changed') return prepared;
      const current = state.getState();
      if (!sameInputs(prepared.inputs, validationInputs(current, pricing.getSnapshot()))) {
        throw new PaymentServiceError('ORDER_CHANGED');
      }
      if (!authorized()) throw new PaymentServiceError('PAYMENT_DISABLED');
      onPrepared('cart' in prepared.order
        ? prepared.order.cart.entries.map(({ productId, variantId, quantity }) => ({
          productId, quantity, ...(variantId === null ? {} : { variantId }),
        })) : prepared.order.items, prepared.order.cart?.revision);
      const { checkoutDraft, checkoutDetails } = current;
      return state.submitPayment({ ...prepared.order, payment }, submissionId, {
        signal,
        canSubmit: authorized,
        canDispatch: authorized,
        ...(onDispatch ? { onDispatch } : {}),
      }).then((result) => {
        if (!authorized()) throw new PaymentServiceError('PAYMENT_SUPERSEDED', true);
        if (result.status === 'successful') {
          const latest = state.getState();
          const draftAssociated = result.submissionId === submissionId
            && result.orderId === result.order?.orderId && result.order.source === route.source
            && latest.checkoutDraft === checkoutDraft
            && latest.checkoutDetails === checkoutDetails
            && latest.payment.submissionId === submissionId
            && latest.payment.orderId === result.orderId
            && paymentDraftReady(state, Date.now(), true)
            && state.associateOrderDraft(result.orderId);
          return {
            ...result,
            draftAssociated,
          };
        }
        return result;
      });
    }).finally(() => {
      if (paymentRequest === request) paymentRequest = null;
    });
    paymentRequest = request;
    return request;
  }
  function customerGuard() {
    const principal = captureCustomerAccess(authentication);
    const epoch = access?.getEpoch();
    const { commerce } = state.getState();
    const canDispatch = () => !!principal?.isCurrent()
      && (!access || (access.getEpoch() === epoch && access.canAccess()))
      && state.getState().commerce?.owner === commerce?.owner
      && state.getState().commerce?.mode === commerce?.mode;
    if (!canDispatch()) throw new PaymentServiceError('AUTHENTICATION_REQUIRED');
    return canDispatch;
  }
  async function checkPaymentSubmission(submissionId, { expectedOrderId, mode = 'legacy' } = {}) {
    const canDispatch = customerGuard();
    const result = await state.checkPaymentSubmission(submissionId, {
      signal: paymentController?.signal, expectedOrderId, canDispatch, mode,
    });
    if (!canDispatch()) throw new PaymentServiceError('PAYMENT_SUPERSEDED');
    return result;
  }
  async function getCompletedOrder(orderId) {
    if (!confirmationRoute || route.orderId !== orderId) {
      return Promise.reject(new PaymentServiceError('CHECKOUT_INVALID'));
    }
    const canDispatch = customerGuard();
    const result = await state.loadCompletedOrder(orderId, { canDispatch });
    if (!canDispatch()) throw new PaymentServiceError('PAYMENT_SUPERSEDED');
    return result;
  }
  function loadUpiQr() {
    return state.loadUpiQr({ signal: paymentController?.signal, canDispatch: customerGuard() });
  }
  async function sendCodOtp(payment, resend = false) {
    requirePayment();
    const canDispatch = customerGuard();
    const prepared = await preparePaymentReview();
    if (prepared.status === 'order_changed') throw new PaymentServiceError('ORDER_CHANGED');
    const intent = codIntentIdentity();
    return state.requestCodVerification(resend ? 'resend' : 'send', {
      mode: 'cart' in prepared.order ? 'account-cart' : 'legacy',
      input: { ...prepared.order, payment },
    }, { signal: paymentController?.signal, canDispatch, intent });
  }
  function verifyCodOtp(code) {
    requirePayment();
    const value = state.getState().payment.codVerification;
    if (!value?.challengeId || value.intent !== codIntentIdentity()) {
      state.clearCodVerification();
      throw new PaymentServiceError('COD_VERIFICATION_REQUIRED');
    }
    return state.requestCodVerification(
      'verify',
      { challengeId: value.challengeId, code },
      { signal: paymentController?.signal, canDispatch: customerGuard() },
    );
  }
  function loadCodProfile() {
    return state.loadCodProfile({
      signal: paymentController?.signal,
      canDispatch: customerGuard(),
    });
  }
  getPaymentWorkflow = () => {
    const principal = captureCustomerAccess(authentication);
    if (!principal) throw new PaymentServiceError('AUTHENTICATION_REQUIRED');
    const { commerce } = state.getState();
    const mode = commerce?.mode === 'account' ? 'account-cart' : 'legacy';
    const scope = `${principal.customerId}:${principal.epoch}:${access?.getEpoch()}:${mode}:${commerce?.owner?.generation}`;
    if (scope !== workflowScope) {
      workflow?.retire();
      workflow = null;
      workflowScope = scope;
    }
    const epoch = access?.getEpoch();
    workflow ??= createPaymentWorkflow({
      source: route.source,
      mode,
      recovery: paymentRecovery ?? createPaymentRecoveryService({
        source: route.source,
        customerId: principal.customerId,
        isCurrent: () => principal.isCurrent()
          && (!access || (access.getEpoch() === epoch && access.canAccess()))
          && state.getState().commerce?.owner === commerce?.owner
          && state.getState().commerce?.mode === commerce?.mode,
        getStorage: () => lifecycle?.defaultView?.localStorage,
      }),
      createSubmissionId,
      submitPayment,
      checkPaymentSubmission,
      discoverPaymentSubmission: async () => {
        const canDispatch = customerGuard();
        const result = await state.discoverPaymentSubmission({
          signal: paymentController?.signal, canDispatch, mode,
        });
        if (!canDispatch()) throw new PaymentServiceError('PAYMENT_SUPERSEDED');
        return result;
      },
      clearPurchasedCartOnce: state.clearPurchasedCartOnce,
      refreshAccountCart: async (isCurrent) => {
        if (!isCurrent() || commerce?.mode !== 'account'
          || state.getState().commerce.owner !== commerce.owner
          || commerce.source !== route.source) throw new PaymentServiceError('PAYMENT_SUPERSEDED');
        state.setCommerceLoading(commerce.owner);
        try {
          await (commerceController ?? getCommerceController(lifecycle)).refresh();
          if (!isCurrent() || state.getState().commerce.owner !== commerce.owner) {
            throw new PaymentServiceError('PAYMENT_SUPERSEDED');
          }
        } catch (error) {
          if (isCurrent() && state.getState().commerce.owner === commerce.owner) {
            state.setCommerceFailure(commerce.owner, {
              code: 'ACCOUNT_CART_REFRESH_REQUIRED', uncertain: false, httpStatus: 0, retryAfter: 0,
            });
          }
          throw error;
        }
      },
      onRecoveryChange: () => {
        const next = workflow?.getRecovery();
        if (next === recoverySnapshot) return;
        recoverySnapshot = next;
        update();
      },
    });
    return workflow;
  };
  return {
    subscribe,
    subscribeView,
    getSnapshot,
    registerSection,
    attemptValidation,
    proceedToCheckout,
    proceedToPayment,
    preparePaymentEntry,
    preparePaymentReview,
    validatePaymentBilling,
    submitPayment,
    checkPaymentSubmission,
    getCompletedOrder,
    loadUpiQr,
    loadCodProfile,
    sendCodOtp,
    verifyCodOtp,
    codIntentIdentity,
    clearCodVerification: () => state.clearCodVerification(),
    checkPendingPayment: (owner) => {
      if (route.status !== 'selected' || route.step !== 'payment'
        || (lifecycle?.documentElement && resolveCommerceRoute(lifecycle).status !== 'selected')) {
        return Promise.reject(new PaymentServiceError('SOURCE_MISMATCH'));
      }
      return getPaymentWorkflow().checkPendingPayment(owner);
    },
    recoverOrSubmitPayment: (payment, owner) => {
      requirePayment();
      return getPaymentWorkflow().recoverOrSubmitPayment(payment, owner);
    },
    reconcileCompletedOrder: (order, isCurrent) => {
      if (!confirmationRoute || order.orderId !== route.orderId || order.source !== route.source) {
        return Promise.reject(new PaymentServiceError('INVALID_DATA'));
      }
      const canDispatch = customerGuard();
      const canReconcile = () => canDispatch() && isCurrent();
      return getPaymentWorkflow().reconcileCompletedOrder(order, canReconcile);
    },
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
