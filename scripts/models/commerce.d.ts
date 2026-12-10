export interface CartEntry {
  readonly productId: string;
  readonly quantity: number;
  readonly referenceUnitPriceMinor: number | null;
}

export interface CommerceState {
  readonly cart: readonly CartEntry[];
  readonly wishlistIds: readonly string[];
  readonly savedForLaterIds: readonly string[];
}

export interface PersistedCommerce extends CommerceState {
  readonly version: 2;
  readonly source: 'local' | 'dummyjson';
}