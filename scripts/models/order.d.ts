import type { Money } from './currency';
import type { ProductSource } from './product-discovery';

export type ShippingMethodId = 'standard' | 'express' | 'same-day';
export interface CheckoutDraftBranch {
  readonly fieldTypes: Readonly<Record<string, import('./forms').FieldType>>;
  readonly values: import('./forms').FormValues;
}
export interface CheckoutDraft {
  readonly version: 1;
  readonly source: ProductSource;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly contact: CheckoutDraftBranch | null;
  readonly deliveryAddress: CheckoutDraftBranch | null;
}
export type ShippingIcon = 'truck' | 'zap' | 'clock';
export interface ShippingPresentation {
  readonly id: ShippingMethodId;
  readonly label: string;
  readonly description: string;
  readonly icon: ShippingIcon;
}
export type CommerceStep = 'cart' | 'checkout' | 'payment' | 'order-confirmation';
export type CouponStatus = 'none' | 'idle' | 'pending' | 'valid' | 'invalid' | 'error';
export interface CheckoutPreferences {
  readonly version: 1;
  readonly source: ProductSource;
  readonly shippingMethodId: ShippingMethodId;
  readonly couponCode: string | null;
}
export interface CheckoutState {
  readonly shippingMethodId: ShippingMethodId;
  readonly appliedCoupon: {
    readonly definition: CouponDefinition;
    readonly fingerprint: string;
  } | null;
  readonly coupon: {
    readonly code: string | null;
    readonly status: CouponStatus;
    readonly fingerprint: string | null;
    readonly message: string;
  };
  readonly persistence: {
    readonly readStatus: 'idle' | 'empty' | 'success' | 'invalid-data' | 'storage-unavailable' | 'storage-error';
    readonly writeStatus: 'idle' | 'success' | 'invalid-data' | 'storage-unavailable' | 'storage-error';
  };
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

export interface CouponValidationContext {
  readonly source: ProductSource;
  readonly fingerprint: string;
  readonly hasItems: boolean;
}

export interface CouponDefinition {
  readonly code: string;
  readonly type: 'percentage';
  readonly basisPoints: number;
  readonly active: boolean;
  readonly maximumDiscountMinor: number | null;
}

export type CouponValidationResult =
  | { readonly status: 'valid'; readonly message: string; readonly definition: CouponDefinition }
  | { readonly status: 'invalid'; readonly message: string };

export interface OrderReadiness {
  readonly merchandiseEligible: boolean;
  readonly calculationValid: boolean;
  readonly persistenceReady: boolean;
  readonly workflowAvailable: boolean;
  readonly canProceed: boolean;
}

export type OrderPresentation = 'summary' | 'compact';

export type CheckoutRole = 'contact' | 'address' | 'shipping' | 'summary';
export type CheckoutSectionStatus = 'missing' | 'duplicate' | 'loading' | 'error' | 'detached' | 'ready';
export interface CheckoutSectionResult {
  readonly status: CheckoutSectionStatus;
  readonly valid: boolean;
  readonly errors: import('./forms').FormErrors;
}
export interface CheckoutValidationInput {
  readonly contactSchema: import('./forms').FormSchema | null;
  readonly addressSchema: import('./forms').FormSchema | null;
  readonly contactValues: import('./forms').FormValues;
  readonly addressValues: import('./forms').FormValues;
  readonly shippingMethodId: string;
  readonly sections: Readonly<Record<CheckoutRole, CheckoutSectionStatus>>;
  readonly order: Pick<OrderReadiness, 'merchandiseEligible' | 'calculationValid' | 'persistenceReady'>
    & { readonly reasons: readonly string[] } | null;
  readonly couponStatus: CouponStatus;
}
export interface CheckoutValidationResult {
  readonly sections: Readonly<Record<CheckoutRole, CheckoutSectionResult>>;
  readonly reasons: readonly string[];
  readonly validationReady: boolean;
  readonly navigationAllowed: false;
}

export interface CompletedOrderLine {
  readonly productId: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly lineTotal: Money;
}

export interface CompletedOrderSnapshot {
  readonly source: ProductSource;
  readonly completedAt: string;
  readonly lines: readonly CompletedOrderLine[];
  readonly canonicalTotals: OrderTotals;
  readonly displayedTotals: OrderTotals;
  readonly shippingMethodId: ShippingMethodId;
  readonly couponCode: string | null;
}