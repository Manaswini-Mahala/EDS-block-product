import type { CartSelectionInput } from './commerce';
import type { Money } from './currency';
import type { ProductSource } from './product';

export type ShippingMethodId = 'standard' | 'express' | 'same-day';
export interface CheckoutPreferences {
  readonly version: 1;
  readonly source: ProductSource;
  readonly shippingMethodId: ShippingMethodId;
  readonly couponCode: string | null;
}
export interface OrderTotals {
  readonly subtotal: Money;
  readonly discount: Money;
  readonly tax: Money;
  readonly shipping: Money;
  readonly total: Money;
}
export interface ShippingEligibility {
  readonly status: 'eligible' | 'ineligible' | 'unknown';
  readonly reason?: string;
}
export interface ShippingMethod {
  readonly id: ShippingMethodId;
  readonly name: string;
  readonly estimate: string;
  readonly priceMinor: number;
}

export type OrderCalculation =
  | { readonly status: 'invalid'; readonly reason: string; readonly totals: null }
  | {
    readonly status: 'ready';
    readonly reason: null;
    readonly itemCount: number;
    readonly shipping: ShippingMethod;
    readonly totals: OrderTotals;
  };

export interface CouponEligibilityInput {
  readonly source: ProductSource;
  readonly hasItems: boolean;
  readonly subtotalMinor?: number;
}

interface CouponBase {
  readonly code: string;
  readonly active: boolean;
  readonly maximumDiscountMinor?: number | null;
  readonly minimumSubtotalMinor?: number | null;
  readonly expiresAt?: string | null;
}
export type CouponDefinition = CouponBase & (
  | { readonly type: 'percentage'; readonly basisPoints: number }
  | { readonly type: 'fixed'; readonly amountMinor: number }
);
export interface CouponRejection {
  readonly status: 'invalid';
  readonly reason: 'invalid' | 'inactive' | 'expired' | 'minimum' | 'empty' | 'unavailable';
  readonly message: string;
  readonly minimumSubtotalMinor?: number;
}
export type CouponEligibilityResult = { readonly status: 'valid' } | CouponRejection;
export type CouponValidationResult =
  | { readonly status: 'valid'; readonly message: string; readonly definition: CouponDefinition }
  | CouponRejection;

export interface OrderSelectionPreferences {
  readonly shippingMethodId: ShippingMethodId;
  readonly appliedCoupon: { readonly definition: CouponDefinition } | null;
  readonly coupon: { readonly status: string };
  readonly persistence: { readonly readStatus: string; readonly writeStatus: string };
}
export interface OrderSelectionInput extends CartSelectionInput {
  readonly commercePersistence: OrderSelectionPreferences['persistence'];
}

export type CompletedOrderLine = {
  readonly productId: string;
  readonly variantId?: string;
  readonly name: string;
  readonly image: string | null;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly lineTotal: Money;
} & (
  | { readonly variantLabel: string; readonly sku: string }
  | { readonly variantLabel?: never; readonly sku?: never }
);

export type CompletedOrderPaymentMethod = 'card' | 'upi' | 'cod';
export type CompletedOrderSnapshot = {
  readonly orderId: string;
  readonly orderReference: string;
  readonly source: ProductSource;
  readonly completedAt: string;
  readonly lines: readonly CompletedOrderLine[];
  readonly canonicalTotals: OrderTotals;
  readonly displayedTotals: OrderTotals;
  readonly shippingMethodId: ShippingMethodId;
  readonly couponCode: string | null;
} & (
  | { readonly paymentMethod: 'cod'; readonly outcome: 'accepted' }
  | { readonly paymentMethod: Exclude<CompletedOrderPaymentMethod, 'cod'>; readonly outcome: 'simulated' }
);
