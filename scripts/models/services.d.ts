import type { ExchangeRate, Money, CurrencyCode, ProductPricingSnapshot } from './currency';
import type { CatalogueProduct, Product } from './product';

export interface ServiceFailure {
  readonly code: string;
  readonly message: string;
  readonly status: number | null;
}

export interface ProductServiceContract<ProductRecord = CatalogueProduct> {
  loadProducts(): Promise<readonly ProductRecord[]>;
  getProductById(id: string): Promise<ProductRecord | null>;
}

export type NormalizedProductServiceContract = ProductServiceContract<Product>;

export interface CurrencyServiceContract {
  /** USD-base only; unavailable target rates return a USD identity quote. */
  getRate(base: CurrencyCode, target: CurrencyCode): Promise<ExchangeRate>;
  convertAmount(amount: number, quote: ExchangeRate): Money;
  formatMoney(money: Money, locale?: string): string;
}

export interface ProductPricingServiceContract {
  subscribe(listener: (snapshot: ProductPricingSnapshot) => void): () => void;
  setAuthoredCurrency(currency: string | null): void;
  getSnapshot(): ProductPricingSnapshot;
  formatPrice(id: string, locale?: string): string | null;
  formatUsd(amount: number, locale?: string): string | null;
}