import type { Money } from './currency';
import type { CompletedOrderSnapshot, ShippingMethodId } from './order';
import type { ProductSource } from './product-discovery';

export type PaymentStatus = 'idle' | 'processing' | 'successful' | 'failed' | 'timed_out' | 'unknown';
export type PaymentMethod = 'card' | 'upi' | 'cod';
export type PaymentOutcome = 'success' | 'failure' | 'timeout';

export interface PaymentSubmissionInput {
  readonly source: ProductSource;
  readonly items: readonly {
    readonly productId: string; readonly variantId?: string; readonly quantity: number;
  }[];
  readonly shippingMethodId: ShippingMethodId;
  readonly couponCode: string | null;
  readonly expectedMoney: Money;
  readonly payment: {
    readonly method: 'card';
    readonly outcome: PaymentOutcome;
  } | {
    readonly method: 'upi';
    readonly option: 'qr' | 'id';
    readonly outcome: PaymentOutcome;
  } | {
    readonly method: 'cod';
    readonly outcome: 'success' | 'failure';
  };
}

export interface PaymentSubmissionResult {
  readonly submissionId: string;
  readonly status: Exclude<PaymentStatus, 'idle'>;
  readonly orderId: string | null;
  readonly updatedAt: number;
  readonly order?: CompletedOrderSnapshot;
}

export interface PaymentState {
  readonly upiQr: string | null;
  readonly status: PaymentStatus;
  readonly method: PaymentMethod | null;
  readonly submissionId: string | null;
  readonly orderId: string | null;
  readonly order: CompletedOrderSnapshot | null;
  readonly errorCode: string | null;
}

export interface PaymentRequestOptions { readonly signal?: AbortSignal }

export type PaymentRecoveryStatus = 'success' | 'empty' | 'storage-unavailable'
  | 'storage-error' | 'invalid-data' | 'superseded';

export interface PaymentRecoveryTicket {
  readonly source: ProductSource;
  readonly submissionId: string;
}

export interface PaymentRecoverySnapshot {
  readonly ticket: PaymentRecoveryTicket | null;
  readonly durable: boolean;
  readonly status: PaymentRecoveryStatus;
}

export interface PaymentRecoveryService {
  read(): PaymentRecoverySnapshot;
  peek(): PaymentRecoverySnapshot;
  owns(ticket: PaymentRecoveryTicket): boolean;
  remember(id: string): PaymentRecoverySnapshot;
  acknowledge(
    ticket: PaymentRecoveryTicket, options?: { readonly allowMemoryOnly?: boolean },
  ): PaymentRecoverySnapshot;
}

export interface PaymentWorkflowOwner {
  readonly isCurrent: () => boolean;
  readonly authorizeSubmission: () => boolean;
}

export interface PaymentCompletionOutcome {
  readonly order: CompletedOrderSnapshot;
  readonly cart: 'reconciled' | 'pending';
  readonly recovery: 'cleared' | 'retained' | 'superseded' | 'none';
  readonly storageStatus: PaymentRecoveryStatus;
  readonly cleanupCode?: string;
}

export type PaymentWorkflowOutcome = (PaymentCompletionOutcome & {
  readonly kind: 'successful';
  readonly origin: 'submitted' | 'recovered';
  readonly submission: PaymentSubmissionResult;
}) | {
  readonly kind: 'processing' | 'failed' | 'timed_out' | 'unknown' | 'review_required'
    | 'recovery_failed' | 'blocked' | 'retired';
  readonly code?: string;
};

export interface PaymentWorkflowDependencies {
  readonly source: ProductSource;
  readonly recovery: PaymentRecoveryService;
  readonly createSubmissionId: () => string;
  readonly submitPayment: (
    payment: PaymentSubmissionInput['payment'], id: string, options: { canSubmit: () => boolean },
  ) => Promise<PaymentSubmissionResult | { readonly status: 'order_changed' }>;
  readonly checkPaymentSubmission: (
    id: string, options?: { readonly expectedOrderId: string },
  ) => Promise<PaymentSubmissionResult>;
  readonly clearPurchasedCartOnce: (id: string, lines: CompletedOrderSnapshot['lines']) => boolean;
  readonly onRecoveryChange?: () => void;
}

export interface PaymentService {
  submitOrder(input: PaymentSubmissionInput, submissionId: string, options?: PaymentRequestOptions):
    Promise<PaymentSubmissionResult>;
  getSubmission(submissionId: string, options?: PaymentRequestOptions): Promise<PaymentSubmissionResult>;
  getOrder(orderId: string, options?: PaymentRequestOptions): Promise<CompletedOrderSnapshot>;
  getUpiQr(options?: PaymentRequestOptions): Promise<string>;
  dispose(): void;
}
