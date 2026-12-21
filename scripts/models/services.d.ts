import type { ExchangeRate, Money, CurrencyCode, PriceComparison } from './currency';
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

export type CommercePersistenceFailure = 'invalid-data' | 'storage-unavailable' | 'storage-error';

export type CommerceReadResult =
  | { readonly status: 'success'; readonly data: PersistedCommerce; readonly migrated?: boolean }
  | { readonly status: 'empty' | CommercePersistenceFailure; readonly data: null };

export type CommerceWriteResult = { readonly status: 'success' | CommercePersistenceFailure
  | 'coordination-unavailable' };

export type CheckoutReadResult =
  | { readonly status: 'success'; readonly data: CheckoutPreferences }
  | { readonly status: 'empty' | CommercePersistenceFailure; readonly data: null };

export type CheckoutWriteResult = { readonly status: 'success' | CommercePersistenceFailure };

export interface CommercePersistenceServiceContract {
  read(source: PersistedCommerce['source']): CommerceReadResult;
  write(source: PersistedCommerce['source'], data: unknown): CommerceWriteResult;
}