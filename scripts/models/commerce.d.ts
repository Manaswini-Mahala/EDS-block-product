import type { Product, ProductSource } from './product';

export interface CartEntry {
  readonly productId: string;
  readonly variantId?: string;
  readonly quantity: number;
  readonly referenceUnitPriceMinor: number | null;
}

export interface SavedForLaterEntry {
  readonly productId: string;
  readonly variantId?: string;
}

export interface CommerceState {
  readonly cart: readonly CartEntry[];
  readonly wishlistIds: readonly string[];
  readonly savedForLater: readonly SavedForLaterEntry[];
}

export interface PersistedCommerce extends CommerceState {
  readonly version: 3;
  readonly source: ProductSource;
}

export type CartItem = Pick<CartEntry, 'productId' | 'variantId' | 'quantity'>;
export interface MerchandiseInput {
  readonly products: readonly Product[];
  readonly cart: readonly CartItem[];
}
export interface CartSelectionInput extends MerchandiseInput {
  readonly cart: readonly CartEntry[];
  readonly savedForLater: readonly SavedForLaterEntry[];
  readonly catalogueRefresh?: { readonly status: string };
}
