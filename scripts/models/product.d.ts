import type { CurrencyCode } from './currency';

export interface CatalogueProduct {
  readonly id: string;
  readonly name: string;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly description?: string | null;
  readonly image?: string | null;
  readonly price?: number | null;
  readonly rating?: number | null;
  readonly availability?: boolean | null;
  readonly specifications?: Readonly<Record<string, string>> | null;
}

export interface Product {
  readonly id: string;
  readonly name: string;
  readonly sourceCurrency: CurrencyCode;
  readonly brand?: string;
  readonly category?: string;
  readonly description?: string;
  readonly image?: string;
  readonly images?: readonly string[];
  readonly price?: number;
  readonly rating?: number;
  readonly stock?: number;
  readonly discountPercentage?: number;
  readonly availability?: boolean;
  readonly specifications?: Readonly<Record<string, string>>;
}

export interface DummyJSONProduct {
  readonly id: number;
  readonly title: string;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly description?: string | null;
  readonly thumbnail?: string | null;
  readonly images?: readonly string[] | null;
  readonly price?: number | null;
  readonly rating?: number | null;
  readonly stock?: number | null;
  readonly discountPercentage?: number | null;
  readonly sku?: string | null;
  readonly warrantyInformation?: string | null;
  readonly shippingInformation?: string | null;
  readonly returnPolicy?: string | null;
  readonly minimumOrderQuantity?: number | null;
}

export interface DummyJSONResponse {
  readonly products: readonly DummyJSONProduct[];
  readonly total: number;
  readonly skip: number;
  readonly limit: number;
}