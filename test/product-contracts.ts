import productDiscoveryConfig from '../scripts/config/product-discovery.js';
import currencyConfig, { supportedCurrencies } from '../scripts/config/currency.js';
import * as productService from '../scripts/services/product-service.js';
import type { CatalogueProduct, Product, DummyJSONProduct, DummyJSONResponse } from '../scripts/models/product';
import type { Currency, CurrencyCode, CurrencyDefinition, ExchangeRate, Money } from '../scripts/models/currency';
import type { PricingSnapshot, ProductPricingServiceContract } from '../scripts/models/product-discovery';
import type { ProductDiscoveryConfig, ProductDiscoveryState, ProductSourceSelection } from '../scripts/models/product-discovery';
import type { ProductServiceContract, NormalizedProductServiceContract, CurrencyServiceContract } from '../scripts/models/services';
import type { CartEntry, CommerceState, PersistedCommerce } from '../scripts/models/commerce';
import type { ProductRouteSelection, ProductDetailSnapshot, ProductDetailContext } from '../scripts/models/product-detail';
import { buildProductUrl, readProductRoute } from '../scripts/utils/product-navigation.js';
import createCommercePersistenceService from '../scripts/services/commerce-persistence-service.js';
import createProductDetailContext from '../scripts/controllers/product-detail-context.js';
import type { CommercePersistenceServiceContract, CommerceReadResult, CommerceWriteResult } from '../scripts/models/services';
import type { FormValues } from '../scripts/models/forms';
import type { ShippingPresentation } from '../scripts/models/checkout';
import { validateShippingPresentation } from '../scripts/config/shipping-presentation.js';
import validateCheckout from '../scripts/checkout/validation.js';
import type { CheckoutValidationInput, CheckoutValidationResult } from '../scripts/models/checkout';
import type { CheckoutDraft, OrderReadiness } from '../scripts/models/checkout';
import createCheckoutDraftService from '../scripts/services/checkout-draft-service.js';
import createPaymentService from '../scripts/services/payment-service.js';
import type { PaymentService, PaymentState, PaymentStatus, PaymentSubmissionInput } from '../scripts/models/payment';
import type { PaymentWorkflowOutcome, PaymentWorkflowOwner, PaymentRecoverySnapshot } from '../scripts/models/payment';
import createPaymentWorkflow from '../scripts/checkout/payment-workflow.js';
import createPaymentRecoveryService from '../scripts/services/payment-recovery-service.js';
import createPaymentCommands from '../scripts/state/internal/payment-commands.js';
import createCheckoutDetailsCommands from '../scripts/state/internal/checkout-details-commands.js';
import createCheckoutPreferencesCommands from '../scripts/state/internal/checkout-preferences-commands.js';
import createCheckoutPersistenceService from '../scripts/services/checkout-persistence-service.js';
import createCouponService, { cartFingerprint } from '../scripts/services/coupon-service.js';
import { calculateOrderTotals, calculateDisplayTotals, selectOrder } from '../scripts/selectors/order-selectors.js';
import type { CheckoutReadResult, CheckoutWriteResult } from '../scripts/models/services';
import type { CheckoutPreferences, CouponValidationResult, OrderCalculation, OrderTotals } from '../scripts/models/order';
import type { PaymentSubmissionResult, ApiErrorResponse, UpiQrResponse } from '../scripts/models/api';
import type { CompletedOrderLine } from '../scripts/models/order';
import { selectCart } from '../scripts/selectors/cart-selectors.js';
import * as appState from '../scripts/state/app-state.js';
import { selectProducts } from '../scripts/selectors/product-selectors.js';
import { isProductSource, productSources } from '../scripts/config/product-sources.js';
import type { ProductSource } from '../scripts/models/product';
import type { ProductVariantDefinition, ProductSku } from '../scripts/models/product';
import type { SwatchGroup } from '../components/swatch/swatch.types';
import {
  normalizeProductVariants, findMatchingSkus, resolveSelectedSku,
} from '../scripts/selectors/product-variant-selectors.js';

const skuDefinition: ProductVariantDefinition = {
  groups: [
    { id: 'color', label: 'Color', options: [{ id: 'red', label: 'Red', presentation: { kind: 'color', value: '#f00' } }] },
    { id: 'size', label: 'Size', options: [{ id: 'small', label: 'S', presentation: { kind: 'text' } }] },
  ],
  skus: [{ id: 'red-small', sku: 'MERCHANT-R-S', selections: { color: 'red', size: 'small' }, overrides: {} }],
  defaultSkuId: 'red-small',
  inventory: 'shared',
};
const skuProduct: Product = normalizeProductVariants(
  { id: 'fixture', name: 'Fixture', sourceCurrency: 'USD', price: 20 },
  skuDefinition, undefined,
);
const skuMatches: readonly ProductSku[] = findMatchingSkus(skuProduct, { color: 'red' });
const completeSku: ProductSku | null = resolveSelectedSku(skuProduct, { color: 'red', size: 'small' });
const swatchCompatibleAxis: SwatchGroup = skuDefinition.groups[0];
void [skuMatches, completeSku, swatchCompatibleAxis];

declare const sourceInput: unknown;
if (isProductSource(sourceInput)) {
  const source: ProductSource = sourceInput;
  const homepage: string = productSources[source].homepagePath;
  void homepage;
}
// @ts-expect-error Source definitions are immutable.
productSources.local.homepagePath = '/changed/';
// @ts-expect-error Only registered source identities are accepted.
const unsupportedSource: ProductSource = 'other';
void unsupportedSource;

const canonicalSnapshot: ProductDiscoveryState = appState.getState();
const initialization: Promise<ProductDiscoveryState> = appState.initialize();
const stopCanonicalSubscription: () => void = appState.subscribe((snapshot) => {
  const paymentOrderId: string | null = snapshot.payment.orderId;
  const products: readonly Product[] = snapshot.products;
  void [paymentOrderId, products];
});
const selectedCanonicalProducts: Product[] = selectProducts(canonicalSnapshot);
// @ts-expect-error Canonical payment state remains immutable.
canonicalSnapshot.payment.orderId = 'changed';
// @ts-expect-error Public sorting commands accept only supported sort values.
appState.setSort('unsupported');
void [initialization, stopCanonicalSubscription, selectedCanonicalProducts];

selectCart({
  products: [], cart: [], savedForLater: [], catalogueRefresh: { status: 'ready' },
}, { status: 'ready', amounts: {}, quote: null });
calculateOrderTotals({ products: [], cart: [] });
cartFingerprint({ products: [], cart: [] }, 'local');
createCouponService().validateCoupon('COUPON', { source: 'local', hasItems: true });

declare const submissionResult: PaymentSubmissionResult;
if (submissionResult.status === 'successful') {
  const orderId: string = submissionResult.orderId;
  const completedOrder = submissionResult.order.lines;
  void [orderId, completedOrder];
} else {
  const noOrderId: null = submissionResult.orderId;
  void noOrderId;
}
// @ts-expect-error Success requires an order.
const missingCompletedOrder: PaymentSubmissionResult = {
  submissionId: 'fixture', status: 'successful', orderId: 'fixture', updatedAt: 0,
};
declare const completedLine: CompletedOrderLine;
const defaultVariantLine: CompletedOrderLine = {
  ...completedLine, variantLabel: 'Default', sku: 'DEFAULT',
};
// @ts-expect-error Variant metadata is paired, including for the default variant.
const incompleteVariantLine: CompletedOrderLine = { ...completedLine, variantLabel: 'Default', sku: undefined };
const errorResponse: ApiErrorResponse = { code: 'FUTURE_VALIDATED_CODE' };
const qrResponse: UpiQrResponse = { imageDataUrl: 'data:image/png;base64,fixture' };
void [missingCompletedOrder, defaultVariantLine, incompleteVariantLine, errorResponse, qrResponse];

declare const workflowOutcome: PaymentWorkflowOutcome;
declare const workflowOwner: PaymentWorkflowOwner;
declare const recoverySnapshot: PaymentRecoverySnapshot;
if (workflowOutcome.kind === 'successful') {
  const completedOrder = workflowOutcome.order;
  const localCleanup: 'reconciled' | 'pending' = workflowOutcome.cart;
  void completedOrder;
  void localCleanup;
}
// @ts-expect-error A workflow cannot change payment state through its result.
workflowOutcome.kind = 'failed';
// @ts-expect-error Workflow ownership has no DOM dependency.
workflowOwner.element = document.body;
if (recoverySnapshot.ticket) {
  // @ts-expect-error Recovery tickets never contain customer or payment field values.
  recoverySnapshot.ticket.cardNumber = '4242424242424242';
}
void createPaymentWorkflow;
void createPaymentRecoveryService;

declare const commandState: ProductDiscoveryState;
const paymentCommands = createPaymentCommands({
  getState: () => commandState,
  publishPayment: (payment) => ({ ...commandState, payment }),
  resolveSourceSelection: () => ({ source: 'local', explicit: true }),
});
const checkedSubmission: Promise<import('../scripts/models/payment').PaymentSubmissionResult> =
  paymentCommands.checkPaymentSubmission('submission');
const completedPaymentOrder: Promise<import('../scripts/models/order').CompletedOrderSnapshot> =
  paymentCommands.loadCompletedOrder('order');
const loadedQr: Promise<string> = paymentCommands.loadUpiQr();
const resetPaymentState: ProductDiscoveryState = paymentCommands.resetPayment();
void checkedSubmission;
void completedPaymentOrder;
void loadedQr;
void resetPaymentState;

const detailsCommands = createCheckoutDetailsCommands({
  getState: () => commandState,
  publishDetails: (changes) => ({ ...commandState, ...changes }),
  resolveSourceSelection: () => ({ source: 'local', explicit: true }),
});
const initializedDraft: ProductDiscoveryState = detailsCommands.initializeCheckoutDraft();
const updatedContact: ProductDiscoveryState = detailsCommands.setContactDetails({ firstName: 'Example' });
const updatedAddress: ProductDiscoveryState =
  detailsCommands.setDeliveryAddressDetails({ addressLine1: 'Example' }, 'billing');
const confirmedDelivery: FormValues | null = detailsCommands.getConfirmedDeliveryDetails('order');
const confirmedContact: Readonly<{ fullName: string }> | null =
  detailsCommands.getConfirmedContactDetails('order');
const associatedDraft: boolean = detailsCommands.associateOrderDraft('order');
void initializedDraft;
void updatedContact;
void updatedAddress;
void confirmedDelivery;
void confirmedContact;
void associatedDraft;

const preferencesCommands = createCheckoutPreferencesCommands({
  getState: () => commandState,
  publishCheckout: (checkout) => ({ ...commandState, checkout }),
  getSourceSelection: () => ({ source: 'local', explicit: true }),
});
const initializedPreferences: ProductDiscoveryState =
  preferencesCommands.initializeCheckoutPreferences();
const selectedShipping: ProductDiscoveryState = preferencesCommands.setShippingMethod('express');
const couponAttempt: Promise<ProductDiscoveryState> | null = preferencesCommands.applyCoupon('COUPON');
const couponRevalidation: Promise<ProductDiscoveryState> | null = preferencesCommands.revalidateCoupon();
const reconciledCoupon: void = preferencesCommands.reconcileCoupon(commandState);
void initializedPreferences;
void selectedShipping;
void couponAttempt;
void couponRevalidation;
void reconciledCoupon;

const paymentService: PaymentService = createPaymentService();
const pendingPayment: PaymentStatus = 'processing';
declare const paymentState: PaymentState;
const currentPaymentStatus: PaymentStatus = paymentState.status;
const paymentInput: PaymentSubmissionInput = {
  source: 'local', items: [{ productId: 'P001', quantity: 1 }], shippingMethodId: 'standard',
  couponCode: null, expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 100 },
  payment: { method: 'card', outcome: 'success' },
  fulfillment: {
    recipientName: 'Synthetic Customer', email: 'synthetic@example.test', mobile: '+91 9876543210',
    deliveryAddress: { line1: 'Synthetic street', line2: '', city: 'Bengaluru', region: 'Karnataka',
      postalCode: '560001', countryCode: 'IN' },
  },
};
paymentService.submitOrder(paymentInput, '11111111-1111-4111-8111-111111111111');
const submittedPayment: Promise<import('../scripts/models/payment').PaymentSubmissionResult> =
  paymentCommands.submitPayment(paymentInput, 'submission', { service: paymentService, canSubmit: () => true });
void submittedPayment;
paymentService.getSubmission('11111111-1111-4111-8111-111111111111');
paymentService.getOrder('22222222-2222-4222-8222-222222222222');
// @ts-expect-error UPI IDs must stay in the browser and are never transmitted.
const upiIdSubmission: PaymentSubmissionInput = { ...paymentInput, expectedMoney: { currency: 'INR', fractionDigits: 2, minorUnits: 100 }, payment: { method: 'upi', option: 'id', id: 'demo@poc', outcome: 'success' } };
void upiIdSubmission;
// @ts-expect-error Payment status is a small POC outcome contract.
const inventedPaymentStatus: PaymentStatus = 'Paid';
// @ts-expect-error Payment state projections are readonly.
paymentState.status = 'successful';
void currentPaymentStatus;

declare const draftPayload: CheckoutDraft;
const draftService = createCheckoutDraftService();
draftService.write('local', draftPayload);
// @ts-expect-error Draft source identifiers cannot be arbitrary strings.
draftService.read('unknown');
// @ts-expect-error Stored customer drafts never contain totals.
draftPayload.total = 100;

declare const checkoutInput: CheckoutValidationInput;
const checkoutResult: CheckoutValidationResult = validateCheckout(checkoutInput);
const navigationDisabled: false = checkoutResult.navigationAllowed;
// @ts-expect-error Checkout validation never grants navigation permission.
checkoutResult.navigationAllowed = true;
// @ts-expect-error Section validity is derived and immutable.
checkoutResult.sections.shipping.valid = true;
// @ts-expect-error Required section status is an exact lifecycle contract.
checkoutInput.sections.shipping = 'accepted';

const shippingPresentation: readonly ShippingPresentation[] = validateShippingPresentation({});
// @ts-expect-error Presentation entries cannot carry business price overrides.
const shippingOverride: ShippingPresentation = { id: 'standard', label: 'Standard', description: 'Demo', icon: 'truck', priceMinor: 0 };
// @ts-expect-error Presentation icon identifiers are allowlisted.
const shippingIcon: ShippingPresentation = { id: 'standard', label: 'Standard', description: 'Demo', icon: 'user' };
// @ts-expect-error Validated presentation entries are immutable.
shippingPresentation[0].label = 'Changed';

const configuration: ProductDiscoveryConfig = productDiscoveryConfig;
const currentService: ProductServiceContract = productService;
const canonicalService: ProductServiceContract = {
  loadProducts: productService.loadProducts,
  getProductById: productService.getProductById,
};
const legacyCatalogue: Promise<readonly CatalogueProduct[]> = productService.getAllProducts();
const localProduct: CatalogueProduct = { id: 'P001', name: 'Local product', price: null };
const normalizedProduct: Product = { id: '1', name: 'API product', sourceCurrency: 'USD' };
const apiProduct: DummyJSONProduct = { id: 1, title: 'API product' };
const response: DummyJSONResponse = { products: [apiProduct], total: 1, skip: 0, limit: 30 };
const currency: Currency = { code: 'USD', fractionDigits: 2 };
const currencyCodes: readonly CurrencyCode[] = ['USD', 'INR', 'EUR', 'GBP'];
const currencyDefinitions: readonly CurrencyDefinition[] = supportedCurrencies;
const currencyDefinition: CurrencyDefinition = {
  code: 'USD', fractionDigits: 2, displayName: 'US Dollar', symbol: '$',
};
const compatibleCurrency: Currency = currencyDefinition;
const canonicalCurrency: CurrencyCode = currencyConfig.canonicalCurrency;
const fallbackCurrency: CurrencyCode = currencyConfig.fallbackCurrency;
const money: Money = { currency: 'USD', minorUnits: 999, fractionDigits: 2 };

declare const quote: ExchangeRate;
declare const currencyService: CurrencyServiceContract;
declare const normalizedService: NormalizedProductServiceContract;
declare const productPricing: ProductPricingServiceContract;

declare const checkoutPreferences: CheckoutPreferences;
const checkoutPersistence = createCheckoutPersistenceService();
const checkoutRead: CheckoutReadResult = checkoutPersistence.read('local');
const checkoutWrite: CheckoutWriteResult =
  checkoutPersistence.write('local', checkoutPreferences);
if (checkoutRead.status === 'success') {
  const restoredPreferences: CheckoutPreferences = checkoutRead.data;
  void restoredPreferences;
}
const couponService = createCouponService({
  loadConfiguration: () => ({ coupons: [] }),
  request: (code, context) => code.length > 0 && context.hasItems,
});
const asynchronousCouponService = createCouponService({
  loadConfiguration: async () => ({ coupons: [] }),
  request: async (code, context) => code.length > 0 && context.hasItems,
});
const fingerprint: string = cartFingerprint(commandState, 'local');
const couponValidation: Promise<CouponValidationResult> = couponService.validateCoupon('CODE', {
  source: 'local', fingerprint, hasItems: true,
});
const orderCalculation: OrderCalculation = calculateOrderTotals(commandState);
if (orderCalculation.status === 'ready') {
  const displayTotals: OrderTotals =
    calculateDisplayTotals([{ lineTotal: money }], orderCalculation.totals, quote, currencyService);
  void displayTotals;
}
const orderReadiness: OrderReadiness =
  selectOrder(commandState, null, commandState.checkout, currencyService);
void checkoutWrite;
void asynchronousCouponService;
void couponValidation;
void orderReadiness;

const listingPrice: string | null = productPricing.formatPrice(normalizedProduct.id, 'en');
const comparisonPrice: string | null = productPricing.formatPrice(normalizedProduct.id, 'en');
const filterThreshold: string | null = productPricing.formatUsd(300, 'en');
const comparisonDetails = productPricing.formatComparison(normalizedProduct.id, 'en');
if (comparisonDetails) {
  const originalPrice: string = comparisonDetails.original;
  // @ts-expect-error Formatted derived comparison values are immutable.
  comparisonDetails.savings = '$0.00';
}
const unsubscribePricing: () => void = productPricing.subscribe(snapshot => {
  const amount: Money | undefined = snapshot.amounts[normalizedProduct.id];
  if (snapshot.status === 'ready') {
    const actualCurrency: CurrencyCode = snapshot.quote.target;
  }
});
// @ts-expect-error Derived prices cannot replace canonical source prices.
productPricing.getSnapshot().amounts[normalizedProduct.id] = money;
// @ts-expect-error Derived comparison records cannot be replaced by consumers.
productPricing.getSnapshot().comparisons[normalizedProduct.id] = { current: money, original: money, savings: money, percentage: 1 };
// @ts-expect-error The block pricing lookup accepts a product ID, not a source price.
productPricing.formatPrice(300);

const pricing: PricingSnapshot = {
  status: 'ready', targetCurrency: 'INR', quote, error: null, revision: 1,
};
const converted: Money = currencyService.convertAmount(9.99, quote);
const formatted: string = currencyService.formatMoney(converted, 'en-IN');
const requestedRate: Promise<ExchangeRate> = currencyService.getRate('USD', 'INR');
const requestedProducts: Promise<readonly Product[]> = normalizedService.loadProducts();
const state: ProductDiscoveryState = {
  commerce: { mode: 'guest', status: 'ready', source: 'local', owner: null,
    backendRevision: null, stale: false, wishlistMetadata: {}, operation: null, failure: null,
    recoveryStatus: 'clear', blockReason: null },
  payment: paymentState,
  checkoutDraft: { readStatus: 'idle', writeStatus: 'idle', expiresAt: null },
  products: [normalizedProduct], status: 'ready', error: null, searchQuery: '',
  selectedCategories: [], selectedBrands: [], selectedAvailability: ['in-stock'],
  minPrice: null, maxPrice: null,
  sort: 'price-asc', comparisonIds: [], comparisonLimit: 3, selectedCurrency: 'USD',
  currencySource: 'visitor',
  checkoutDetails: {
    contact: { fullName: '', dynamicCheckbox: false },
    deliveryAddress: { country: '', landmark: '', leaveWithReception: false },
    billingAddress: {}, billingSameAsDelivery: true,
  },
  cart: [], wishlistIds: [], savedForLater: [],
  catalogueRefresh: { status: 'ready', error: null },
  commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
  checkout: {
    shippingMethodId: 'standard', appliedCoupon: null,
    coupon: { code: null, status: 'none', fingerprint: null, message: '' },
    persistence: { readStatus: 'idle', writeStatus: 'idle' },
  },
};
const appCommerce: CommerceState = state;
// @ts-expect-error Availability selections are immutable.
state.selectedAvailability.push('out-of-stock');
// @ts-expect-error Availability selections use the normalized filter values.
const invalidAvailability: ProductDiscoveryState['selectedAvailability'] = ['unknown'];
const contactValues: FormValues = state.checkoutDetails.contact;
const addressValues: FormValues = state.checkoutDetails.deliveryAddress;
// @ts-expect-error Address snapshots are immutable.
state.checkoutDetails.deliveryAddress.landmark = 'changed';
// @ts-expect-error Dynamic Contact drafts preserve string/boolean values, not numbers.
const invalidContactValues: FormValues = { arbitraryField: 123 };
// @ts-expect-error Contact snapshots are immutable.
state.checkoutDetails.contact.arbitraryField = 'changed';
const appCart: readonly CartEntry[] = state.cart;
const commerceReadStatus: 'idle' | CommerceReadResult['status'] = state.commercePersistence.readStatus;
const commerceWriteStatus: 'idle' | CommerceWriteResult['status'] = state.commercePersistence.writeStatus;
// @ts-expect-error Persistence diagnostics are readonly.
state.commercePersistence.writeStatus = 'success';
// @ts-expect-error Persistence diagnostics cannot be replaced.
state.commercePersistence = { readStatus: 'empty', writeStatus: 'idle' };
// @ts-expect-error Empty is a read result, not a write result.
const emptyWriteStatus: ProductDiscoveryState['commercePersistence'] = { readStatus: 'empty', writeStatus: 'empty' };
// @ts-expect-error App State cart entries are readonly.
state.cart[0].quantity = 2;
// @ts-expect-error App State cart collections are readonly.
state.cart.push({ productId: '1', quantity: 1 });
// @ts-expect-error App State wishlist collections are readonly.
state.wishlistIds.push('1');
// @ts-expect-error App State commerce properties are readonly.
state.cart = [];
const selectedCurrency: CurrencyCode = state.selectedCurrency;
// @ts-expect-error Currency provenance is readonly.
state.currencySource = 'fallback';
// @ts-expect-error Display currency selection is readonly.
state.selectedCurrency = 'EUR';
// @ts-expect-error Display currency must be supported.
const unsupportedSelection: ProductDiscoveryState = { ...state, selectedCurrency: 'JPY' };

function pricingQuote(snapshot: PricingSnapshot): ExchangeRate | null {
  if (snapshot.status === 'ready') {
    const readyQuote: ExchangeRate = snapshot.quote;
    return readyQuote;
  }
  const unavailableQuote: null = snapshot.quote;
  return unavailableQuote;
}

// @ts-expect-error Configuration cannot hold application state.
configuration.filters = {};
// @ts-expect-error Configuration defaults are readonly.
configuration.defaultListingPageSize = 10;
// @ts-expect-error Normalized products must retain source currency.
const missingCurrency: Product = { id: '1', name: 'API product' };
// @ts-expect-error Local optional nulls do not satisfy the normalized contract.
const nullablePrice: Product = { ...normalizedProduct, price: null };
// @ts-expect-error Normalized optional values are omitted, not explicitly undefined.
const undefinedPrice: Product = { ...normalizedProduct, price: undefined };
// @ts-expect-error Product identities are readonly.
normalizedProduct.id = '2';
// @ts-expect-error API identities are numeric before normalization.
const stringApiId: DummyJSONProduct = { id: '1', title: 'API product' };
// @ts-expect-error API response records are readonly.
response.products.push(apiProduct);
// @ts-expect-error A ready pricing snapshot requires an actual quote.
const missingQuote: PricingSnapshot = { ...pricing, quote: null };
// @ts-expect-error Non-ready pricing snapshots cannot expose a quote.
const loadingWithQuote: PricingSnapshot = { ...pricing, status: 'loading' };
// @ts-expect-error Pricing snapshots explicitly name the target/display currency.
pricing.currency;
// @ts-expect-error Application state cannot directly consume unnormalized local records.
const localState: ProductDiscoveryState = { ...state, products: [localProduct] };
// @ts-expect-error Application state cannot directly consume external API records.
const apiState: ProductDiscoveryState = { ...state, products: response.products };
// @ts-expect-error Compatibility aliases are not required by the canonical service contract.
canonicalService.getAllProducts();
// @ts-expect-error Monetary values are readonly.
money.minorUnits = 1;
// @ts-expect-error Shared selections are readonly.
state.comparisonIds.push('P002');
// @ts-expect-error Only the existing five sorting preferences are supported.
const unsupportedSort: ProductDiscoveryState = { ...state, sort: 'availability' };
// @ts-expect-error Phase One does not pretend pricing state is already implemented.
state.pricing;
// @ts-expect-error The current service returns catalogue records, not normalized USD products.
const prematurelyNormalized: NormalizedProductServiceContract = currentService;
// @ts-expect-error Only the four supported currency codes are accepted.
const unsupportedCurrency: CurrencyCode = 'JPY';
// @ts-expect-error Currency definitions retain the inherited readonly code.
currencyDefinition.code = 'EUR';
// @ts-expect-error Currency definitions retain the inherited readonly fraction digits.
currencyDefinition.fractionDigits = 0;
// @ts-expect-error Currency display names are readonly.
currencyDefinition.displayName = 'Changed';
// @ts-expect-error Currency symbols are readonly.
currencyDefinition.symbol = '?';
// @ts-expect-error The supported currency collection is readonly.
currencyDefinitions.push(currencyDefinition);
// @ts-expect-error Currency configuration is readonly.
currencyConfig.canonicalCurrency = 'GBP';
// @ts-expect-error Existing currency service signatures reject unsupported codes.
currencyService.getRate('USD', 'JPY');
// @ts-expect-error Formatting consumes Money, not a raw major-unit price.
currencyService.formatMoney(9.99);
// @ts-expect-error Formatting locale is an optional string.
currencyService.formatMoney(money, 123);

const cartEntry: CartEntry = { productId: 'P001', quantity: 2, referenceUnitPriceMinor: 12345 };
const commerce: CommerceState = { cart: [cartEntry], wishlistIds: ['P001'], savedForLater: [] };
const persistedCommerce: PersistedCommerce = { ...commerce, version: 3, source: 'local' };
const apiCommerce: PersistedCommerce = { ...commerce, version: 3, source: 'dummyjson' };
const productUrl: string = buildProductUrl('P001', 'local');
const productRoute: ProductRouteSelection = readProductRoute(productUrl);
declare const detailContext: ProductDetailContext;
const detail: ProductDetailSnapshot = detailContext.getSnapshot();
const detailRetry: Promise<ProductDetailSnapshot> = detailContext.retry();
const detailUnsubscribe: () => void = detailContext.subscribe(snapshot => {
  const sharedState: ProductDiscoveryState = snapshot.appState;
  const sharedPricing: PricingSnapshot = snapshot.pricing;
  if (snapshot.status === 'ready') {
    const selectedProduct: Product = snapshot.product;
    const id: string = snapshot.route.productId;
  } else {
    const absentProduct: null = snapshot.product;
  }
  if (snapshot.status === 'loading-error') {
    const failureCode: string = snapshot.error.code;
  }
});
const readyDetail: ProductDetailSnapshot = {
  status: 'ready', route: { status: 'selected', productId: '1', source: 'local' },
  product: normalizedProduct, error: null, appState: state,
  pricing: { ...pricing, amounts: { '1': money }, comparisons: {} },
  variantRevision: 0, variantSelections: {}, defaultVariantSelected: true,
  catalogueProduct: normalizedProduct, variantGroups: [], variantOptions: {},
  variantStatus: 'none', selectedSkuId: null, selectionSummary: '', canPurchase: true,
};
const missingDetail: ProductDetailSnapshot = {
  status: 'missing-id', route: { status: 'missing', productId: null }, product: null,
  error: null, appState: state, pricing: { ...pricing, amounts: {}, comparisons: {} }, variantRevision: 0,
};
const detailStatuses: Record<ProductDetailSnapshot['status'], true> = {
  loading: true, 'missing-id': true, 'invalid-id': true,
  'not-found': true, ready: true, 'loading-error': true,
  'configuration-required': true, 'invalid-configuration': true,
};
const loadingErrorDetail: ProductDetailSnapshot = {
  status: 'loading-error', route: { status: 'selected', productId: '1', source: 'local' },
  product: null, appState: state, pricing: { ...pricing, amounts: {}, comparisons: {} }, variantRevision: 0,
  error: { code: 'NETWORK_ERROR', message: 'Unable to load products.', status: null },
};
// @ts-expect-error PDP loading failures use the explicit loading-error discriminator.
const genericDetailError: ProductDetailSnapshot['status'] = 'error';
if (productRoute.status === 'selected') {
  const selectedId: string = productRoute.productId;
} else {
  const absentId: null = productRoute.productId;
}
// @ts-expect-error Cart entries are readonly.
cartEntry.quantity = 3;
// @ts-expect-error Cart arrays are readonly.
commerce.cart.push(cartEntry);
// @ts-expect-error Wishlist arrays are readonly.
commerce.wishlistIds.push('P002');
// @ts-expect-error Persisted payloads cannot contain prices.
const persistedPrice: PersistedCommerce = { ...persistedCommerce, price: 10 };
// @ts-expect-error Persisted payloads cannot contain products.
const persistedProducts: PersistedCommerce = { ...persistedCommerce, products: [normalizedProduct] };
// @ts-expect-error Future persistence versions require an explicit migration.
const futurePersistence: PersistedCommerce = { ...persistedCommerce, version: 4 };
// @ts-expect-error Source scoping uses the configured product sources only.
const unknownSource: PersistedCommerce = { ...persistedCommerce, source: 'other' };
// @ts-expect-error Selected IDs stay strings.
const numericRoute: ProductRouteSelection = { status: 'selected', productId: 101, source: 'local' };
// @ts-expect-error Missing routes cannot contain a product ID.
const missingWithId: ProductRouteSelection = { status: 'missing', productId: 'P001' };
// @ts-expect-error Ready detail snapshots require a normalized product.
const readyWithoutProduct: ProductDetailSnapshot = { ...readyDetail, product: null };
// @ts-expect-error Ready detail snapshots require a selected route.
const readyWithoutRoute: ProductDetailSnapshot = { ...readyDetail, route: { status: 'missing', productId: null } };
// @ts-expect-error Detail snapshots cannot mutate App State reference.
readyDetail.appState = state;
// @ts-expect-error Builder IDs cannot be numbers.
buildProductUrl(101, 'local');

const persistence: CommercePersistenceServiceContract = createCommercePersistenceService({
  getStorage: () => ({ getItem: () => null, setItem: () => {} }),
});
const restoredCommerce: CommerceReadResult = persistence.read('local');
const writtenCommerce: CommerceWriteResult = persistence.write('dummyjson', apiCommerce);
if (restoredCommerce.status === 'success') {
  const restoredPayload: PersistedCommerce = restoredCommerce.data;
} else {
  const absentPayload: null = restoredCommerce.data;
}
// @ts-expect-error Persistence source arguments use only the configured sources.
persistence.read('other');
declare const untrustedCommerce: unknown;
const checkedWrite: CommerceWriteResult = persistence.write('local', untrustedCommerce);
// @ts-expect-error Untrusted payloads do not relax source scoping.
persistence.write('other', untrustedCommerce);
void checkedWrite;
// @ts-expect-error Read result data is readonly.
restoredCommerce.data = persistedCommerce;

const detailStore = {
  getState: () => state,
  getProductSourceSelection: (): ProductSourceSelection => ({ source: 'local', explicit: true }),
  resolveProductSourceSelection: (): ProductSourceSelection => ({ source: 'local', explicit: true }),
  subscribe: (listener: (snapshot: ProductDiscoveryState) => void) => () => {},
  initialize: async () => state,
};
const liveDetail: ProductDetailContext = createProductDetailContext({
  store: detailStore, pricing: productPricing, readSource: () => ({ count: 1, value: 'local' }),
  url: new URL('https://example.com/product?productId=1&source=local'),
});
const liveDetailSnapshot: ProductDetailSnapshot = liveDetail.getSnapshot();
const retryDetail: Promise<ProductDetailSnapshot> = liveDetail.retry();
// @ts-expect-error Product links require an explicit expected source token.
buildProductUrl('1');
// @ts-expect-error Product links accept only known source identities.
buildProductUrl('1', 'other');
// @ts-expect-error The context must reuse a supplied existing pricing service.
createProductDetailContext({ store: detailStore, readSource: () => ({ count: 1, value: 'local' }) });
// @ts-expect-error The context requires its metadata reader even with store and pricing supplied.
createProductDetailContext({ store: detailStore, pricing: productPricing });
// @ts-expect-error The context requires the existing State owner even with pricing and reader supplied.
createProductDetailContext({ pricing: productPricing, readSource: () => ({ count: 1, value: 'local' }) });
const { resolveProductSourceSelection, ...inspectionOnlyStore } = detailStore;
// @ts-expect-error Passive inspection alone cannot establish the State resolver's source.
createProductDetailContext({ store: inspectionOnlyStore, pricing: productPricing, readSource: () => ({ count: 1, value: 'local' }) });
// @ts-expect-error Context subscribers receive readonly snapshots.
liveDetail.subscribe(snapshot => { snapshot.product = normalizedProduct; });