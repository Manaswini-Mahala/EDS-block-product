import type { CurrencyCode, ExchangeRate, Money, PriceComparison } from './currency';
import type { CommerceState, CommerceLifecycle, CartEntry, AccountCartEntry,
  SavedForLaterEntry, AccountSavedEntry } from './commerce';
import type { CheckoutState } from './checkout';
import type { CheckoutDetails } from './contact';
import type { Product, ProductSource } from './product';
import type { CommerceReadResult, CommerceWriteResult, ServiceFailure } from './services';

export interface ProductDiscoveryConfig {
  readonly productsEndpoint: string;
  readonly sourceCurrency: CurrencyCode;
  readonly defaultListingPageSize: number;
  readonly searchDebounceMs: number;
}

export type SortOrder = 'price-asc' | 'price-desc' | 'name-asc' | 'name-desc' | 'rating-desc';

export type { ProductSource } from './product';

export type CurrencyPreferenceSource = 'visitor' | 'default' | 'fallback';
export interface FormattedPriceComparison {
  readonly current: string;
  readonly original: string;
  readonly savings: string;
  readonly percentage: string;
}
interface PricingIdentity {
  readonly targetCurrency: CurrencyCode | null;
  readonly revision: number;
}
export type PricingSnapshot = PricingIdentity & (
  | { readonly status: 'idle' | 'loading'; readonly quote: null; readonly error: null }
  | { readonly status: 'ready'; readonly targetCurrency: CurrencyCode; readonly quote: ExchangeRate; readonly error: null }
  | { readonly status: 'error'; readonly quote: null; readonly error: ServiceFailure }
);
export type ProductPricingSnapshot = PricingSnapshot & {
  readonly amounts: Readonly<Record<string, Money>>;
  readonly comparisons: Readonly<Record<string, PriceComparison>>;
  readonly configurationAmounts?: Readonly<Record<string, Money>>;
  readonly configurationComparisons?: Readonly<Record<string, PriceComparison>>;
};
export interface ProductPricingServiceContract {
  refresh(options?: {refreshRates?: boolean}): void;
  subscribe(listener: (snapshot: ProductPricingSnapshot) => void): () => void;
  setAuthoredCurrency(currency: string | null): void;
  getSnapshot(): ProductPricingSnapshot;
  formatPrice(id: string, locale?: string, variantId?: string): string | null;
  formatComparison(id: string, locale?: string, variantId?: string): FormattedPriceComparison | null;
  formatAmount(amount: number, locale?: string): string | null;
  formatComparisonAmounts(amount: number, originalPrice: number | undefined,
    locale?: string): FormattedPriceComparison | null;
  formatUsd(amount: number, locale?: string): string | null;
}

export type AvailabilityFilter = 'in-stock' | 'out-of-stock';

export interface ProductSourceSelection {
  readonly source: ProductSource;
  readonly explicit: boolean;
}

export interface ProductFilters {
  readonly searchQuery: string;
  readonly selectedCategories: readonly string[];
  readonly selectedBrands: readonly string[];
  readonly selectedAvailability: readonly AvailabilityFilter[];
  readonly minPrice: number | null;
  readonly maxPrice: number | null;
}

export interface ProductDiscoveryState extends ProductFilters, CommerceState {
  readonly cart: readonly (CartEntry | AccountCartEntry)[];
  readonly savedForLater: readonly (SavedForLaterEntry | AccountSavedEntry)[];
  readonly commerce: CommerceLifecycle;
  readonly payment: import('./payment').PaymentState;
  readonly checkoutDraft: {
    readonly readStatus: string;
    readonly writeStatus: string;
    readonly expiresAt: number | null;
  };
  readonly checkoutDetails: CheckoutDetails;
  readonly checkout: CheckoutState;
  readonly products: readonly Product[];
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: ServiceFailure | null;
  readonly sort: SortOrder;
  readonly comparisonIds: readonly string[];
  readonly comparisonLimit: number;
  readonly selectedCurrency: CurrencyCode;
  readonly currencySource: CurrencyPreferenceSource;
  readonly catalogueRefresh: {
    readonly status: 'idle' | 'loading' | 'ready' | 'error';
    readonly error: string | null;
  };
  readonly commercePersistence: {
    readonly readStatus: 'idle' | CommerceReadResult['status'];
    readonly writeStatus: 'idle' | CommerceWriteResult['status'];
  };
}