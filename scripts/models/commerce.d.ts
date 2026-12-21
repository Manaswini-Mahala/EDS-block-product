import type { Product, ProductSource } from './product';
import type { CustomerHttpOptions, CustomerHttpConfiguration } from './customer-http';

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
  readonly commerce?: CommerceLifecycle;
}

export type CustomerCommerceKind = 'cart-add' | 'cart-update' | 'cart-remove'
  | 'wishlist-add' | 'wishlist-remove' | 'save' | 'restore' | 'saved-remove' | 'merge';
export interface CustomerMerchandiseReference {
  readonly productId: string;
  readonly variantId: string | null;
}
export interface CustomerCartInput extends CustomerMerchandiseReference {
  readonly quantity: number;
}
export interface CustomerCartReceiptEntry extends CustomerCartInput {
  readonly entryId: string;
  readonly reservedQuantity?: number;
}
export interface CustomerCartSnapshotEntry extends CustomerCartReceiptEntry {
  readonly reservedQuantity: number;
}
export interface CustomerWishlistEntry {
  readonly entryId: string;
  readonly productId: string;
  readonly addedAt: number;
}
export interface CustomerSavedEntry extends CustomerMerchandiseReference {
  readonly entryId: string;
}
export interface CustomerCommerceSnapshot {
  readonly source: ProductSource;
  readonly revision: number;
  readonly cart: readonly CustomerCartSnapshotEntry[];
  readonly wishlist: readonly CustomerWishlistEntry[];
  readonly savedForLater: readonly CustomerSavedEntry[];
}
export interface CustomerCommerceWarning extends CustomerMerchandiseReference {
  readonly code: 'STOCK_UNVERIFIED';
}
export interface CustomerCommerceConflict extends CustomerMerchandiseReference {
  readonly code: 'MERCHANDISE_UNAVAILABLE' | 'QUANTITY_LIMIT' | 'STOCK_INSUFFICIENT'
    | 'ENTRY_LIMIT' | 'CART_QUANTITY_RESERVED';
  readonly requestedQuantity: number;
  readonly existingQuantity: number;
  readonly proposedQuantity: string;
  readonly availableQuantity: number | null;
  readonly reservedQuantity?: number;
}
export interface CustomerCommerceItem extends CustomerMerchandiseReference {
  readonly addedQuantity: number;
  readonly previousQuantity: number;
  readonly resultingQuantity: number;
}
export interface CustomerCommittedReceipt {
  readonly operation: {
    readonly operationId: string;
    readonly kind: CustomerCommerceKind;
    readonly outcome: 'committed';
    readonly revision: number;
  };
  readonly entry: CustomerCartReceiptEntry | CustomerWishlistEntry | CustomerSavedEntry | null;
  readonly items: readonly CustomerCommerceItem[];
  readonly warnings: readonly CustomerCommerceWarning[];
}
export interface CustomerRejectedReceipt {
  readonly code: 'COMMERCE_CONFLICT' | 'COMMERCE_REVISION_CONFLICT';
  readonly operationId: string;
  readonly revision: number;
  readonly conflicts: readonly CustomerCommerceConflict[];
  readonly warnings: readonly CustomerCommerceWarning[];
}
export type CustomerCommerceReceipt =
  | { readonly status: 200 | 201; readonly revision: number; readonly body: CustomerCommittedReceipt }
  | { readonly status: 204; readonly revision: number; readonly body: null }
  | { readonly status: 409; readonly revision: number; readonly body: CustomerRejectedReceipt };
export type CustomerCommerceResult = CustomerCommerceReceipt & {
  readonly source: ProductSource;
  readonly operationId: string;
} & ({ readonly status: 200 | 201 | 204; readonly outcome: 'committed' }
  | { readonly status: 409; readonly outcome: 'rejected' });
export interface CustomerCommerceRequestOptions extends Pick<CustomerHttpOptions,
  'signal' | 'onDispatch'> {
  readonly customerId: string;
  readonly canDispatch: () => boolean;
}
export interface CustomerCommerceMutationOptions extends CustomerCommerceRequestOptions {
  readonly operationId: string;
  readonly revision: number;
}
export interface CustomerCommerceMergeOptions extends CustomerCommerceRequestOptions {
  readonly operationId: string;
}
export interface CustomerCommerceLookupOptions extends CustomerCommerceRequestOptions {
  readonly kind?: CustomerCommerceKind;
}
export interface CustomerCommerceServiceSettings {
  readonly fetchImpl?: typeof fetch;
  readonly configuration?: CustomerHttpConfiguration;
  readonly origin?: () => string;
}
export interface CustomerCommerceService {
  readSnapshot(source: ProductSource, options: CustomerCommerceRequestOptions): Promise<CustomerCommerceSnapshot>;
  addCartEntry(source: ProductSource, input: CustomerCartInput, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  updateCartEntry(source: ProductSource, entryId: string, input: { readonly quantity: number }, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  removeCartEntry(source: ProductSource, entryId: string, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  addWishlistEntry(source: ProductSource, input: { readonly productId: string }, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  removeWishlistEntry(source: ProductSource, entryId: string, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  saveCartEntry(source: ProductSource, entryId: string, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  restoreSavedEntry(source: ProductSource, entryId: string, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  removeSavedEntry(source: ProductSource, entryId: string, options: CustomerCommerceMutationOptions): Promise<CustomerCommerceResult>;
  mergeGuestCart(source: ProductSource, input: { readonly items: readonly CustomerCartInput[] }, options: CustomerCommerceMergeOptions): Promise<CustomerCommerceResult>;
  getOperation(source: ProductSource, operationId: string, options: CustomerCommerceLookupOptions): Promise<CustomerCommerceResult>;
  dispose(): void;
}

export interface AccountCartEntry extends CartEntry {
  readonly entryId: string;
  readonly reservedQuantity: number;
}
export interface AccountSavedEntry extends SavedForLaterEntry {
  readonly entryId: string;
}
export interface CommerceOwner {
  readonly customerId: string;
  readonly authEpoch: number;
  readonly generation: number;
  readonly source: ProductSource;
}
export interface CommerceFailure {
  readonly code: string;
  readonly httpStatus: number;
  readonly uncertain: boolean;
  readonly retryAfter: number;
}
export type CommerceMutationCommand =
  | { readonly kind: 'merge'; readonly input: { readonly items: readonly CustomerCartInput[] } }
  | { readonly kind: 'cart-add'; readonly input: CustomerCartInput }
  | { readonly kind: 'cart-update'; readonly entryId: string; readonly input: { readonly quantity: number } }
  | { readonly kind: 'wishlist-add'; readonly input: { readonly productId: string } }
  | { readonly kind: 'cart-remove' | 'wishlist-remove' | 'save' | 'restore' | 'saved-remove'; readonly entryId: string };
export interface CommerceOperation {
  readonly operationId: string;
  readonly command: CommerceMutationCommand;
  readonly originalRevision: number | null;
  readonly outcome: 'pending' | 'committed' | 'rejected' | 'uncertain';
  readonly refresh: 'not-needed' | 'pending' | 'succeeded' | 'failed';
  readonly receipt: CustomerCommerceResult | null;
  readonly failure: CommerceFailure | null;
  readonly cleanup?: 'pending' | 'succeeded' | 'failed' | 'reconciliation-required';
}
export interface CommerceLifecycle {
  readonly mode: 'guest' | 'account' | 'blocked';
  readonly status: 'idle' | 'loading' | 'ready' | 'unavailable';
  readonly source: ProductSource | null;
  readonly owner: CommerceOwner | null;
  readonly backendRevision: number | null;
  readonly stale: boolean;
  readonly wishlistMetadata: Readonly<Record<string, { readonly entryId: string; readonly addedAt: number }>>;
  readonly operation: CommerceOperation | null;
  readonly failure: CommerceFailure | null;
  readonly recoveryStatus: 'clear' | 'checking' | 'pending' | 'unavailable';
  readonly blockReason: string | null;
}
export interface CommerceRecoveryTicket {
  readonly customerId: string;
  readonly source: ProductSource;
  readonly operationId: string;
  readonly originalRevision: number | null;
  readonly command: CommerceMutationCommand;
  readonly createdAt: number;
  readonly phase: 'prepared' | 'receipt-confirmed' | 'cleanup-prepared' | 'cleanup-confirmed';
  readonly confirmedOutcome: 'committed' | 'rejected' | null;
  readonly guest: {
    readonly cartFingerprint: string;
    readonly cleanup: { readonly before: string; readonly after: string } | null;
  } | null;
}
export interface CommerceWriterLease {
  readonly source: ProductSource;
  isCurrent(): boolean;
  release(): void;
}
export interface CommerceCoordinationService {
  acquireGuest(source: ProductSource): Promise<CommerceWriterLease>;
  updateRegistry<T>(action: () => T | Promise<T>): Promise<T>;
}
export interface CommerceRecoveryService {
  read(owner: Pick<CommerceOwner, 'customerId' | 'source'>): CommerceRecoveryTicket | null;
  fenced(source: ProductSource): boolean;
  prepare(ticket: CommerceRecoveryTicket, current: () => boolean,
    replace?: CommerceRecoveryTicket): Promise<CommerceRecoveryTicket>;
  owns(ticket: CommerceRecoveryTicket): boolean;
  update(ticket: CommerceRecoveryTicket, changes: Pick<CommerceRecoveryTicket, 'phase' | 'confirmedOutcome' | 'guest'>,
    current: () => boolean): Promise<CommerceRecoveryTicket>;
  retire(ticket: CommerceRecoveryTicket, current: () => boolean): Promise<void>;
}
export interface CommerceScope extends CommerceOwner {}
export interface CommerceStateCommands {
  hasGuestCart(scope: CommerceScope): boolean;
  blockCommerce(reason: string): void;
  setCommerceRecoveryStatus(scope: CommerceScope, status: CommerceLifecycle['recoveryStatus']): void;
  prepareGuestMerge(scope: CommerceScope): { readonly input: { readonly items: readonly CustomerCartInput[] };
    readonly cart: readonly CartEntry[] };
  readGuestCommerce(source: ProductSource): import('./services').CommerceReadResult;
  writeGuestCommerce(source: ProductSource, data: PersistedCommerce): import('./services').CommerceWriteResult;
  installCommerceWriter(guard: (source: ProductSource) => boolean): () => void;
  activateAccountCommerce(source: ProductSource): CommerceScope;
  activateGuestCommerce(source: ProductSource): void;
  retireCommerce(): void;
  setCommerceLoading(scope: CommerceScope): void;
  replaceAccountCommerce(scope: CommerceScope, snapshot: CustomerCommerceSnapshot): void;
  setCommerceFailure(scope: CommerceScope, failure: CommerceFailure): void;
  setCommerceOperation(scope: CommerceScope, operation: CommerceOperation): void;
}
export type GuestCommerceCommands = Pick<typeof import('../state/app-state'),
  'addToCart' | 'setCartQuantity' | 'removeFromCart' | 'setWishlistSelected'
  | 'moveCartItemToSaved' | 'restoreSavedItem' | 'removeSavedItem'
  | 'acknowledgeCartPriceChange' | 'retryCommercePersistence'>;
export interface CommerceInteractionResult {
  readonly mode: 'guest' | 'account' | 'blocked';
  readonly operationId: string | null;
  readonly outcome: 'committed' | 'rejected' | 'uncertain';
  readonly refresh: CommerceOperation['refresh'];
  readonly changed: boolean;
  readonly durability: 'persisted' | 'session-only' | 'not-applicable';
  readonly code: string | null;
  readonly warnings: readonly string[];
}
export interface CommerceConsumerCommands {
  addToCart(productId: string, quantity: number, variantId?: string): Promise<CommerceInteractionResult>;
  setCartQuantity(productId: string, quantity: number, variantId?: string): Promise<CommerceInteractionResult>;
  removeFromCart(productId: string, variantId?: string): Promise<CommerceInteractionResult>;
  setWishlistSelected(productId: string, selected: boolean): Promise<CommerceInteractionResult>;
  moveCartItemToSaved(productId: string, variantId?: string): Promise<CommerceInteractionResult>;
  restoreSavedItem(productId: string, variantId?: string): Promise<CommerceInteractionResult>;
  removeSavedItem(productId: string, variantId?: string): Promise<CommerceInteractionResult>;
  acknowledgeCartPriceChange(productId: string, price: number, variantId?: string): Promise<CommerceInteractionResult>;
  retryCommercePersistence(replaceUnreadable?: boolean): Promise<CommerceInteractionResult>;
  recoverCommerce(): Promise<CommerceInteractionResult>;
  refreshCommerce(): Promise<CommerceInteractionResult>;
  retryGuestMerge(): Promise<CommerceInteractionResult>;
}
export interface CommerceController extends CommerceConsumerCommands {
  hasGuestCart(): boolean;
  acquireGuestWriter(source: ProductSource): Promise<void>;
  connectGuestWriter(): () => void;
  mergeGuestCart(operationId: string): Promise<CommerceOperation>;
  recoverPendingOperation(): Promise<CommerceOperation | null>;
  activateAccount(source: ProductSource): Promise<CustomerCommerceSnapshot>;
  activateGuest(source: ProductSource): void;
  refresh(): Promise<CustomerCommerceSnapshot>;
  addCartEntry(input: CustomerCartInput, operationId: string): Promise<CommerceOperation>;
  updateCartEntry(entryId: string, input: { readonly quantity: number }, operationId: string): Promise<CommerceOperation>;
  removeCartEntry(entryId: string, operationId: string): Promise<CommerceOperation>;
  addWishlistEntry(input: { readonly productId: string }, operationId: string): Promise<CommerceOperation>;
  removeWishlistEntry(entryId: string, operationId: string): Promise<CommerceOperation>;
  saveCartEntry(entryId: string, operationId: string): Promise<CommerceOperation>;
  restoreSavedEntry(entryId: string, operationId: string): Promise<CommerceOperation>;
  removeSavedEntry(entryId: string, operationId: string): Promise<CommerceOperation>;
  recoverOperation(operationId: string, options: { readonly kind: CustomerCommerceKind }): Promise<CommerceOperation>;
  retire(reason?: string): void;
  suspend(): void;
  dispose(): void;
}
