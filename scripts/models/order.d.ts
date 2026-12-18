import type { Money } from './currency';
import type { ProductSource } from './product-discovery';

export type ShippingMethodId = 'standard' | 'express' | 'same-day';
export interface CheckoutDraftBranch {
  readonly fieldTypes: Readonly<Record<string, import('./forms').FieldType>>;
  readonly values: import('./forms').FormValues;
}
export interface CheckoutDraft {
  readonly version: 3;
  readonly source: ProductSource;
  readonly checkoutId: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly contact: CheckoutDraftBranch | null;
  readonly deliveryAddress: CheckoutDraftBranch | null;
  readonly billingAddress: CheckoutDraftBranch | null;
  readonly billingSameAsDelivery: boolean;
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
    readonly reason?: CouponRejection['reason'];
    readonly minimumSubtotalMinor?: number;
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

export type OrderCalculation =
  | { readonly status: 'invalid'; readonly reason: string; readonly totals: null }
  | {
    readonly status: 'ready';
    readonly reason: null;
    readonly itemCount: number;
    readonly shipping: ShippingMethod;
    readonly totals: OrderTotals;
  };

export interface CouponValidationContext {
  readonly source: ProductSource;
  readonly fingerprint: string;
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
  readonly billingRequired?: boolean;
  readonly billingSchema?: import('./forms').FormSchema | null;
  readonly billingValues?: import('./forms').FormValues;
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

export type CheckoutDetailsInput = Omit<CheckoutValidationInput, 'sections'>;
export interface CheckoutDetailsResult {
  readonly errors: Readonly<Record<'contact' | 'address' | 'shipping' | 'billing', import('./forms').FormErrors>>;
  readonly reasons: readonly string[];
  readonly checkoutValid: boolean;
  readonly valid: boolean;
}

export interface PaymentEntryState {
  getState(): Pick<import('./product-discovery').ProductDiscoveryState, 'checkoutDraft' | 'checkoutDetails'>;
  getContactSchema(): import('./forms').FormSchema | null;
  getDeliveryAddressSchema(type?: 'delivery' | 'billing'): import('./forms').FormSchema | null;
  initializeCheckoutDraft(): unknown;
  initializeContactDetails(schema: import('./forms').FormSchema, owner: symbol): unknown;
  initializeDeliveryAddressDetails(schema: import('./forms').FormSchema, owner: symbol): unknown;
  releaseContactDetails(owner: symbol): void;
  releaseDeliveryAddressDetails(owner: symbol): void;
}
export interface PaymentEntryOptions {
  readonly state: PaymentEntryState;
  readonly document: Document;
  readonly source: ProductSource;
  readonly fetchImpl?: typeof fetch;
  readonly loadFields?: typeof import('../forms/loader').default;
  readonly loadShipping?: typeof import('../config/shipping-presentation').default;
}

export interface CompletedOrderLine {
  readonly productId: string;
  readonly variantId?: string;
  readonly variantLabel?: string;
  readonly sku?: string;
  readonly name: string;
  readonly image?: string | null;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly lineTotal: Money;
}

export type CompletedOrderPaymentMethod = 'card' | 'upi' | 'cod';

export interface CompletedOrderSnapshot {
  readonly orderId: string;
  readonly orderReference: string;
  readonly source: ProductSource;
  readonly completedAt: string;
  readonly lines: readonly CompletedOrderLine[];
  readonly canonicalTotals: OrderTotals;
  readonly displayedTotals: OrderTotals;
  readonly shippingMethodId: ShippingMethodId;
  readonly couponCode: string | null;
  readonly paymentMethod: CompletedOrderPaymentMethod;
  readonly outcome: 'simulated' | 'accepted';
}