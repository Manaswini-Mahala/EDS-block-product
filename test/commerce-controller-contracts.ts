import createCommerceController from '../scripts/controllers/commerce-controller.js';
import type { CommerceLifecycle, AccountCartEntry, CartEntry } from '../scripts/models/commerce';
declare const lifecycle: CommerceLifecycle;
declare const entry: AccountCartEntry;
const compatible: CartEntry = entry;
const controller = createCommerceController();
controller.addCartEntry({ productId: 'synthetic', variantId: null, quantity: 1 }, 'id');
// @ts-expect-error Caller-owned operation IDs are required.
controller.removeCartEntry('entry');
// @ts-expect-error The Controller does not accept caller-supplied revisions.
controller.addCartEntry({ productId: 'synthetic', variantId: null, quantity: 1 }, 'id', 2);
// @ts-expect-error Commerce metadata is immutable.
lifecycle.backendRevision = 3;
// @ts-expect-error There is no second subscription store.
controller.subscribe(() => {});
void compatible;
