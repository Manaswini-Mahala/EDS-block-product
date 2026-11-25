import productDiscoveryConfig from '../scripts/config/product-discovery.js';
import * as productService from '../scripts/services/product-service.js';
import type { CatalogueProduct, Product, DummyJSONProduct, DummyJSONResponse } from '../scripts/models/product';
import type { Currency, ExchangeRate, Money, PricingSnapshot } from '../scripts/models/currency';
import type { ProductDiscoveryConfig, ProductDiscoveryState } from '../scripts/models/product-discovery';
import type { ProductServiceContract, NormalizedProductServiceContract, CurrencyServiceContract } from '../scripts/models/services';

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
const money: Money = { currency: 'USD', minorUnits: 999, fractionDigits: 2 };

declare const quote: ExchangeRate;
declare const currencyService: CurrencyServiceContract;
declare const normalizedService: NormalizedProductServiceContract;

const pricing: PricingSnapshot = {
  status: 'ready', targetCurrency: 'INR', quote, error: null, revision: 1,
};
const converted: Money = currencyService.convertAmount(9.99, quote);
const requestedRate: Promise<ExchangeRate> = currencyService.getRate('USD', 'INR');
const requestedProducts: Promise<readonly Product[]> = normalizedService.loadProducts();
const state: ProductDiscoveryState = {
  products: [normalizedProduct], status: 'ready', error: null, searchQuery: '',
  selectedCategories: [], selectedBrands: [], minPrice: null, maxPrice: null,
  sort: 'price-asc', comparisonIds: [], comparisonLimit: 3,
};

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