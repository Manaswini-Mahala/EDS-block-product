import type { PaymentSubmissionInput } from './api';
import type { CompletedOrderSnapshot, CouponDefinition } from './order';
import type { ExchangeRate, Money } from './currency';

export interface Fulfillment {
  readonly recipientName: string;
  readonly email: string;
  readonly mobile: string;
  readonly deliveryAddress: {
    readonly line1: string;
    readonly line2: string;
    readonly city: string;
    readonly region: string;
    readonly postalCode: string;
    readonly countryCode: string;
  };
}
export interface CustomerPaymentInput extends PaymentSubmissionInput {
  readonly fulfillment: Fulfillment;
}
export interface AccountCartPaymentInput extends Omit<CustomerPaymentInput, 'items'> {
  readonly version: 2;
  readonly cart: {
    readonly revision: number;
    readonly entries: readonly {
      readonly entryId: string;
      readonly productId: string;
      readonly variantId: string | null;
      readonly quantity: number;
    }[];
  };
}
export type CartPaymentProvenance =
  | { readonly mode: 'legacy'; readonly status: 'not-applicable' }
  | { readonly mode: 'account-cart'; readonly status: 'reserved' | 'reconciled' | 'released';
    readonly admittedRevision: number; readonly reservationRevision: number;
    readonly resolvedRevision: number | null };
export type CustomerOrderSnapshot = CompletedOrderSnapshot & {
  readonly version: 1;
  readonly lines: readonly (CompletedOrderSnapshot['lines'][number] & {
    readonly canonicalUnitPrice: Money;
    readonly canonicalLineTotal: Money;
  })[];
  readonly fulfillment: Fulfillment;
  readonly pricingEvidence: {
    readonly ruleRevision: number;
    readonly coupon: CouponDefinition | null;
    readonly fx: Pick<ExchangeRate, 'base'|'target'|'rate'|'asOf'>;
    readonly rate: ExchangeRate;
  };
} & (
  | { readonly paymentMethod: 'cod'; readonly paymentStatus: 'due_on_delivery' }
  | { readonly paymentMethod: 'card'|'upi'; readonly paymentStatus: 'simulated_paid' }
);
export type CustomerPaymentResult = (
  | { readonly submissionId: string; readonly status: 'successful'; readonly orderId: string;
    readonly updatedAt: number; readonly order: CustomerOrderSnapshot }
  | { readonly submissionId: string; readonly status: 'processing'|'failed'|'timed_out'|'unknown';
    readonly orderId: null; readonly updatedAt: number; readonly order?: never }
) & { readonly cart?: CartPaymentProvenance };
