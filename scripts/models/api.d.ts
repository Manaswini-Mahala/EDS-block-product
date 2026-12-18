import type { CartItem } from './commerce';
import type { Money } from './currency';
import type { CompletedOrderPaymentMethod, CompletedOrderSnapshot, ShippingMethodId } from './order';
import type { ProductSource } from './product';

export type PaymentMethod = CompletedOrderPaymentMethod;
export type PaymentOutcome = 'success' | 'failure' | 'timeout';

export interface PaymentSubmissionInput {
  readonly source: ProductSource;
  readonly items: readonly CartItem[];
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

export type PaymentSubmissionResult = {
  readonly submissionId: string;
  readonly updatedAt: number;
} & (
  | {
    readonly status: 'successful';
    readonly orderId: string;
    readonly order: CompletedOrderSnapshot;
  }
  | {
    readonly status: 'processing' | 'failed' | 'timed_out' | 'unknown';
    readonly orderId: null;
    readonly order?: never;
  }
);

export interface ApiErrorResponse {
  readonly code: string;
}

export interface UpiQrResponse {
  readonly imageDataUrl: string;
}
