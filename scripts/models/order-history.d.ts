import type { CustomerOrderSnapshot } from './customer-payment.js';
import type { AuthState } from './auth.js';
import type { CustomerHttpOptions } from './customer-http.js';
import type { ProductDiscoveryState, ProductPricingSnapshot } from './product-discovery.js';
import type { CommerceController } from './commerce.js';
import type { OrderReturnSummary, OrderReturnInfo } from './returns';

export type DeliveryStatus = 'confirmed' | 'processing' | 'out_for_delivery' | 'delivered' | 'cancelled' | 'returned';
export interface Delivery {
  readonly status: DeliveryStatus;
  readonly events: readonly { readonly status: DeliveryStatus; readonly recordedAt: number }[];
}
export interface OrderQuery {
  readonly search: string;
  readonly status: 'all' | DeliveryStatus;
  readonly from: string;
  readonly to: string;
  readonly sort: 'recent' | 'oldest';
  readonly page: number;
  readonly pageSize: number;
}
export interface OrderSummary {
  readonly returns?: OrderReturnSummary;
  readonly orderId: string;
  readonly orderReference: string;
  readonly source: CustomerOrderSnapshot['source'];
  readonly completedAt: string;
  readonly itemCount: number;
  readonly lineCount: number;
  readonly thumbnails: readonly { readonly name: string; readonly image: string | null }[];
  readonly total: CustomerOrderSnapshot['displayedTotals']['total'];
  readonly paymentStatus: CustomerOrderSnapshot['paymentStatus'];
  readonly deliveryStatus: DeliveryStatus;
}
export interface OrderList {
  readonly orders: readonly OrderSummary[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}
export interface HistoricalOrder {
  readonly returns?: OrderReturnInfo;
  readonly order: CustomerOrderSnapshot;
  readonly delivery: Delivery;
}
export type OrderRequestOptions = CustomerHttpOptions & {
  readonly customerId: string;
  readonly canDispatch: () => boolean;
  readonly includeReturns?: boolean;
};
export interface OrderService {
  list(query: OrderQuery, options: OrderRequestOptions): Promise<OrderList>;
  detail(id: string, options: OrderRequestOptions): Promise<HistoricalOrder>;
  dispose(): void;
}
export interface OrderView {
  readonly owner: { readonly customerId: string; readonly epoch: number } | null;
  readonly query: OrderQuery;
  readonly list: OrderList | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  readonly selectedId: string | null;
  readonly detail: HistoricalOrder | null;
  readonly detailStatus: 'idle' | 'loading' | 'ready' | 'error';
  readonly detailError: string | null;
  readonly buying: boolean;
}
export interface BuyAgainResult {
  readonly added: number;
  readonly unavailable: readonly string[];
  readonly stopped: boolean;
  readonly refreshFailed: boolean;
  readonly retired: boolean;
}
export interface OrderController {
  getSnapshot(): OrderView;
  subscribe(listener: (snapshot: OrderView) => void): () => void;
  acquire(): () => void;
  setQuery(patch: Partial<OrderQuery>): void;
  load(): Promise<void>;
  select(id: string | null): Promise<void>;
  retryDetail(): Promise<void>;
  buyAgain(): Promise<BuyAgainResult | null>;
  canBuyAgain(): boolean;
  suspend(): void;
  resume(): void;
  dispose(): void;
}
export interface OrderControllerOptions {
  identity: AuthState;
  service: OrderService;
  navigation: { canAccess(): boolean; subscribe?(listener: () => void): () => void };
  commerce: CommerceController;
  state: { getState(): ProductDiscoveryState; subscribe?(listener: () => void): () => void;
    initialize?(): Promise<unknown> };
  pricing: { getSnapshot(): ProductPricingSnapshot; subscribe?(listener: () => void): () => void; refresh?(): void };
  authentication?: { restoreSession(): Promise<unknown> };
  events?: import('../events/event-bus.types').EventBus<import('../events/application-events.types').ApplicationEvents>;
}
