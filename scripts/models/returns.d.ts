import type { AuthState } from './auth';
import type { CustomerHttpConfiguration, CustomerHttpOptions } from './customer-http';
import type { Money } from './currency';
import type { ApplicationEvents } from '../events/application-events.types';
import type { EventBus } from '../events/event-bus.types';

export type ReturnStatus = 'requested' | 'approved' | 'pickup_scheduled' | 'item_received'
  | 'refund_processing' | 'completed' | 'rejected';
export type ReturnStep = 'select_order' | 'select_products' | 'return_details' | 'refund_summary' | 'review_submit';
export type ReturnCoverage = 'none' | 'partial' | 'full';
export interface ReturnPage { readonly page: number; readonly pageSize: number }
export interface ReturnFailure { readonly code: string; readonly httpStatus: number; readonly uncertain: boolean; readonly retryAfter: number }
export interface ReturnRange { readonly start: number; readonly end: number }
export interface ReturnAttachment { readonly name: string; readonly kind: 'image' | 'document'; readonly simulated: true }
export interface ReturnSelection { readonly lineId: string; readonly quantity: number }
export interface ReturnItemInput extends ReturnSelection { readonly reason: string; readonly comment: string | null }
export interface ReturnInput { readonly orderId: string; readonly items: readonly ReturnItemInput[]; readonly attachments: readonly ReturnAttachment[] }
export interface RefundBreakdown {
  readonly currency: Money['currency'];
  readonly fractionDigits: 2;
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly taxMinor: number;
  readonly shippingMinor: 0;
  readonly merchandiseTotalMinor: number;
  readonly totalMinor: number;
  readonly paymentCollection: 'simulated_paid' | 'not_evidenced';
  readonly simulated: true;
}
export interface ReturnedItem extends ReturnItemInput {
  readonly productId: string;
  readonly variantId: string | null;
  readonly ranges: readonly ReturnRange[];
  readonly refund: RefundBreakdown;
}
export interface ReturnPreview {
  readonly orderId: string;
  readonly items: readonly ReturnedItem[];
  readonly estimatedRefund: RefundBreakdown;
  readonly deliveredAt: number;
  readonly eligibleUntil: number;
}
export interface ReturnDetails extends ReturnPreview {
  readonly returnId: string;
  readonly returnReference: string;
  readonly orderReference: string;
  readonly policyRevision: number;
  readonly requestedAt: number;
  readonly attachments: readonly ReturnAttachment[];
  readonly status: ReturnStatus;
  readonly approvedRefund: RefundBreakdown | null;
  readonly simulatedCompletedRefund: RefundBreakdown | null;
  readonly events: readonly { readonly status: ReturnStatus; readonly recordedAt: number }[];
}
export interface ReturnSubmission {
  readonly idempotencyKey: string;
  readonly return: ReturnDetails;
}
export interface EligibleReturnSummary {
  readonly orderId: string;
  readonly orderReference: string;
  readonly deliveredAt: number;
  readonly eligibleUntil: number;
  readonly currency: Money['currency'];
  readonly paymentCollection: RefundBreakdown['paymentCollection'];
  readonly remainingQuantity: number;
}
export interface EligibleReturnProduct {
  readonly lineId: string;
  readonly productId: string;
  readonly variantId: string | null;
  readonly name: string;
  readonly image: string | null;
  readonly purchasedQuantity: number;
  readonly reservedQuantity: number;
  readonly remainingQuantity: number;
}
export interface ReturnEligibility {
  readonly orderId: string;
  readonly orderReference: string;
  readonly eligible: boolean;
  readonly reason: string | null;
  readonly deliveredAt: number | null;
  readonly eligibleUntil: number | null;
  readonly products: readonly EligibleReturnProduct[];
  readonly paymentCollection: RefundBreakdown['paymentCollection'] | null;
  readonly currency: Money['currency'];
  readonly reasons: readonly string[];
}
export interface ReturnRequestSummary {
  readonly returnId: string; readonly returnReference: string; readonly status: ReturnStatus; readonly requestedAt: number;
}
export interface OrderReturnSummary {
  readonly eligible: boolean;
  readonly reason: string | null;
  readonly eligibleUntil: number | null;
  readonly coverage: ReturnCoverage;
  readonly completedQuantity: number;
  readonly pendingQuantity: number;
  readonly requests: readonly ReturnRequestSummary[];
}
export interface OrderReturnInfo {
  readonly eligibility: ReturnEligibility;
  readonly coverage: ReturnCoverage;
  readonly completedQuantity: number;
  readonly pendingQuantity: number;
  readonly requests: readonly ReturnRequestSummary[];
}
export interface ReturnHistorySummary extends ReturnRequestSummary {
  readonly orderId: string;
  readonly quantity: number;
  readonly estimatedRefund: RefundBreakdown;
  readonly approvedRefund: RefundBreakdown | null;
  readonly simulatedCompletedRefund: RefundBreakdown | null;
}
export interface EligibleReturnList extends ReturnPage { readonly orders: readonly EligibleReturnSummary[]; readonly total: number }
export interface ReturnHistory extends ReturnPage { readonly returns: readonly ReturnHistorySummary[]; readonly total: number }
export type ReturnRequestOptions = CustomerHttpOptions & { readonly customerId: string; readonly canDispatch: () => boolean };
export interface ReturnService {
  eligibleOrders(page: ReturnPage, options: ReturnRequestOptions): Promise<EligibleReturnList>;
  eligibleOrder(id: string, options: ReturnRequestOptions): Promise<ReturnEligibility>;
  preview(input: Pick<ReturnInput, 'orderId'> & { readonly items: readonly ReturnSelection[] }, options: ReturnRequestOptions): Promise<ReturnPreview>;
  submit(input: ReturnInput, key: string, options: ReturnRequestOptions): Promise<ReturnDetails>;
  history(page: ReturnPage, options: ReturnRequestOptions): Promise<ReturnHistory>;
  detail(id: string, options: ReturnRequestOptions): Promise<ReturnDetails>;
  submission(key: string, options: ReturnRequestOptions): Promise<ReturnDetails>;
  dispose(): void;
}
export interface ReturnServiceOptions { configuration?: CustomerHttpConfiguration; origin?: () => string; fetchImpl?: typeof fetch }
export interface ReturnResources {
  eligibleOrders: EligibleReturnList;
  selectedOrder: ReturnEligibility;
  preview: ReturnPreview;
  history: ReturnHistory;
  details: ReturnDetails;
}
export type ReturnDomain = keyof ReturnResources;
export interface ReturnResource<T> {
  readonly data: T | null; readonly status: 'idle' | 'loading' | 'ready' | 'error'; readonly error: ReturnFailure | null;
}
export interface ReturnDraft {
  readonly orderId: string | null;
  readonly items: readonly ReturnItemInput[];
  readonly attachments: readonly ReturnAttachment[];
  readonly step: ReturnStep;
  readonly confirmed: boolean;
}
export interface ReturnRecoveryTicket { readonly version: 1; readonly key: string; readonly returnId: string | null }
export interface ReturnSnapshot {
  readonly owner: { readonly customerId: string; readonly epoch: number } | null;
  readonly revision: number;
  readonly eligibleOrders: ReturnResource<EligibleReturnList>;
  readonly selectedOrder: ReturnResource<ReturnEligibility>;
  readonly preview: ReturnResource<ReturnPreview>;
  readonly history: ReturnResource<ReturnHistory>;
  readonly details: ReturnResource<ReturnDetails>;
  readonly selectedReturnId: string | null;
  readonly draft: ReturnDraft;
  readonly submission: { readonly status: 'idle' | 'submitting' | 'uncertain' | 'completed' | 'error'; readonly key: string | null;
    readonly returnId: string | null; readonly error: ReturnFailure | null };
  readonly recovery: { readonly status: 'clear' | 'pending' | 'known' | 'blocked'; readonly ticket: ReturnRecoveryTicket | null; readonly error: ReturnFailure | null };
}
export interface ReturnState {
  getSnapshot(): ReturnSnapshot;
  subscribe(listener: (snapshot: ReturnSnapshot) => void): () => void;
  setOwner(owner: ReturnSnapshot['owner']): void;
  setResource<Domain extends ReturnDomain>(domain: Domain, value: ReturnResource<ReturnResources[Domain]>): void;
  setDraft(draft: ReturnDraft, invalidatePreview?: boolean): void;
  setSelectedReturn(id: string | null): void;
  setReturnDetails(details: ReturnDetails): void;
  setSubmittedReturn(details: ReturnDetails, key: string): void;
  setSubmission(value: ReturnSnapshot['submission']): void;
  setRecovery(value: ReturnSnapshot['recovery']): void;
}
export interface ReturnRecovery {
  read(): ReturnRecoveryTicket | null;
  prepare(key: string): ReturnRecoveryTicket;
  record(returnId: string): void;
  acknowledge(key: string): void;
  exclusive<T>(work: () => Promise<T>): Promise<T>;
}
export interface ReturnController {
  getSnapshot(): ReturnSnapshot;
  subscribe(listener: (snapshot: ReturnSnapshot) => void): () => void;
  acquire(): () => void;
  loadEligibleOrders(page?: ReturnPage): Promise<void>;
  selectOrder(id: string | null): Promise<void>;
  refreshOrder(): Promise<void>;
  setQuantity(lineId: string, quantity: number): void;
  setDetails(lineId: string, reason: string, comment?: string | null): void;
  setAttachments(attachments: readonly ReturnAttachment[]): void;
  preview(): Promise<void>;
  next(): Promise<void>;
  back(): void;
  confirm(value: boolean): void;
  startNew(): void;
  submit(): Promise<ReturnDetails | null>;
  loadHistory(page?: ReturnPage): Promise<void>;
  selectReturn(id: string | null): Promise<void>;
  readOrder(id: string): Promise<ReturnEligibility | null>;
  readReturn(id: string): Promise<ReturnDetails | null>;
  recover(): Promise<void>;
  suspend(): void;
  resume(): void;
  dispose(): void;
}
export interface ReturnControllerOptions {
  identity: AuthState;
  service: ReturnService;
  state?: ReturnState;
  navigation: { canAccess(): boolean; subscribe?(listener: () => void): () => void };
  authentication?: { restoreSession(): Promise<unknown> };
  events?: EventBus<ApplicationEvents>;
  recovery?: (customerId: string, current: () => boolean) => ReturnRecovery;
  uuid?: () => string;
  now?: () => number;
  document?: Document;
}
