import type { ProductSource } from '../models/product';
import type { ProductFilters } from '../models/product-discovery';
import type { PaymentStatus } from '../models/payment';
import type { shippingMethods } from '../config/checkout.js';
import type { AuthStateChanged, AuthOperationChanged } from '../models/auth';
import type { ReturnStatus } from '../models/returns';

export interface ApplicationEvents {
  readonly 'return.created': { readonly revision: number; readonly returnId: string; readonly orderId: string; readonly status: ReturnStatus };
  readonly 'return.status.changed': { readonly revision: number; readonly returnId: string; readonly orderId: string; readonly status: ReturnStatus };
  readonly 'account.profile.changed': { readonly revision: number };
  readonly 'account.addresses.changed': { readonly revision: number };
  readonly 'auth.reconciliation.requested': { readonly reason: 'payment' };
  readonly 'auth.state.changed': AuthStateChanged;
  readonly 'auth.operation.changed': AuthOperationChanged;
  readonly 'discovery.filter.requested':
    | { readonly scopeId: string; readonly action: 'open'; readonly triggerId: string }
    | { readonly scopeId: string; readonly action: 'status' };
  readonly 'discovery.comparison.requested': {
    readonly scopeId: string;
    readonly triggerId: string;
  };
  readonly 'discovery.filter.status.changed': {
    readonly scopeId: string;
    readonly count: number;
    readonly available: boolean;
    readonly dialogId: string;
  };
  readonly 'discovery.filters.changed': {
    readonly source: ProductSource;
    readonly changedKeys: readonly (keyof ProductFilters)[];
  };
  readonly 'cart.changed': { readonly source: ProductSource };
  readonly 'checkout.shipping.changed': {
    readonly source: ProductSource;
    readonly methodId: (typeof shippingMethods)[number]['id'];
  };
  readonly 'payment.state.changed': {
    readonly source: ProductSource;
    readonly status: PaymentStatus;
  };
}
