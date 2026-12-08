import productDiscoveryConfig from '../scripts/config/product-discovery.js';
import currencyConfig, { supportedCurrencies } from '../scripts/config/currency.js';
import * as productService from '../scripts/services/product-service.js';
import type { CatalogueProduct, Product, DummyJSONProduct, DummyJSONResponse } from '../scripts/models/product';
import type { Currency, CurrencyCode, CurrencyDefinition, ExchangeRate, Money, PricingSnapshot } from '../scripts/models/currency';
import type { ProductDiscoveryConfig, ProductDiscoveryState, ProductSourceSelection } from '../scripts/models/product-discovery';
import type { ProductServiceContract, NormalizedProductServiceContract, CurrencyServiceContract, ProductPricingServiceContract } from '../scripts/models/services';
import type { CartEntry, CommerceState, PersistedCommerce } from '../scripts/models/commerce';
import type { ProductRouteSelection, ProductDetailSnapshot, ProductDetailContext } from '../scripts/models/product-detail';
import { buildProductUrl, readProductRoute } from '../scripts/utils/product-navigation.js';
import createCommercePersistenceService from '../scripts/services/commerce-persistence-service.js';
import createProductDetailContext from '../scripts/utils/product-detail-context.js';
import type { CommercePersistenceServiceContract, CommerceReadResult, CommerceWriteResult } from '../scripts/models/services';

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
  products: [normalizedProduct], status: 'ready', error: null, searchQuery: '',
  selectedCategories: [], selectedBrands: [], minPrice: null, maxPrice: null,
  sort: 'price-asc', comparisonIds: [], comparisonLimit: 3, selectedCurrency: 'USD',
  currencySource: 'visitor',
  cart: [], wishlistIds: [],
  commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
};
const appCommerce: CommerceState = state;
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

const cartEntry: CartEntry = { productId: 'P001', quantity: 2 };
const commerce: CommerceState = { cart: [cartEntry], wishlistIds: ['P001'] };
const persistedCommerce: PersistedCommerce = { ...commerce, version: 1, source: 'local' };
const apiCommerce: PersistedCommerce = { ...commerce, version: 1, source: 'dummyjson' };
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
};
const missingDetail: ProductDetailSnapshot = {
  ...readyDetail, status: 'missing-id', route: { status: 'missing', productId: null }, product: null,
};
const detailStatuses: Record<ProductDetailSnapshot['status'], true> = {
  loading: true, 'missing-id': true, 'invalid-id': true,
  'not-found': true, ready: true, 'loading-error': true,
};
const loadingErrorDetail: ProductDetailSnapshot = {
  ...readyDetail, status: 'loading-error', product: null,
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
// @ts-expect-error Only the initial persistence version is supported.
const futurePersistence: PersistedCommerce = { ...persistedCommerce, version: 2 };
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
// @ts-expect-error Writes require a versioned, source-scoped payload.
persistence.write('local', commerce);
// @ts-expect-error Write payloads cannot include product prices.
persistence.write('local', { ...persistedCommerce, price: 10 });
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