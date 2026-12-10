import type { Money } from './currency';
import type { OrderTotals } from './order';
import type { ProductSource } from './product-discovery';

export type PaymentStatus = 'Pending' | 'Processing' | 'Successful' | 'Failed' | 'Cancelled' | 'Timed out';
export interface PaymentQuote {
  readonly quoteId: string;
  readonly checkoutId: string;
  readonly source: ProductSource;
  readonly revision: string;
  readonly money: Money;
  readonly breakdown: OrderTotals;
  readonly expiresAt: number;
}
export interface PaymentAttempt {
  readonly attemptId: string;
  readonly kind: 'razorpay-test' | 'card-simulated' | 'upi-simulated' | 'cod-simulated';
  readonly checkoutId: string;
  readonly source: ProductSource;
  readonly quoteId: string;
  readonly money: Money;
  readonly status: PaymentStatus;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly quoteExpiresAt: number;
  readonly quoteExpired: boolean;
  readonly localTimeoutReason: string | null;
  readonly providerOrderStatus: 'paid' | null;
  readonly paymentVerified: boolean;
  readonly reconciliationRequired: boolean;
  readonly retryAllowed: boolean;
  readonly nextReconciliationAt: number;
  readonly successfulAttemptId: string | null;
  readonly paymentAuthorization: {
    readonly authorizationId: string;
    readonly freshQuoteId: string;
    readonly expiresAt: number;
    readonly status: 'checking' | 'ready' | 'unknown' | 'expired' | 'consumed';
  } | null;
  readonly provider: { readonly orderId: string; readonly keyId: string } | null;
}
export interface PaymentCheckout {
  readonly checkoutId: string;
  readonly lifecycle: 'open' | 'completed' | 'closed' | 'replaced';
  readonly version: number;
  readonly predecessorId: string | null;
  readonly createdAt: number;
  readonly completedAt: number | null;
  readonly canComplete: boolean;
  readonly canClose: boolean;
  readonly replacementAvailable: boolean;
  readonly paymentBlocked: boolean;
  readonly manualReviewRequired: boolean;
  readonly completedOrder?: import('./order').CompletedOrderSnapshot | null;
  readonly attempts: readonly PaymentAttempt[];
}
export interface PaymentRecovery {
  readonly checkoutId: string | null;
  readonly checkout: PaymentCheckout | null;
  readonly singleUserLocalTest: true;
  readonly attempts: readonly PaymentAttempt[];
}
export interface PaymentHistory {
  readonly checkouts: readonly PaymentCheckout[];
  readonly nextCursor: number | null;
}
export type PaymentOperation = 'quote' | 'createAttempt' | 'getAttempt' | 'verifyAttempt'
  | 'cancelAttempt' | 'reconcileAttempt' | 'resumeAttempt' | 'getCheckout' | 'history'
  | 'createCheckout' | 'completeCheckout' | 'closeCheckout' | 'getUpiQr';
export interface PaymentInputs {
  readonly quote: { readonly checkoutId: string; readonly source: ProductSource;
    readonly items: readonly { readonly productId: string; readonly quantity: number }[];
    readonly shippingMethodId: string; readonly couponCode: string | null };
  readonly createAttempt: { readonly quoteId: string; readonly expectedMoney: Money;
    readonly kind?: 'card-simulated' | 'upi-simulated' | 'cod-simulated';
    readonly card?: { readonly outcome: 'success' | 'failure' | 'timeout' }; readonly upi?: {
      readonly option: 'qr' | 'id'; readonly id: string | null;
      readonly outcome: 'success' | 'failure' | 'timeout';
    }; readonly cod?: { readonly contactCheck: 'pass' | 'fail' } };
  readonly getUpiQr: Record<string, never>;
  readonly getAttempt: { readonly attemptId: string };
  readonly verifyAttempt: { readonly attemptId: string; readonly orderId: string;
    readonly paymentId: string; readonly signature: string };
  readonly cancelAttempt: { readonly attemptId: string };
  readonly reconcileAttempt: { readonly attemptId: string };
  readonly resumeAttempt: { readonly attemptId: string; readonly quoteId: string; readonly expectedMoney: Money };
  readonly getCheckout: { readonly checkoutId: string };
  readonly history: { readonly before?: number };
  readonly createCheckout: { readonly previousCheckoutId: string; readonly replacement?: {
    readonly quoteId: string; readonly expectedMoney: Money; readonly expectedVersion: number;
    readonly acknowledged: true;
  } };
  readonly completeCheckout: { readonly checkoutId: string };
  readonly closeCheckout: { readonly checkoutId: string };
}
export interface PaymentResults {
  readonly getUpiQr: { readonly imageDataUrl: string };
  readonly quote: PaymentQuote;
  readonly createAttempt: PaymentAttempt;
  readonly getAttempt: PaymentAttempt;
  readonly verifyAttempt: PaymentAttempt;
  readonly cancelAttempt: PaymentAttempt;
  readonly reconcileAttempt: PaymentAttempt;
  readonly resumeAttempt: PaymentAttempt;
  readonly getCheckout: PaymentCheckout;
  readonly history: PaymentHistory;
  readonly createCheckout: PaymentCheckout;
  readonly completeCheckout: PaymentCheckout;
  readonly closeCheckout: PaymentCheckout;
}
export interface PaymentRequestOptions { readonly operationId?: string; readonly signal?: AbortSignal }
export interface PaymentService {
  initialize(): Promise<{ readonly expiresAt: number; readonly recovery: PaymentRecovery;
    readonly recoveryRequired: boolean }>;
  execute<Operation extends PaymentOperation>(operation: Operation, input: PaymentInputs[Operation],
    options?: PaymentRequestOptions): Promise<{ readonly data: PaymentResults[Operation];
      readonly expiresAt: number; readonly recoveryRequired: boolean }>;
  dispose(): void;
}
export interface PaymentReview {
  readonly fingerprint: string;
  readonly quoteId: string;
  readonly accepted: boolean;
}
export interface PaymentState {
  readonly upiQr: string | null;
  readonly recoveryRequired: boolean;
  readonly session: { readonly status: 'idle' | 'pending' | 'ready' | 'error'; readonly expiresAt: number | null };
  readonly quote: PaymentQuote | null;
  readonly attempts: Readonly<Record<string, PaymentAttempt>>;
  readonly checkouts: Readonly<Record<string, Omit<PaymentCheckout, 'attempts'> & { readonly attemptIds: readonly string[] }>>;
  readonly activeCheckoutId: string | null;
  readonly binding: { readonly attemptId: string; readonly checkoutId: string;
    readonly source: ProductSource; readonly fingerprint: string } | null;
  readonly history: { readonly checkoutIds: readonly string[]; readonly nextCursor: number | null };
  readonly operation: { readonly name: string | null; readonly status: 'idle' | 'pending' | 'ready' | 'error' | 'uncertain'; readonly code: string | null };
  readonly review: PaymentReview | null;
}