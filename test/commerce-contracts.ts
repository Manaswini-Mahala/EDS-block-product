import createCommerceService from '../scripts/services/commerce-service.js';
import type {
  CartEntry, CustomerCommerceSnapshot, CustomerCommerceResult,
  CustomerCommerceMutationOptions, CustomerCommerceMergeOptions,
} from '../scripts/models/commerce';

declare const browserEntry: CartEntry;
declare const snapshot: CustomerCommerceSnapshot;
declare const receipt: CustomerCommerceResult;
declare const options: CustomerCommerceMutationOptions;
declare const mergeOptions: CustomerCommerceMergeOptions;
const api = createCommerceService();
api.addCartEntry('local', { productId: 'synthetic', variantId: null, quantity: 1 }, options);
api.mergeGuestCart('local', { items: [] }, mergeOptions);
const browserPrice: number | null = browserEntry.referenceUnitPriceMinor;
const reserved: number = snapshot.cart[0].reservedQuantity;
if (receipt.status === 409) {
  const outcome: 'rejected' = receipt.outcome;
  const conflicts = receipt.body.conflicts;
  void outcome;
  void conflicts;
}
if (receipt.status === 204) {
  const body: null = receipt.body;
  void body;
}
// @ts-expect-error Account Cart does not replace browser-commerce contracts.
const accountEntry: CustomerCommerceSnapshot['cart'][number] = browserEntry;
// @ts-expect-error Authoritative snapshots are readonly.
snapshot.cart.push(accountEntry);
// @ts-expect-error A scope revision is mandatory for ordinary mutations.
api.removeCartEntry('local', 'id', mergeOptions);
// @ts-expect-error A source must be supported.
api.readSnapshot('foreign', options);
void browserPrice;
void reserved;
