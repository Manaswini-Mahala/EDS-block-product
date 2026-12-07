export interface CartEntry {
  readonly productId: string;
  readonly quantity: number;
}

export interface CommerceState {
  readonly cart: readonly CartEntry[];
  readonly wishlistIds: readonly string[];
}

export interface PersistedCommerce extends CommerceState {
  readonly version: 1;
  readonly source: 'local' | 'dummyjson';
}