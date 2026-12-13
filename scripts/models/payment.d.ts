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

export interface PaymentService {
  submitOrder(input: PaymentSubmissionInput, submissionId: string, options?: PaymentRequestOptions):
    Promise<PaymentSubmissionResult>;
  getSubmission(submissionId: string, options?: PaymentRequestOptions): Promise<PaymentSubmissionResult>;
  getOrder(orderId: string, options?: PaymentRequestOptions): Promise<CompletedOrderSnapshot>;
  getUpiQr(options?: PaymentRequestOptions): Promise<string>;
  dispose(): void;
}
