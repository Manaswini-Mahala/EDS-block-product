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
  readonly source: 'local' | 'dummyjson';
}