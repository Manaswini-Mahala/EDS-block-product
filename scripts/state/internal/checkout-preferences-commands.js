import createCheckoutPersistenceService from '../../services/checkout-persistence-service.js';
import checkoutConfig, { shippingMethods } from '../../config/checkout.js';
import createCouponService, {
  cartFingerprint, validateCouponEligibility,
} from '../../services/coupon-service.js';
import { isCouponCode } from '../../config/coupons.js';
import { calculateOrderTotals } from '../../selectors/order-selectors.js';

/** @typedef {import('../../models/product-discovery').ProductDiscoveryState} AppState */
/** @typedef {import('../../models/product-discovery').ProductSourceSelection} SourceSelection */
/** @typedef {import('../../models/checkout').CheckoutState} CheckoutState */

/** @param {{
 * getState: () => AppState,
 * publishCheckout: (checkout: CheckoutState) => AppState,
 * getSourceSelection: () => SourceSelection | null
 * }} dependencies */
export default function createCheckoutPreferencesCommands({
  getState, publishCheckout: publish, getSourceSelection,
}) {
  const checkoutPersistence = createCheckoutPersistenceService();
  const couponService = createCouponService();
  let checkoutHydrated = false;
  let checkoutBlocked = false;
  let checkoutUnsaved = false;
  /** @type {string | null} */
  let savedCouponCode = null;
  let couponRevision = 0;
  /** @type {Promise<AppState> | null} */
  let couponRequest = null;

  /** @param {CheckoutState} preferences */
  function saveCheckout(preferences) {
    const selection = getSourceSelection();
    /** @type {import('../../models/services').CheckoutWriteResult} */
    const result = selection && !checkoutBlocked ? checkoutPersistence.write(selection.source, {
      version: 1,
      source: selection.source,
      shippingMethodId: preferences.shippingMethodId,
      couponCode: savedCouponCode,
    }) : { status: 'invalid-data' };
    checkoutUnsaved = result.status !== 'success';
    return Object.freeze({
      ...preferences,
      persistence: Object.freeze({ ...preferences.persistence, writeStatus: result.status }),
    });
  }

  function initializeCheckoutPreferences(resume = false) {
    if (getState().status !== 'ready') throw new Error('Initialize the catalogue first.');
    if (checkoutHydrated && (!resume || checkoutBlocked || checkoutUnsaved)) return getState();
    const selection = getSourceSelection();
    if (!selection?.explicit) throw new Error('Explicit catalogue metadata is required.');
    const result = checkoutPersistence.read(selection.source);
    checkoutHydrated = true;
    checkoutBlocked = !['empty', 'success'].includes(result.status);
    savedCouponCode = result.data?.couponCode ?? null;
    couponRevision += 1;
    return publish(Object.freeze({
      shippingMethodId: result.data?.shippingMethodId ?? checkoutConfig.defaultShippingMethodId,
      appliedCoupon: null,
      coupon: Object.freeze({
        code: result.data?.couponCode ?? null,
        status: result.data?.couponCode ? 'idle' : 'none',
        fingerprint: null,
        message: '',
      }),
      persistence: Object.freeze({ readStatus: result.status, writeStatus: 'idle' }),
    }));
  }

  /** @param {unknown} id */
  function setShippingMethod(id) {
    if (typeof id !== 'string') throw new TypeError('Shipping method must be an identifier.');
    if (!shippingMethods.some((method) => method.id === id)) {
      throw new RangeError('Unsupported shipping method.');
    }
    if (getState().status !== 'ready' || !checkoutHydrated
      || !getSourceSelection()?.explicit) {
      throw new Error('Initialize the catalogue and checkout preferences first.');
    }
    if (getState().checkout.shippingMethodId === id) return getState();
    return publish(saveCheckout({
      ...getState().checkout,
      shippingMethodId: /** @type {CheckoutState['shippingMethodId']} */ (id),
    }));
  }

  function removeCoupon() {
    initializeCheckoutPreferences();
    couponRevision += 1;
    couponRequest = null;
    savedCouponCode = null;
    return publish(saveCheckout({
      ...getState().checkout,
      appliedCoupon: null,
      coupon: Object.freeze({
        code: null, status: 'none', fingerprint: null, message: '',
      }),
    }));
  }

  function retryCheckoutPersistence(replaceUnreadable = false) {
    initializeCheckoutPreferences();
    if (checkoutBlocked && replaceUnreadable !== true) {
      throw new Error('Confirm replacement of unreadable checkout preferences first.');
    }
    checkoutBlocked = false;
    return publish(saveCheckout(getState().checkout));
  }

  /** @param {string} code @param {string} fingerprint @param {boolean} [revalidating] */
  function validateCouponAttempt(code, fingerprint, revalidating = false) {
    const previousApplied = getState().checkout.appliedCoupon;
    const { source } = /** @type {SourceSelection} */ (getSourceSelection());
    couponRevision += 1;
    const revision = couponRevision;
    const hasItems = getState().cart.length > 0;
    const calculation = calculateOrderTotals(
      getState(),
      null,
      getState().checkout.shippingMethodId,
    );
    const subtotalMinor = calculation.totals?.subtotal.minorUnits;
    const keepApplied = previousApplied?.fingerprint === fingerprint
      && validateCouponEligibility(previousApplied.definition, subtotalMinor).status === 'valid';
    couponRequest = Promise.resolve().then(() => couponService.validateCoupon(code, {
      source,
      fingerprint,
      hasItems,
      ...(subtotalMinor === undefined ? {} : { subtotalMinor }),
    })).then((result) => {
      if (revision !== couponRevision) return getState();
      const appliedCoupon = result.status === 'valid'
        ? Object.freeze({
          definition: result.definition,
          fingerprint,
        }) : getState().checkout.appliedCoupon;
      /** @type {CheckoutState} */
      const preferences = {
        ...getState().checkout,
        appliedCoupon,
        coupon: Object.freeze({
          code,
          status: result.status,
          fingerprint,
          message: result.status === 'invalid' && revalidating && previousApplied
            ? `${code} is no longer eligible. ${result.message} Review your updated total.`
            : result.message,
          ...(result.status === 'invalid' ? {
            reason: result.reason,
            ...(result.minimumSubtotalMinor === undefined ? {}
              : { minimumSubtotalMinor: result.minimumSubtotalMinor }),
          } : {}),
        }),
      };
      if (result.status === 'valid' || revalidating) {
        savedCouponCode = appliedCoupon?.definition.code ?? null;
      }
      return publish(result.status === 'valid' || revalidating
        ? saveCheckout(preferences) : Object.freeze(preferences));
    }, () => {
      if (revision !== couponRevision) return getState();
      return publish(Object.freeze({
        ...getState().checkout,
        coupon: Object.freeze({
          code,
          status: 'error',
          fingerprint,
          message: 'Coupon verification failed. Please apply it again to retry.',
        }),
      }));
    });
    publish(Object.freeze({
      ...getState().checkout,
      appliedCoupon: keepApplied ? previousApplied : null,
      coupon: Object.freeze({
        code, status: 'pending', fingerprint, message: 'Verifying coupon...',
      }),
    }));
    return couponRequest;
  }

  /** @param {unknown} value */
  function applyCoupon(value) {
    initializeCheckoutPreferences();
    if (typeof value !== 'string') throw new TypeError('Enter a valid coupon code.');
    const code = value.trim().toUpperCase();
    const { source } = /** @type {SourceSelection} */ (getSourceSelection());
    const fingerprint = cartFingerprint(getState(), source);
    if (!isCouponCode(code)) {
      couponRevision += 1;
      couponRequest = null;
      return Promise.resolve(publish(Object.freeze({
        ...getState().checkout,
        coupon: Object.freeze({
          code: value,
          status: 'invalid',
          fingerprint,
          message: 'Enter a valid coupon code.',
        }),
      })));
    }
    if (getState().checkout.coupon.code === code && getState().checkout.coupon.status === 'pending'
      && getState().checkout.coupon.fingerprint === fingerprint) {
      return couponRequest;
    }
    return validateCouponAttempt(code, fingerprint);
  }

  function revalidateCoupon() {
    if (!checkoutHydrated || getState().status !== 'ready') return Promise.resolve(getState());
    const { appliedCoupon, coupon } = getState().checkout;
    const code = appliedCoupon?.definition.code ?? coupon.code;
    if (!code) return Promise.resolve(getState());
    const { source } = /** @type {SourceSelection} */ (getSourceSelection());
    const fingerprint = cartFingerprint(getState(), source);
    if (coupon.code === code && coupon.status === 'pending' && coupon.fingerprint === fingerprint) {
      return couponRequest;
    }
    return validateCouponAttempt(code, fingerprint, true);
  }

  /** @param {AppState} snapshot */
  function reconcileCoupon(snapshot) {
    if (!checkoutHydrated || snapshot.status !== 'ready') return;
    const { source } = /** @type {SourceSelection} */ (getSourceSelection());
    const fingerprint = cartFingerprint(snapshot, source);
    const { appliedCoupon, coupon } = snapshot.checkout;
    const calculation = appliedCoupon
      ? calculateOrderTotals(snapshot, null, snapshot.checkout.shippingMethodId) : null;
    const subtotalMinor = calculation?.totals?.subtotal.minorUnits;
    if (appliedCoupon && (appliedCoupon.fingerprint !== fingerprint
      || validateCouponEligibility(appliedCoupon.definition, subtotalMinor).status !== 'valid')) {
      validateCouponAttempt(appliedCoupon.definition.code, fingerprint, true);
    } else if (coupon.code && (coupon.fingerprint !== fingerprint || coupon.status === 'idle')) {
      validateCouponAttempt(coupon.code, fingerprint, coupon.status === 'idle');
    }
  }

  return {
    initializeCheckoutPreferences,
    setShippingMethod,
    removeCoupon,
    retryCheckoutPersistence,
    applyCoupon,
    revalidateCoupon,
    reconcileCoupon,
  };
}
