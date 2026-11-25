import type { ExchangeRate, Money, CurrencyCode } from './currency';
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
  getRate(base: CurrencyCode, target: CurrencyCode): Promise<ExchangeRate>;
  convertAmount(amount: number, quote: ExchangeRate): Money;
}