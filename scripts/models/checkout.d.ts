import type { CouponDefinition, CouponEligibilityInput, CouponRejection, OrderSelectionPreferences, ShippingMethodId } from './order';
import type { ProductSource } from './product';
import type { FormErrors, FormSchema, FormValues, FieldType } from './forms';

export interface CheckoutDraftBranch {
  readonly fieldTypes: Readonly<Record<string, FieldType>>;
  readonly values: FormValues;
}
export interface CheckoutContactTarget {
  isCurrent(): boolean;
}
export interface CheckoutDraft {
  readonly version: 4;
  readonly ownerCustomerId: string;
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

export interface CouponValidationContext extends CouponEligibilityInput {
  readonly fingerprint: string;
}

export interface CheckoutState extends OrderSelectionPreferences {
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
  readonly errors: FormErrors;
}
export interface CheckoutValidationInput {
  readonly billingRequired?: boolean;
  readonly billingSchema?: FormSchema | null;
  readonly billingValues?: FormValues;
  readonly contactSchema: FormSchema | null;
  readonly addressSchema: FormSchema | null;
  readonly contactValues: FormValues;
  readonly addressValues: FormValues;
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
  readonly errors: Readonly<Record<'contact' | 'address' | 'shipping' | 'billing', FormErrors>>;
  readonly reasons: readonly string[];
  readonly checkoutValid: boolean;
  readonly valid: boolean;
}

export interface PaymentEntryState {
  getState(): Pick<import('./product-discovery').ProductDiscoveryState, 'checkoutDraft' | 'checkoutDetails'>;
  getContactSchema(): FormSchema | null;
  getDeliveryAddressSchema(type?: 'delivery' | 'billing'): FormSchema | null;
  initializeCheckoutDraft(customerId?: string): unknown;
  initializeContactDetails(schema: FormSchema, owner: symbol): unknown;
  initializeDeliveryAddressDetails(schema: FormSchema, owner: symbol): unknown;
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
export interface CheckoutAddressTarget {
  readonly canPopulateDefault: boolean;
  readonly isCurrent: () => boolean;
}

export interface CheckoutAddressSelectionView {
  readonly status: 'idle' | 'loading' | 'resolving' | 'ready' | 'error' | 'retired';
  readonly addresses: readonly import('./account').SavedAddress[];
  readonly selectedAddressId: string | null;
  readonly disabled: boolean;
  readonly message: string;
}
