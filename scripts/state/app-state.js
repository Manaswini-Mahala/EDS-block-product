import readProductSource from '../config/product-source.js';
import currencyConfig from '../config/currency.js';
import createCurrencyPreferenceService from '../services/currency-preference-service.js';
import createCommercePersistenceService from '../services/commerce-persistence-service.js';
import createProductServiceResolver from '../services/product-service-resolver.js';
import { ProductServiceError } from '../services/product-service.js';
import {
  canonicalPriceMinor, cartIdentity, normalizeCartVariantId, resolveCartProduct,
  selectProductCartQuantity,
} from '../selectors/cart-selectors.js';
import createCheckoutPersistenceService from '../services/checkout-persistence-service.js';
import checkoutConfig, { shippingMethods, draftFieldTypes, draftLifetimeMs } from '../config/checkout.js';
import createCheckoutDraftService from '../services/checkout-draft-service.js';
import createCouponService, {
  cartFingerprint, validateCouponEligibility,
} from '../services/coupon-service.js';
import { isCouponCode } from '../config/coupons.js';
import { calculateOrderTotals } from '../selectors/order-selectors.js';
import { initializeValues, isRecord } from '../forms/validation.js';
import { formSchemaKey } from '../forms/schema.js';
import {
  contactSchemaKey, prepareContactSchema, validateContactDetails, contactFullName,
} from '../checkout/contact.js';
import {
  prepareAddressSchema, assertAddressGeography, applyAddressPatch, validateAddressDetails,
} from '../checkout/address.js';
import createPaymentService, { PaymentServiceError } from '../services/payment-service.js';

const productServiceResolver = createProductServiceResolver(readProductSource);
const currencyPreference = createCurrencyPreferenceService();
const commercePersistence = createCommercePersistenceService();
const checkoutPersistence = createCheckoutPersistenceService();
const couponService = createCouponService();
const draftPersistence = createCheckoutDraftService();
let draftSource = null;
let pendingDraft = null;
let draftCreatedAt = null;
let draftOrderId = null;
let legacyContactName = '';
let draftTimer;
let draftSuppressed = false;
let lastDraft = '';
let draftClearPending = false;
const restoredBranches = new Set();
const editedBranches = new Set();
let restoreDraftBranch;

const emptyValues = Object.freeze([]);
const filterKeys = [
  'searchQuery', 'selectedCategories', 'selectedBrands', 'selectedAvailability',
  'minPrice', 'maxPrice',
];
const sortValues = ['price-asc', 'price-desc', 'name-asc', 'name-desc', 'rating-desc'];
const subscribers = new Set();
/** @type {Set<symbol>} */
const contactOwners = new Set();
/** @type {import('../models/forms').FormSchema | null} */
let contactSchema = null;
const addressConfigurations = {
  delivery: { branch: 'deliveryAddress', schema: null, owners: new Set() },
  billing: { branch: 'billingAddress', schema: null, owners: new Set() },
};
function addressConfiguration(type) {
  if (!Object.hasOwn(addressConfigurations, type)) throw new TypeError('Invalid Address type.');
  return addressConfigurations[type];
}
let initialization = null;
let publishing = false;
let commerceHydrated = false;
let cartClearedBeforeHydration = false;
let wishlistClearedBeforeHydration = false;
let refreshRequest = null;
let persistenceBlocked = false;
let unsavedCommerce = false;
let checkoutHydrated = false;
let checkoutBlocked = false;
let checkoutUnsaved = false;
let savedCouponCode = null;
let couponRevision = 0;
let couponRequest = null;
let paymentService;
const paymentRequests = new Map();
let paymentGeneration = 0;
let paymentProjection = null;
let state = Object.freeze({
  products: emptyValues,
  status: 'idle',
  error: null,
  searchQuery: '',
  selectedCategories: emptyValues,
  selectedBrands: emptyValues,
  selectedAvailability: emptyValues,
  minPrice: null,
  maxPrice: null,
  sort: 'price-asc',
  comparisonIds: emptyValues,
  comparisonLimit: 3,
  cart: emptyValues,
  wishlistIds: emptyValues,
  savedForLater: emptyValues,
  catalogueRefresh: Object.freeze({ status: 'idle', error: null }),
  commercePersistence: Object.freeze({ readStatus: 'idle', writeStatus: 'idle' }),
  selectedCurrency: currencyConfig.fallbackCurrency,
  currencySource: 'fallback',
  payment: Object.freeze({
    upiQr: null,
    status: 'idle',
    method: null,
    submissionId: null,
    orderId: null,
    order: null,
    errorCode: null,
  }),
  checkoutDraft: Object.freeze({ readStatus: 'idle', writeStatus: 'idle', expiresAt: null }),
  checkoutDetails: Object.freeze({
    contact: /** @type {import('../models/forms').FormValues} */ (Object.freeze({})),
    deliveryAddress: /** @type {import('../models/forms').FormValues} */ (Object.freeze({})),
    billingAddress: /** @type {import('../models/forms').FormValues} */ (Object.freeze({})),
    billingSameAsDelivery: true,
  }),
  checkout: Object.freeze({
    shippingMethodId: checkoutConfig.defaultShippingMethodId,
    appliedCoupon: null,
    coupon: Object.freeze({
      code: null, status: 'none', fingerprint: null, message: '',
    }),
    persistence: Object.freeze({ readStatus: 'idle', writeStatus: 'idle' }),
  }),
});

function notifySubscribers(snapshot) {
  [...subscribers].forEach((subscriber) => {
    if (state === snapshot && subscribers.has(subscriber)) subscriber(snapshot);
  });
}

function persistCommerce(snapshot) {
  const selection = productServiceResolver.getSourceSelection();
  const result = selection && !persistenceBlocked ? commercePersistence.write(selection.source, {
    version: 3,
    source: selection.source,
    cart: snapshot.cart,
    wishlistIds: snapshot.wishlistIds,
    savedForLater: snapshot.savedForLater,
  }) : { status: 'invalid-data' };
  unsavedCommerce = result.status !== 'success';
  return result.status === snapshot.commercePersistence.writeStatus
    ? snapshot.commercePersistence
    : Object.freeze({ ...snapshot.commercePersistence, writeStatus: result.status });
}

function publish(changes, persist = false) {
  if (!Object.keys(changes).some((key) => changes[key] !== state[key])) return state;
  const next = { ...state, ...changes };
  if (persist && commerceHydrated) next.commercePersistence = persistCommerce(next);
  state = Object.freeze(next);
  if (publishing) return state;

  publishing = true;
  try {
    let snapshot;
    do {
      snapshot = state;
      notifySubscribers(snapshot);
    } while (state !== snapshot);
  } finally {
    publishing = false;
  }
  return state;
}

/** @param {import('../models/product').Product} product @param {number} quantity */
function requireCartStock(product, quantity) {
  if (!Number.isSafeInteger(quantity)) throw new RangeError('Aggregate cart quantity is unsafe.');
  if (product.availability === false) throw new RangeError('Product is unavailable.');
  if (product.stock !== undefined && quantity > product.stock) {
    throw new RangeError('Cart quantity exceeds product stock.');
  }
}

function hydrateCommerce(products) {
  const selection = productServiceResolver.getSourceSelection();
  const result = selection ? commercePersistence.read(selection.source)
    : { status: 'invalid-data', data: null };
  const catalogue = new Map(products.map((product) => [product.id, product]));
  const saved = result.data;
  let baselineChanged = false;
  const cartEntries = [];
  if (saved && !cartClearedBeforeHydration) {
    saved.cart.forEach((entry) => {
      const baseProduct = catalogue.get(entry.productId);
      let { variantId } = entry;
      let effectiveProduct = baseProduct;
      if (baseProduct) {
        try {
          variantId = normalizeCartVariantId(baseProduct, variantId);
          effectiveProduct = resolveCartProduct(baseProduct, variantId);
        } catch { effectiveProduct = null; }
      }
      const price = canonicalPriceMinor(effectiveProduct?.price);
      const referenceUnitPriceMinor = entry.referenceUnitPriceMinor ?? price;
      const normalized = Object.freeze({
        productId: entry.productId,
        ...(variantId === undefined ? {} : { variantId }),
        quantity: entry.quantity,
        referenceUnitPriceMinor,
      });
      if (variantId !== entry.variantId
        || (entry.referenceUnitPriceMinor === null && price !== null)) {
        baselineChanged = true;
      }
      const identity = cartIdentity(entry.productId, variantId);
      const previousIndex = cartEntries.findIndex((value) => (
        cartIdentity(value.productId, value.variantId) === identity
      ));
      if (previousIndex < 0) cartEntries.push(normalized);
      else {
        const previous = cartEntries[previousIndex];
        const quantity = previous.quantity + normalized.quantity;
        if (Number.isSafeInteger(quantity)) {
          cartEntries[previousIndex] = Object.freeze({
            ...previous,
            quantity,
            referenceUnitPriceMinor: previous.referenceUnitPriceMinor
              ?? normalized.referenceUnitPriceMinor,
          });
          baselineChanged = true;
        } else cartEntries.push(normalized);
      }
    });
  }
  const cart = Object.freeze(cartEntries);
  const wishlistIds = !saved || wishlistClearedBeforeHydration ? emptyValues
    : Object.freeze(saved.wishlistIds.filter((id) => catalogue.has(id)));
  const savedForLater = (saved?.savedForLater ?? []).flatMap((entry) => {
    const product = catalogue.get(entry.productId);
    let { variantId } = entry;
    if (product) {
      try {
        variantId = normalizeCartVariantId(product, variantId);
      } catch { /* Preserve unavailable configurations. */ }
    }
    const normalized = Object.freeze({
      productId: entry.productId,
      ...(variantId === undefined ? {} : { variantId }),
    });
    if (variantId !== entry.variantId) baselineChanged = true;
    const identity = cartIdentity(normalized.productId, normalized.variantId);
    if (cart.some((line) => cartIdentity(line.productId, line.variantId) === identity)) {
      baselineChanged = true;
      return [];
    }
    return [normalized];
  });
  const persist = saved && ((cartClearedBeforeHydration && saved.cart.length > 0)
    || (wishlistClearedBeforeHydration && saved.wishlistIds.length > 0));
  cartClearedBeforeHydration = false;
  wishlistClearedBeforeHydration = false;
  commerceHydrated = true;
  persistenceBlocked = !['success', 'empty'].includes(result.status);
  return publish({
    products,
    status: 'ready',
    error: null,
    cart,
    wishlistIds,
    savedForLater: Object.freeze(savedForLater),
    catalogueRefresh: Object.freeze({ status: 'ready', error: null }),
    commercePersistence: Object.freeze({ readStatus: result.status, writeStatus: 'idle' }),
  }, Boolean(persist || result.migrated || baselineChanged));
}

export function resumeCommerce() {
  if (state.status !== 'ready' || unsavedCommerce || persistenceBlocked) return state;
  return hydrateCommerce(state.products);
}

export function retryCommercePersistence(replaceUnreadable = false) {
  if (!commerceHydrated) throw new Error('Initialize the catalogue first.');
  if (persistenceBlocked && replaceUnreadable !== true) {
    throw new Error('Confirm replacement of unreadable saved data first.');
  }
  persistenceBlocked = false;
  const diagnostics = persistCommerce(state);
  return publish({ commercePersistence: diagnostics });
}

function normalizeOptions(values, previous) {
  if (!Array.isArray(values)
    || Object.prototype.hasOwnProperty.call(values, 'map')) {
    throw new TypeError('Filter selections must be arrays without overridden map methods.');
  }
  const options = [...values];
  if (options.some((value) => typeof value !== 'string' || !value.trim())) {
    throw new TypeError('Filter selections must be arrays of nonblank strings.');
  }
  const normalized = [...new Set(options.map((value) => value.trim()))];
  if (normalized.length === previous.length
    && normalized.every((value, index) => value === previous[index])) return previous;
  return Object.freeze(normalized);
}

export function getState() {
  return state;
}

function publishPayment(changes) {
  return publish({
    payment: Object.freeze({ ...state.payment, ...changes }),
  });
}

function paymentClient(service) {
  if (service && paymentService && service !== paymentService) {
    throw new PaymentServiceError('PAYMENT_BUSY');
  }
  paymentService ??= service ?? createPaymentService();
  return paymentService;
}

function applySubmission(result) {
  const payment = Object.freeze({
    ...state.payment,
    status: result.status,
    submissionId: result.submissionId,
    orderId: result.orderId,
    order: result.order ?? null,
    errorCode: null,
  });
  publish({ payment });
  return result;
}

function validatePaymentSubmission(result, submissionId, source, uncertain, expectedOrderId) {
  if (result?.submissionId !== submissionId
    || (expectedOrderId !== undefined && result.orderId !== expectedOrderId)
    || (result.status === 'successful' && (!result.order
      || result.orderId !== result.order.orderId || result.order.source !== source))) {
    throw new PaymentServiceError('INVALID_DATA', uncertain);
  }
  return result;
}

function trackPaymentRequest(identity, start, apply, {
  onStart, onError, projectsOrder = true,
} = {}) {
  const generation = paymentGeneration;
  const owner = {};
  if (projectsOrder) paymentProjection = owner;
  let request;
  const ownsPublication = () => generation === paymentGeneration
    && paymentRequests.get(identity) === request
    && (!projectsOrder || paymentProjection === owner);
  let resolveRequest;
  let rejectRequest;
  const response = new Promise((resolve, reject) => {
    resolveRequest = resolve;
    rejectRequest = reject;
  });
  request = response.then((result) => {
    if (ownsPublication()) apply(result);
    return result;
  }, (error) => {
    if (ownsPublication()) onError?.(error);
    throw error;
  }).finally(() => {
    if (paymentRequests.get(identity) === request) paymentRequests.delete(identity);
  });
  paymentRequests.set(identity, request);
  try {
    onStart?.();
    resolveRequest(start());
  } catch (error) {
    rejectRequest(error);
  }
  return request;
}

export function submitPayment(input, submissionId, {
  service,
  signal,
  canSubmit,
} = {}) {
  const selection = productServiceResolver.resolveSourceSelection();
  if (!selection.explicit) return Promise.reject(new PaymentServiceError('PAYMENT_DISABLED'));
  if (input.source !== selection.source) return Promise.reject(new PaymentServiceError('SOURCE_MISMATCH'));
  const identity = `submit:${submissionId}`;
  if (paymentRequests.has(identity)) return paymentRequests.get(identity);
  const client = paymentClient(service);
  const generation = paymentGeneration;
  const request = trackPaymentRequest(
    identity,
    () => {
      if (canSubmit && (generation !== paymentGeneration || !canSubmit())) {
        throw new PaymentServiceError('PAYMENT_DISABLED');
      }
      return client.submitOrder(input, submissionId, { signal }).then((result) => (
        validatePaymentSubmission(result, submissionId, selection.source, true)
      ));
    },
    applySubmission,
    {
      onStart: () => publishPayment({
        status: 'processing',
        method: input.payment.method,
        submissionId,
        orderId: null,
        order: null,
        errorCode: null,
      }),
      onError: (error) => publishPayment({
        status: error.uncertain ? 'unknown' : 'failed',
        submissionId,
        errorCode: error.code ?? 'PAYMENT_UNAVAILABLE',
      }),
    },
  );
  return request;
}

export function checkPaymentSubmission(submissionId, {
  service,
  signal,
  expectedOrderId,
} = {}) {
  const identity = `submission:${submissionId}`;
  if (paymentRequests.has(identity)) return paymentRequests.get(identity);
  const client = paymentClient(service);
  const { source } = productServiceResolver.resolveSourceSelection();
  return trackPaymentRequest(
    identity,
    () => client.getSubmission(submissionId, { signal }).then((result) => (
      validatePaymentSubmission(result, submissionId, source, false, expectedOrderId)
    )),
    applySubmission,
  );
}

export function loadCompletedOrder(orderId, {
  service,
  signal,
} = {}) {
  const identity = `order:${orderId}`;
  if (paymentRequests.has(identity)) return paymentRequests.get(identity);
  const client = paymentClient(service);
  const { source } = productServiceResolver.resolveSourceSelection();
  return trackPaymentRequest(identity, () => client.getOrder(orderId, { signal }).then((order) => {
    if (order?.orderId !== orderId || order.source !== source) {
      throw new PaymentServiceError('INVALID_DATA');
    }
    return order;
  }), (order) => {
    publishPayment({
      status: 'successful',
      method: order.paymentMethod,
      orderId,
      order,
      submissionId: null,
      errorCode: null,
    });
  });
}

export function loadUpiQr({
  service,
  signal,
} = {}) {
  const identity = 'upi-qr';
  if (paymentRequests.has(identity)) return paymentRequests.get(identity);
  const client = paymentClient(service);
  return trackPaymentRequest(
    identity,
    () => client.getUpiQr({ signal }),
    (upiQr) => publishPayment({ upiQr }),
    { projectsOrder: false },
  );
}

export function resetPayment() {
  paymentGeneration += 1;
  paymentProjection = null;
  paymentRequests.clear();
  return publish({
    payment: Object.freeze({
      upiQr: state.payment.upiQr,
      status: 'idle',
      method: null,
      submissionId: null,
      orderId: null,
      order: null,
      errorCode: null,
    }),
  });
}

function draftDiagnostic(changes) {
  return publish({ checkoutDraft: Object.freeze({ ...state.checkoutDraft, ...changes }) });
}
function expireDraft() {
  if (!draftSource || draftCreatedAt === null) return;
  if (Date.now() < draftCreatedAt + draftLifetimeMs) return;
  const result = draftPersistence.clear(draftSource);
  draftClearPending = result.status !== 'success';
  pendingDraft = null;
  legacyContactName = '';
  draftCreatedAt = null;
  draftOrderId = null;
  lastDraft = '';
  draftDiagnostic({ readStatus: 'expired', writeStatus: result.status, expiresAt: null });
}
function scheduleDraftExpiry() {
  clearTimeout(draftTimer);
  if (draftCreatedAt === null) return;
  draftTimer = setTimeout(expireDraft, Math.max(0, draftCreatedAt + draftLifetimeMs - Date.now()));
  draftTimer.unref?.();
}
function draftBranch(branch, schema) {
  if (!schema) return pendingDraft?.[branch] ?? null;
  const allowed = draftFieldTypes[branch];
  const fields = schema.fields.filter((field) => allowed[field.id] === field.type);
  const result = {
    fieldTypes: Object.fromEntries(fields.map((field) => [field.id, field.type])),
    values: Object.fromEntries(fields.map((field) => [
      field.id, state.checkoutDetails[branch][field.id],
    ])),
  };
  if (branch === 'contact' && legacyContactName) {
    result.fieldTypes.fullName = 'text';
    result.values.fullName = legacyContactName;
  }
  return result;
}
function saveCustomerDraft(associatedOrderId) {
  if (!draftSource || draftSuppressed) return;
  expireDraft();
  if (associatedOrderId !== undefined && draftCreatedAt === null) return;
  const orderId = associatedOrderId === undefined ? draftOrderId : associatedOrderId;
  if (draftCreatedAt === null) draftCreatedAt = Date.now();
  const value = {
    version: 3,
    source: draftSource,
    checkoutId: orderId,
    createdAt: draftCreatedAt,
    expiresAt: draftCreatedAt + draftLifetimeMs,
    contact: draftBranch('contact', contactSchema),
    deliveryAddress: draftBranch('deliveryAddress', addressConfigurations.delivery.schema),
    billingAddress: draftBranch('billingAddress', addressConfigurations.billing.schema),
    billingSameAsDelivery: state.checkoutDetails.billingSameAsDelivery,
  };
  const serialized = JSON.stringify(value);
  if (serialized === lastDraft) { draftOrderId = orderId; return; }
  const result = draftPersistence.write(draftSource, value);
  if (result.status === 'success') {
    draftOrderId = orderId;
    lastDraft = serialized;
    draftClearPending = false;
  }
  scheduleDraftExpiry();
  draftDiagnostic({ writeStatus: result.status, expiresAt: value.expiresAt });
}
export function initializeCheckoutDraft() {
  if (draftSource) { expireDraft(); return state; }
  const selection = productServiceResolver.resolveSourceSelection();
  if (!selection.explicit) throw new Error('Explicit source required for Checkout recovery.');
  draftSource = selection.source;
  const result = draftPersistence.read(draftSource);
  pendingDraft = result.data;
  legacyContactName = typeof pendingDraft?.contact?.values.fullName === 'string'
    ? pendingDraft.contact.values.fullName : '';
  draftCreatedAt = pendingDraft?.createdAt ?? null;
  draftOrderId = pendingDraft?.checkoutId ?? null;
  draftDiagnostic({ readStatus: result.status, expiresAt: pendingDraft?.expiresAt ?? null });
  restoreDraftBranch('contact', contactSchema);
  if (pendingDraft && !editedBranches.has('billingSameAsDelivery')) {
    publish({
      checkoutDetails: Object.freeze({
        ...state.checkoutDetails, billingSameAsDelivery: pendingDraft.billingSameAsDelivery,
      }),
    });
  }
  restoreDraftBranch('deliveryAddress', addressConfigurations.delivery.schema);
  restoreDraftBranch('billingAddress', addressConfigurations.billing.schema);
  scheduleDraftExpiry();
  return state;
}
export function retryCheckoutDraft() {
  if (draftClearPending) {
    const result = draftPersistence.clear(draftSource);
    draftClearPending = result.status !== 'success';
    return draftDiagnostic({ writeStatus: result.status });
  }
  if (draftCreatedAt === null && !editedBranches.size
    && ['storage-error', 'storage-unavailable'].includes(state.checkoutDraft.readStatus)) {
    restoredBranches.clear();
    draftSource = null;
    return initializeCheckoutDraft();
  }
  if (draftCreatedAt !== null || editedBranches.size) saveCustomerDraft();
  return state;
}

export function associateOrderDraft(orderId) {
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)) return false;
  if (!draftSource || draftCreatedAt === null) return false;
  expireDraft();
  if (draftCreatedAt === null) return false;
  if (draftOrderId === orderId) return true;
  saveCustomerDraft(orderId);
  return draftOrderId === orderId && state.checkoutDraft.writeStatus === 'success';
}

export function getConfirmedDeliveryDetails(orderId) {
  if (!draftSource || draftOrderId !== orderId || draftCreatedAt === null) return null;
  expireDraft();
  if (draftCreatedAt === null) return null;
  const branch = addressConfigurations.delivery.schema
    ? draftBranch('deliveryAddress', addressConfigurations.delivery.schema)
    : pendingDraft?.deliveryAddress;
  return branch?.values ?? null;
}

export function getConfirmedContactDetails(orderId) {
  if (!draftSource || draftOrderId !== orderId || draftCreatedAt === null) return null;
  expireDraft();
  if (draftCreatedAt === null) return null;
  const branch = contactSchema ? draftBranch('contact', contactSchema) : pendingDraft?.contact;
  if (!branch?.values) return null;
  return Object.freeze({
    fullName: contactFullName(branch.values),
  });
}

export function getLegacyContactName() {
  return legacyContactName;
}
/** @param {import('../models/forms').FormSchema} source @param {symbol} owner */
export function initializeContactDetails(source, owner) {
  if (typeof owner !== 'symbol') throw new TypeError('A Contact instance token is required.');
  if (!productServiceResolver.resolveSourceSelection().explicit) {
    throw new TypeError('Contact requires an explicit catalogue source.');
  }
  const schema = prepareContactSchema(source);
  const same = contactSchema && contactSchemaKey(contactSchema) === contactSchemaKey(schema);
  if (!same && [...contactOwners].some((token) => token !== owner)) {
    throw new TypeError('Conflicting Contact configurations are active.');
  }
  const previous = state.checkoutDetails.contact;
  if (typeof previous.fullName === 'string' && previous.fullName) legacyContactName = previous.fullName;
  const retained = Object.fromEntries(schema.fields.filter(
    (field) => Object.hasOwn(previous, field.id),
  ).map((field) => [field.id, previous[field.id]]));
  const values = initializeValues(schema, retained);
  contactSchema = schema;
  contactOwners.add(owner);
  const unchanged = Object.keys(previous).length === Object.keys(values).length
    && Object.keys(values).every((id) => values[id] === previous[id]);
  if (!unchanged) {
    publish({
      checkoutDetails: Object.freeze({ ...state.checkoutDetails, contact: values }),
    });
  }
  restoreDraftBranch('contact', schema);
  return state;
}

/** @param {symbol} owner */
export function releaseContactDetails(owner) {
  contactOwners.delete(owner);
}

export function getContactSchema() {
  return contactSchema;
}

/** @param {import('../models/forms').FormValues} patch */
export function setContactDetails(patch) {
  if (!contactSchema) throw new Error('Initialize Contact configuration first.');
  if (!isRecord(patch)) throw new TypeError('Contact updates must be a value record.');
  if (Reflect.ownKeys(patch).some((id) => typeof id !== 'string'
    || !contactSchema.fields.some((field) => field.id === id))) {
    throw new TypeError('Unknown Contact field.');
  }
  const previous = state.checkoutDetails.contact;
  const values = initializeValues(contactSchema, { ...previous, ...patch });
  if (Object.keys(values).every((id) => values[id] === previous[id])) return state;
  if (!draftSuppressed) draftOrderId = null;
  publish({ checkoutDetails: Object.freeze({ ...state.checkoutDetails, contact: values }) });
  if (!draftSuppressed) { editedBranches.add('contact'); saveCustomerDraft(); }
  return state;
}

export function resetContactDetails() {
  if (!contactSchema) return state;
  legacyContactName = '';
  return setContactDetails(initializeValues(contactSchema));
}

/** @param {import('../models/forms').FormSchema} source @param {symbol} owner */
export function initializeDeliveryAddressDetails(source, owner, type = 'delivery') {
  const configuration = addressConfiguration(type);
  const { branch, owners, schema: previousSchema } = configuration;
  if (typeof owner !== 'symbol') throw new TypeError('An Address instance token is required.');
  if (!productServiceResolver.resolveSourceSelection().explicit) {
    throw new TypeError('Address requires an explicit catalogue source.');
  }
  const schema = prepareAddressSchema(source);
  const same = previousSchema && formSchemaKey(previousSchema) === formSchemaKey(schema);
  if (!same && [...owners].some((token) => token !== owner)) {
    throw new TypeError('Conflicting Address configurations are active.');
  }
  const previous = state.checkoutDetails[branch];
  const retained = Object.fromEntries(
    schema.fields.filter((field) => Object.hasOwn(previous, field.id))
      .map((field) => [field.id, previous[field.id]]),
  );
  const values = initializeValues(schema, retained);
  assertAddressGeography(values, false);
  configuration.schema = schema;
  owners.add(owner);
  const unchanged = Object.keys(previous).length === Object.keys(values).length
    && Object.keys(values).every((id) => values[id] === previous[id]);
  if (!unchanged) {
    publish({
      checkoutDetails: Object.freeze({ ...state.checkoutDetails, [branch]: values }),
    });
  }
  restoreDraftBranch(branch, schema);
  return state;
}

/** @param {symbol} owner */
export function releaseDeliveryAddressDetails(owner, type = 'delivery') {
  addressConfiguration(type).owners.delete(owner);
}

export function getDeliveryAddressSchema(type = 'delivery') {
  return addressConfiguration(type).schema;
}

/** @param {import('../models/forms').FormValues} patch */
export function setDeliveryAddressDetails(patch, type = 'delivery') {
  const { branch, schema } = addressConfiguration(type);
  if (!schema) throw new Error('Initialize Address configuration first.');
  const previous = state.checkoutDetails[branch];
  const values = applyAddressPatch(schema, previous, patch, !draftSuppressed);
  if (Object.keys(values).every((id) => values[id] === previous[id])) return state;
  if (!draftSuppressed) draftOrderId = null;
  publish({
    checkoutDetails: Object.freeze({ ...state.checkoutDetails, [branch]: values }),
  });
  if (!draftSuppressed) { editedBranches.add(branch); saveCustomerDraft(); }
  return state;
}

export function resetDeliveryAddressDetails(type = 'delivery') {
  const schema = getDeliveryAddressSchema(type);
  return schema ? setDeliveryAddressDetails(initializeValues(schema), type) : state;
}

export function setBillingSameAsDelivery(value) {
  if (typeof value !== 'boolean') throw new TypeError('Billing preference must be boolean.');
  if (value === state.checkoutDetails.billingSameAsDelivery) return state;
  if (!draftSuppressed) draftOrderId = null;
  publish({
    checkoutDetails: Object.freeze({ ...state.checkoutDetails, billingSameAsDelivery: value }),
  });
  if (!draftSuppressed) { editedBranches.add('billingSameAsDelivery'); saveCustomerDraft(); }
  return state;
}

restoreDraftBranch = (branch, schema) => {
  if (!draftSource || !schema || restoredBranches.has(branch)) return;
  restoredBranches.add(branch);
  const saved = pendingDraft?.[branch];
  if (!saved || editedBranches.has(branch)) return;
  const values = {};
  let partial = false;
  Object.entries(saved.values).forEach(([id, value]) => {
    if (branch === 'contact' && id === 'fullName') return;
    const field = schema.fields.find((item) => item.id === id);
    if (!field || field.type !== saved.fieldTypes[id]) { partial = true; return; }
    const options = field.optionsRef ? schema.optionSets[field.optionsRef] : null;
    const dynamicGeography = branch !== 'contact' && ['country', 'state', 'city'].includes(id);
    values[id] = !dynamicGeography && options && value
      && !options.some((option) => option.value === value) ? '' : value;
    if (values[id] !== value) partial = true;
  });
  draftSuppressed = true;
  try {
    if (branch === 'contact') {
      setContactDetails(values);
      validateContactDetails(state.checkoutDetails.contact, schema);
    } else {
      const type = branch === 'billingAddress' ? 'billing' : 'delivery';
      const {
        country, state: region, city, ...other
      } = values;
      setDeliveryAddressDetails(other, type);
      [['country', country], ['state', region], ['city', city]].forEach(([id, value]) => {
        if (value === undefined) return;
        try { setDeliveryAddressDetails({ [id]: value }, type); } catch { partial = true; }
      });
      validateAddressDetails(state.checkoutDetails[branch], schema);
    }
  } finally { draftSuppressed = false; }
  if (partial) draftDiagnostic({ readStatus: 'partial' });
};

export function clearCheckoutDetails() {
  if (!draftSource) return state;
  draftOrderId = null;
  draftSuppressed = true;
  try {
    resetContactDetails(); resetDeliveryAddressDetails(); resetDeliveryAddressDetails('billing');
    setBillingSameAsDelivery(true);
  } finally { draftSuppressed = false; }
  clearTimeout(draftTimer);
  pendingDraft = null;
  legacyContactName = '';
  draftCreatedAt = null;
  draftOrderId = null;
  lastDraft = '';
  editedBranches.clear();
  const result = draftPersistence.clear(draftSource);
  draftClearPending = result.status !== 'success';
  return draftDiagnostic({ readStatus: 'empty', writeStatus: result.status, expiresAt: null });
}

export function getProductSourceSelection() {
  return productServiceResolver.getSourceSelection();
}

export function resolveProductSourceSelection() {
  return productServiceResolver.resolveSourceSelection();
}

export function subscribe(listener) {
  if (typeof listener !== 'function') throw new TypeError('A subscriber must be a function.');
  const subscriber = (snapshot) => {
    try {
      listener(snapshot);
      return true;
    } catch {
      return false;
    }
  };
  subscribers.add(subscriber);
  subscriber(state);
  return () => subscribers.delete(subscriber);
}

export function initialize() {
  if (state.status === 'ready') return Promise.resolve(state);
  if (initialization) return initialization;

  /** @type {Promise<readonly import('../models/product').Product[]>} */
  let request;
  try {
    request = productServiceResolver.getService().loadProducts();
  } catch (error) {
    request = Promise.reject(error);
  }
  initialization = request.then(hydrateCommerce, (error) => {
    initialization = null;
    const failure = error instanceof ProductServiceError ? error : new ProductServiceError(
      'INVALID_DATA',
      'Unable to resolve or load the product catalogue.',
    );
    publish({
      status: 'error',
      error: Object.freeze({
        code: failure.code, message: failure.message, status: failure.status,
      }),
    });
    throw error;
  });
  publish({
    status: 'loading',
    error: null,
    selectedCurrency: currencyPreference.getCurrency(),
    currencySource: currencyPreference.getSource(),
  });
  return initialization;
}

export function refreshProducts() {
  if (state.status !== 'ready') return initialize();
  if (refreshRequest) return refreshRequest;
  refreshRequest = Promise.resolve()
    .then(() => productServiceResolver.getService().refreshProducts())
    .then((products) => {
      const catalogue = new Map(products.map((product) => [product.id, product]));
      let changed = false;
      const cart = state.cart.map((entry) => {
        const product = catalogue.get(entry.productId);
        let price = null;
        if (product) {
          try {
            price = canonicalPriceMinor(resolveCartProduct(product, entry.variantId).price);
          } catch { /* Keep unresolved lines for review. */ }
        }
        if (entry.referenceUnitPriceMinor !== null || price === null) return entry;
        changed = true;
        return Object.freeze({ ...entry, referenceUnitPriceMinor: price });
      });
      refreshRequest = null;
      return publish({
        products,
        ...(changed ? { cart: Object.freeze(cart) } : {}),
        catalogueRefresh: Object.freeze({ status: 'ready', error: null }),
      }, changed);
    }, () => {
      refreshRequest = null;
      publish({
        catalogueRefresh: Object.freeze({
          status: 'error', error: 'The catalogue could not be verified. Please retry.',
        }),
      });
      throw new Error('The catalogue could not be verified.');
    });
  publish({ catalogueRefresh: Object.freeze({ status: 'loading', error: null }) });
  return refreshRequest;
}

/** @param {import('../models/currency').CurrencyCode} code */
export function setCurrency(code) {
  return publish({
    selectedCurrency: currencyPreference.setCurrency(code),
    currencySource: currencyPreference.getSource(),
  });
}

export function clearCurrencyPreference() {
  return publish({
    selectedCurrency: currencyPreference.clearPreference(),
    currencySource: currencyPreference.getSource(),
  });
}

export function applyFilters(criteria) {
  if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)
    || Reflect.ownKeys(criteria).some((key) => !filterKeys.includes(key))) {
    throw new TypeError('Filters must be an object containing supported filter fields.');
  }
  const filters = Object.fromEntries(filterKeys.map((key) => [key, state[key]]));
  filterKeys.forEach((key) => {
    if (Object.prototype.propertyIsEnumerable.call(criteria, key)) filters[key] = criteria[key];
  });
  if (typeof filters.searchQuery !== 'string') throw new TypeError('Search query must be a string.');
  filters.searchQuery = filters.searchQuery.trim();
  filters.selectedCategories = normalizeOptions(
    filters.selectedCategories,
    state.selectedCategories,
  );
  filters.selectedBrands = normalizeOptions(filters.selectedBrands, state.selectedBrands);
  filters.selectedAvailability = normalizeOptions(
    filters.selectedAvailability,
    state.selectedAvailability,
  );
  if (filters.selectedAvailability.some((value) => !['in-stock', 'out-of-stock'].includes(value))) {
    throw new TypeError('Availability selections must be in-stock or out-of-stock.');
  }
  ['minPrice', 'maxPrice'].forEach((key) => {
    const value = filters[key];
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      throw new TypeError('Price bounds must be null or finite nonnegative numbers.');
    }
  });
  if (filters.minPrice !== null && filters.maxPrice !== null
    && filters.minPrice > filters.maxPrice) {
    throw new RangeError('Minimum price cannot exceed maximum price.');
  }
  return publish(filters);
}

export function clearFilters() {
  return applyFilters({
    searchQuery: '',
    selectedCategories: emptyValues,
    selectedBrands: emptyValues,
    selectedAvailability: emptyValues,
    minPrice: null,
    maxPrice: null,
  });
}

export function setSort(value) {
  if (!sortValues.includes(value)) throw new RangeError('Unsupported sorting preference.');
  return publish({ sort: value });
}

export function setComparisonSelected(id, selected) {
  if (typeof id !== 'string' || !id.trim() || id !== id.trim()) {
    throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
  }
  if (typeof selected !== 'boolean') throw new TypeError('Selected must be a boolean.');
  if (state.status !== 'ready') throw new Error('Initialize the catalogue before selecting products.');
  if (!state.products.some((product) => product.id === id)) throw new RangeError('Unknown product ID.');

  const alreadySelected = state.comparisonIds.includes(id);
  if (selected && alreadySelected) throw new RangeError('Product is already selected for comparison.');
  if (!selected && !alreadySelected) return state;
  if (selected && state.comparisonIds.length >= state.comparisonLimit) {
    throw new RangeError('A maximum of 3 products can be compared.');
  }
  const comparisonIds = selected
    ? [...state.comparisonIds, id]
    : state.comparisonIds.filter((productId) => productId !== id);
  return publish({ comparisonIds: Object.freeze(comparisonIds) });
}

export function clearComparison() {
  if (state.comparisonIds.length === 0) return state;
  return publish({ comparisonIds: emptyValues });
}

/** @param {string} productId */
function requireCommerceProduct(productId) {
  if (typeof productId !== 'string' || !productId.trim() || productId !== productId.trim()) {
    throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
  }
  if (state.status !== 'ready') throw new Error('Initialize the catalogue before selecting products.');
  const product = state.products.find((entry) => entry.id === productId);
  if (!product) throw new RangeError('Unknown product ID.');
  return product;
}

/** @param {number} quantity */
function requireCartQuantity(quantity) {
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new TypeError('Cart quantity must be a positive safe integer.');
  }
}

/** @param {string} productId @param {number} quantity @param {string} [variantId] */
export function addToCart(productId, quantity, variantId) {
  const base = requireCommerceProduct(productId);
  const normalized = normalizeCartVariantId(base, variantId);
  const product = resolveCartProduct(base, normalized);
  const identity = cartIdentity(productId, normalized);
  requireCartQuantity(quantity);
  const previous = state.cart.find((entry) => (
    cartIdentity(entry.productId, entry.variantId) === identity
  ));
  const total = (previous?.quantity ?? 0) + quantity;
  if (!Number.isSafeInteger(total)) throw new RangeError('Aggregate cart quantity is unsafe.');
  requireCartStock(product, selectProductCartQuantity(state.cart, productId) + quantity);
  const entry = Object.freeze({
    productId,
    ...(normalized === undefined ? {} : { variantId: normalized }),
    quantity: total,
    referenceUnitPriceMinor: previous?.referenceUnitPriceMinor
      ?? canonicalPriceMinor(product.price),
  });
  const cart = previous
    ? state.cart.map((value) => (value === previous ? entry : value))
    : [...state.cart, entry];
  return publish({
    cart: Object.freeze(cart),
    savedForLater: Object.freeze(state.savedForLater.filter((value) => (
      cartIdentity(value.productId, value.variantId) !== identity
    ))),
  }, true);
}

/** @param {string} productId @param {number} quantity @param {string} [variantId] */
export function setCartQuantity(productId, quantity, variantId) {
  if (typeof productId !== 'string' || !productId.trim() || productId !== productId.trim()) {
    throw new TypeError('Invalid product ID.');
  }
  if (state.status !== 'ready') throw new Error('Initialize the catalogue first.');
  const product = state.products.find((entry) => entry.id === productId);
  requireCartQuantity(quantity);
  const identity = cartIdentity(productId, variantId);
  const previous = state.cart.find((entry) => (
    cartIdentity(entry.productId, entry.variantId) === identity
  ));
  if (!previous) throw new RangeError('Product is not in the cart.');
  if (quantity >= previous.quantity) {
    if (!product) throw new RangeError('Product is unavailable.');
    requireCartStock(
      resolveCartProduct(product, variantId),
      selectProductCartQuantity(state.cart, productId) - previous.quantity + quantity,
    );
  }
  if (previous.quantity === quantity) return state;
  const entry = Object.freeze({ ...previous, quantity });
  return publish({
    cart: Object.freeze(state.cart.map((value) => (value === previous ? entry : value))),
  }, true);
}

/** @param {string} productId @param {string} [variantId] */
export function removeFromCart(productId, variantId) {
  if (typeof productId !== 'string' || !productId.trim() || productId !== productId.trim()) {
    throw new TypeError('Invalid product ID.');
  }
  if (state.status !== 'ready') throw new Error('Initialize the catalogue first.');
  const identity = cartIdentity(productId, variantId);
  if (!state.cart.some((entry) => cartIdentity(entry.productId, entry.variantId) === identity)) {
    requireCommerceProduct(productId);
    return state;
  }
  return publish({
    cart: Object.freeze(state.cart.filter((entry) => (
      cartIdentity(entry.productId, entry.variantId) !== identity
    ))),
  }, true);
}

export function clearPurchasedCartOnce(orderId, lines) {
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)
    || !Array.isArray(lines) || !lines.length
    || lines.some((line) => typeof line?.productId !== 'string'
      || (line.variantId !== undefined && (typeof line.variantId !== 'string'
        || !/^[A-Za-z0-9_-]{1,80}$/.test(line.variantId)))
      || !Number.isSafeInteger(line.quantity) || line.quantity < 1)) return false;
  const selection = productServiceResolver.resolveSourceSelection();
  if (!selection.explicit) return false;
  const markerKey = `product-discovery.completed-cart.v1.${selection.source}`;
  let storage;
  let marker;
  try {
    storage = window.sessionStorage;
    const raw = storage.getItem(markerKey);
    marker = raw === null ? { version: 1, source: selection.source, orders: {} } : JSON.parse(raw);
    if (!isRecord(marker) || Object.keys(marker).length !== 3 || marker.version !== 1
      || marker.source !== selection.source || !isRecord(marker.orders)) return false;
  } catch { return false; }

  const saved = commerceHydrated ? null : commercePersistence.read(selection.source);
  if (saved && !['success', 'empty'].includes(saved.status)) return false;
  const sourceCart = commerceHydrated ? state.cart : (saved?.data?.cart ?? []);
  const sameCart = (first, second) => JSON.stringify(first) === JSON.stringify(second);
  let order = marker.orders[orderId];
  if (order) {
    if (!isRecord(order) || Object.keys(order).length !== 3
      || typeof order.completed !== 'boolean'
      || !Array.isArray(order.before) || !Array.isArray(order.after)) return false;
    if (order.completed) return true;
    if (sameCart(sourceCart, order.after)) {
      order.completed = true;
      try { storage.setItem(markerKey, JSON.stringify(marker)); } catch { return false; }
      return true;
    }
    if (!sameCart(sourceCart, order.before)) return false;
  } else {
    const quantities = new Map(lines.map(({ productId, variantId, quantity }) => [
      cartIdentity(productId, variantId), quantity,
    ]));
    if (quantities.size !== lines.length) return false;
    const nextCart = sourceCart.flatMap((entry) => {
      const remaining = entry.quantity
        - (quantities.get(cartIdentity(entry.productId, entry.variantId)) ?? 0);
      return remaining > 0 ? [Object.freeze({ ...entry, quantity: remaining })] : [];
    });
    order = { before: [...sourceCart], after: nextCart, completed: false };
    marker.orders[orderId] = order;
    try { storage.setItem(markerKey, JSON.stringify(marker)); } catch { return false; }
  }

  if (!sameCart(sourceCart, order.after)) {
    const wishlistIds = commerceHydrated ? state.wishlistIds : saved?.data?.wishlistIds ?? [];
    const savedForLater = commerceHydrated ? state.savedForLater : saved?.data?.savedForLater ?? [];
    const payload = {
      version: 3,
      source: selection.source,
      cart: order.after,
      wishlistIds,
      savedForLater,
    };
    const result = commercePersistence.write(selection.source, payload);
    if (result.status !== 'success') return false;
    if (commerceHydrated) {
      unsavedCommerce = false;
      publish({
        cart: Object.freeze(order.after),
        commercePersistence: Object.freeze({
          readStatus: state.commercePersistence.readStatus,
          writeStatus: 'success',
        }),
      });
    }
  }
  order.completed = true;
  try {
    storage.setItem(markerKey, JSON.stringify(marker));
  } catch { return false; }
  return true;
}

export function clearCart() {
  if (!commerceHydrated) cartClearedBeforeHydration = true;
  if (state.cart.length === 0) return state;
  return publish({ cart: emptyValues }, true);
}

/** @param {string} productId @param {boolean} selected */
export function setWishlistSelected(productId, selected) {
  if (typeof selected !== 'boolean') throw new TypeError('Selected must be a boolean.');
  requireCommerceProduct(productId);
  if (state.wishlistIds.includes(productId) === selected) return state;
  const wishlistIds = selected
    ? [...state.wishlistIds, productId]
    : state.wishlistIds.filter((id) => id !== productId);
  return publish({ wishlistIds: Object.freeze(wishlistIds) }, true);
}

export function clearWishlist() {
  if (!commerceHydrated) wishlistClearedBeforeHydration = true;
  if (state.wishlistIds.length === 0) return state;
  return publish({ wishlistIds: emptyValues }, true);
}

export function moveCartItemToSaved(productId, variantId) {
  const identity = cartIdentity(productId, variantId);
  const entry = state.cart.find((value) => (
    cartIdentity(value.productId, value.variantId) === identity
  ));
  if (state.status !== 'ready' || !entry) {
    throw new RangeError('Product is not in the cart.');
  }
  return publish({
    cart: Object.freeze(state.cart.filter((value) => value !== entry)),
    savedForLater: Object.freeze([...state.savedForLater, Object.freeze({
      productId, ...(entry.variantId === undefined ? {} : { variantId: entry.variantId }),
    })]),
  }, true);
}

export function restoreSavedItem(productId, variantId) {
  const identity = cartIdentity(productId, variantId);
  if (!state.savedForLater.some((entry) => (
    cartIdentity(entry.productId, entry.variantId) === identity
  ))) throw new RangeError('Product is not saved.');
  return addToCart(productId, 1, variantId);
}

export function removeSavedItem(productId, variantId) {
  const identity = cartIdentity(productId, variantId);
  return publish({
    savedForLater: Object.freeze(state.savedForLater.filter((entry) => (
      cartIdentity(entry.productId, entry.variantId) !== identity
    ))),
  }, true);
}

export function acknowledgeCartPriceChange(productId, expectedPriceMinor, variantId) {
  const product = resolveCartProduct(requireCommerceProduct(productId), variantId);
  const price = canonicalPriceMinor(product.price);
  if (price === null || price !== expectedPriceMinor) throw new RangeError('The price changed again. Please review it.');
  const entry = state.cart.find((line) => (
    cartIdentity(line.productId, line.variantId) === cartIdentity(productId, variantId)
  ));
  if (!entry) throw new RangeError('Product is not in the cart.');
  if (entry.referenceUnitPriceMinor === price) return state;
  return publish({
    cart: Object.freeze(state.cart.map((line) => (line === entry
      ? Object.freeze({ ...line, referenceUnitPriceMinor: price }) : line))),
  }, true);
}

function saveCheckout(preferences) {
  const selection = productServiceResolver.getSourceSelection();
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

export function initializeCheckoutPreferences(resume = false) {
  if (state.status !== 'ready') throw new Error('Initialize the catalogue first.');
  if (checkoutHydrated && (!resume || checkoutBlocked || checkoutUnsaved)) return state;
  const selection = productServiceResolver.getSourceSelection();
  if (!selection?.explicit) throw new Error('Explicit catalogue metadata is required.');
  const result = checkoutPersistence.read(selection.source);
  checkoutHydrated = true;
  checkoutBlocked = !['empty', 'success'].includes(result.status);
  savedCouponCode = result.data?.couponCode ?? null;
  couponRevision += 1;
  return publish({
    checkout: Object.freeze({
      shippingMethodId: result.data?.shippingMethodId ?? checkoutConfig.defaultShippingMethodId,
      appliedCoupon: null,
      coupon: Object.freeze({
        code: result.data?.couponCode ?? null,
        status: result.data?.couponCode ? 'idle' : 'none',
        fingerprint: null,
        message: '',
      }),
      persistence: Object.freeze({ readStatus: result.status, writeStatus: 'idle' }),
    }),
  });
}

export function setShippingMethod(id) {
  if (typeof id !== 'string') throw new TypeError('Shipping method must be an identifier.');
  if (!shippingMethods.some((method) => method.id === id)) {
    throw new RangeError('Unsupported shipping method.');
  }
  if (state.status !== 'ready' || !checkoutHydrated
    || !productServiceResolver.getSourceSelection()?.explicit) {
    throw new Error('Initialize the catalogue and checkout preferences first.');
  }
  if (state.checkout.shippingMethodId === id) return state;
  return publish({ checkout: saveCheckout({ ...state.checkout, shippingMethodId: id }) });
}

export function removeCoupon() {
  initializeCheckoutPreferences();
  couponRevision += 1;
  couponRequest = null;
  savedCouponCode = null;
  return publish({
    checkout: saveCheckout({
      ...state.checkout,
      appliedCoupon: null,
      coupon: Object.freeze({
        code: null, status: 'none', fingerprint: null, message: '',
      }),
    }),
  });
}

export function retryCheckoutPersistence(replaceUnreadable = false) {
  initializeCheckoutPreferences();
  if (checkoutBlocked && replaceUnreadable !== true) {
    throw new Error('Confirm replacement of unreadable checkout preferences first.');
  }
  checkoutBlocked = false;
  return publish({ checkout: saveCheckout(state.checkout) });
}

function validateCouponAttempt(code, fingerprint, revalidating = false) {
  const previousApplied = state.checkout.appliedCoupon;
  const { source } = productServiceResolver.getSourceSelection();
  couponRevision += 1;
  const revision = couponRevision;
  const hasItems = state.cart.length > 0;
  const calculation = calculateOrderTotals(state, null, state.checkout.shippingMethodId);
  const subtotalMinor = calculation.totals?.subtotal.minorUnits;
  const keepApplied = previousApplied?.fingerprint === fingerprint
    && validateCouponEligibility(previousApplied.definition, subtotalMinor).status === 'valid';
  couponRequest = Promise.resolve().then(() => couponService.validateCoupon(code, {
    source,
    fingerprint,
    hasItems,
    ...(subtotalMinor === undefined ? {} : { subtotalMinor }),
  })).then((result) => {
    if (revision !== couponRevision) return state;
    const appliedCoupon = result.status === 'valid'
      ? Object.freeze({
        definition: result.definition,
        fingerprint,
      }) : state.checkout.appliedCoupon;
    const preferences = {
      ...state.checkout,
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
    return publish({
      checkout: result.status === 'valid' || revalidating
        ? saveCheckout(preferences) : Object.freeze(preferences),
    });
  }, () => {
    if (revision !== couponRevision) return state;
    return publish({
      checkout: Object.freeze({
        ...state.checkout,
        coupon: Object.freeze({
          code,
          status: 'error',
          fingerprint,
          message: 'Coupon verification failed. Please apply it again to retry.',
        }),
      }),
    });
  });
  publish({
    checkout: Object.freeze({
      ...state.checkout,
      appliedCoupon: keepApplied ? previousApplied : null,
      coupon: Object.freeze({
        code, status: 'pending', fingerprint, message: 'Verifying coupon...',
      }),
    }),
  });
  return couponRequest;
}

export function applyCoupon(value) {
  initializeCheckoutPreferences();
  if (typeof value !== 'string') throw new TypeError('Enter a valid coupon code.');
  const code = value.trim().toUpperCase();
  const { source } = productServiceResolver.getSourceSelection();
  const fingerprint = cartFingerprint(state, source);
  if (!isCouponCode(code)) {
    couponRevision += 1;
    couponRequest = null;
    return Promise.resolve(publish({
      checkout: Object.freeze({
        ...state.checkout,
        coupon: Object.freeze({
          code: value,
          status: 'invalid',
          fingerprint,
          message: 'Enter a valid coupon code.',
        }),
      }),
    }));
  }
  if (state.checkout.coupon.code === code && state.checkout.coupon.status === 'pending'
    && state.checkout.coupon.fingerprint === fingerprint) {
    return couponRequest;
  }
  return validateCouponAttempt(code, fingerprint);
}

export function revalidateCoupon() {
  if (!checkoutHydrated || state.status !== 'ready') return Promise.resolve(state);
  const { appliedCoupon, coupon } = state.checkout;
  const code = appliedCoupon?.definition.code ?? coupon.code;
  if (!code) return Promise.resolve(state);
  const { source } = productServiceResolver.getSourceSelection();
  const fingerprint = cartFingerprint(state, source);
  if (coupon.code === code && coupon.status === 'pending' && coupon.fingerprint === fingerprint) {
    return couponRequest;
  }
  return validateCouponAttempt(code, fingerprint, true);
}

function reconcileCoupon(snapshot) {
  if (!checkoutHydrated || snapshot.status !== 'ready') return;
  const { source } = productServiceResolver.getSourceSelection();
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

subscribe(reconcileCoupon);
