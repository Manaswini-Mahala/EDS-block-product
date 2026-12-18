import type { ExchangeRate, Money, CurrencyCode, ProductPricingSnapshot, PriceComparison, FormattedPriceComparison } from './currency';
import type { CatalogueProduct, Product } from './product';
import type { PersistedCommerce } from './commerce';
import type { CheckoutPreferences } from './order';

export interface ServiceFailure {
  readonly code: string;
  readonly message: string;
  readonly status: number | null;
}

export interface ProductServiceContract<ProductRecord = CatalogueProduct> {
  loadProducts(): Promise<readonly ProductRecord[]>;
  getProductById(id: string): Promise<ProductRecord | null>;
}

export interface NormalizedProductServiceContract extends ProductServiceContract<Product> {
  refreshProducts(): Promise<readonly Product[]>;
}

export interface CurrencyServiceContract {
  /** USD-base only; unavailable target rates return a USD identity quote. */
  getRate(base: CurrencyCode, target: CurrencyCode, options?: {refresh?: boolean}): Promise<ExchangeRate>;
  convertAmount(amount: number, quote: ExchangeRate): Money;
  convertMoney(amount: Money, quote: ExchangeRate): Money;
  compareAmounts(amount: number, original: number, quote: ExchangeRate): PriceComparison | null;
  formatMoney(money: Money, locale?: string): string;
}

export interface ProductPricingServiceContract {
  refresh(options?: {refreshRates?: boolean}): void;
  subscribe(listener: (snapshot: ProductPricingSnapshot) => void): () => void;
  setAuthoredCurrency(currency: string | null): void;
  getSnapshot(): ProductPricingSnapshot;
  formatPrice(id: string, locale?: string): string | null;
  formatComparison(id: string, locale?: string): FormattedPriceComparison | null;
  formatAmount(amount: number, locale?: string): string | null;
  formatComparisonAmounts(amount: number, originalPrice: number | undefined,
    locale?: string): FormattedPriceComparison | null;
  formatUsd(amount: number, locale?: string): string | null;
}

export type CommercePersistenceFailure = 'invalid-data' | 'storage-unavailable' | 'storage-error';

export type CommerceReadResult =
  | { readonly status: 'success'; readonly data: PersistedCommerce; readonly migrated?: boolean }
  | { readonly status: 'empty' | CommercePersistenceFailure; readonly data: null };

export type CommerceWriteResult = { readonly status: 'success' | CommercePersistenceFailure };

export type CheckoutReadResult =
  | { readonly status: 'success'; readonly data: CheckoutPreferences }
  | { readonly status: 'empty' | CommercePersistenceFailure; readonly data: null };

export type CheckoutWriteResult = CommerceWriteResult;

export interface CommercePersistenceServiceContract {
  read(source: PersistedCommerce['source']): CommerceReadResult;
  write(source: PersistedCommerce['source'], data: PersistedCommerce): CommerceWriteResult;
}