import type { CurrencyCode, CurrencyPreferenceSource } from './currency';
import type { CommerceState } from './commerce';
import type { CheckoutState } from './order';
import type { CheckoutDetails } from './contact';
import type { Product } from './product';
import type { CommerceReadResult, CommerceWriteResult, ServiceFailure } from './services';

export interface ProductDiscoveryConfig {
  readonly productsEndpoint: string;
  readonly sourceCurrency: CurrencyCode;
  readonly defaultListingPageSize: number;
  readonly searchDebounceMs: number;
}

export type SortOrder = 'price-asc' | 'price-desc' | 'name-asc' | 'name-desc' | 'rating-desc';

export type ProductSource = 'local' | 'dummyjson';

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