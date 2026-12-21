import type { CompletedOrderSnapshot } from './order';
import type { ProductSource } from './product';
import type { PaymentMethod } from './api';
import type { CustomerPaymentInput as PaymentSubmissionInput,
  CustomerPaymentResult as PaymentSubmissionResult, CustomerOrderSnapshot } from './customer-payment';
import type { CustomerHttpOptions } from './customer-http';
import type { CartItem } from './commerce';
import type { AccountCartPaymentInput } from './customer-payment';

export type { PaymentMethod, PaymentOutcome } from './api';
export type { CustomerPaymentInput as PaymentSubmissionInput,
  CustomerPaymentResult as PaymentSubmissionResult } from './customer-payment';
export type PaymentStatus = 'idle' | PaymentSubmissionResult['status'];

export interface CodVerification {
  readonly challengeId: string;
  readonly maskedMobile: string;
  readonly expiresAt: number;
  readonly resendAt: number;
  readonly verified: boolean;
}
export interface CodVerificationState {
  readonly status: 'idle' | 'loading' | 'sending' | 'verifying' | 'pending' | 'verified' | 'missing' | 'error';
  readonly maskedMobile?: string | null;
  readonly challengeId?: string;
  readonly expiresAt?: number;
  readonly resendAt?: number;
  readonly intent?: string;
  readonly errorCode?: string | null;
}
export interface PaymentState {
  readonly codVerification?: CodVerificationState | null;
  readonly upiQr: string | null;
  readonly status: PaymentStatus;
  readonly method: PaymentMethod | null;
  readonly submissionId: string | null;
  readonly orderId: string | null;
  readonly order: CompletedOrderSnapshot | null;
  readonly errorCode: string | null;
}

export interface PaymentRequestOptions extends CustomerHttpOptions {
  readonly customerId?: string;
  readonly onUnauthorized?: () => void;
}

export type PaymentRecoveryStatus = 'success' | 'empty' | 'storage-unavailable'
  | 'storage-error' | 'invalid-data' | 'superseded' | 'unauthorized';

export interface PaymentRecoveryTicket {
  readonly version: 2 | 3;
  readonly customerId: string;
  readonly source: ProductSource;
  readonly submissionId: string;
  readonly purchasedLines: readonly CartItem[] | null;
  readonly mode?: 'legacy' | 'account-cart';
  readonly cartRevision?: number | null;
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
  remember(id: string, purchasedLines?: readonly CartItem[] | null,
    scope?: { readonly mode: 'legacy' | 'account-cart'; readonly cartRevision?: number | null }): PaymentRecoverySnapshot;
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
  readonly mode?: 'legacy' | 'account-cart';
  readonly recovery: PaymentRecoveryService;
  readonly createSubmissionId: () => string;
  readonly submitPayment: (
    payment: PaymentSubmissionInput['payment'], id: string, options: {
      canSubmit: () => boolean; onPrepared: (lines: readonly CartItem[], cartRevision?: number) => void;
      onDispatch: () => boolean;
    },
  ) => Promise<PaymentSubmissionResult | { readonly status: 'order_changed' }>;
  readonly checkPaymentSubmission: (
    id: string, options?: { readonly expectedOrderId?: string; readonly mode?: 'legacy' | 'account-cart' },
  ) => Promise<PaymentSubmissionResult>;
  readonly discoverPaymentSubmission: () => Promise<PaymentSubmissionResult | null>;
  readonly clearPurchasedCartOnce: (id: string, lines: readonly CartItem[]) => boolean;
  readonly refreshAccountCart?: (isCurrent: () => boolean) => Promise<void>;
  readonly onRecoveryChange?: () => void;
}

export interface PaymentService {
  codVerification(action: 'send' | 'resend' | 'verify', input: unknown,
    options?: PaymentRequestOptions): Promise<CodVerification>;
  submitOrder(input: PaymentSubmissionInput, submissionId: string, options?: PaymentRequestOptions):
    Promise<PaymentSubmissionResult>;
  submitCartOrder(input: AccountCartPaymentInput, submissionId: string, options?: PaymentRequestOptions):
    Promise<PaymentSubmissionResult>;
  getCartSubmission(submissionId: string, options?: PaymentRequestOptions): Promise<PaymentSubmissionResult>;
  getCartUnresolved(source: ProductSource, options?: PaymentRequestOptions): Promise<PaymentSubmissionResult | null>;
  getSubmission(submissionId: string, options?: PaymentRequestOptions): Promise<PaymentSubmissionResult>;
  getUnresolved(source: ProductSource, options?: PaymentRequestOptions): Promise<PaymentSubmissionResult | null>;
  getOrder(orderId: string, options?: PaymentRequestOptions): Promise<CustomerOrderSnapshot>;
  getUpiQr(options?: PaymentRequestOptions): Promise<string>;
  dispose(): void;
}
