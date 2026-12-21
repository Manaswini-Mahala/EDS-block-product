import type { CommerceController, CommerceInteractionResult } from '../scripts/models/commerce';
import createInteraction from '../scripts/utils/commerce-interaction.js';

export function consumerContracts(controller: CommerceController) {
  const pending: Promise<CommerceInteractionResult> = controller.addToCart('item', 1);
  // @ts-expect-error Quantities must be numbers.
  controller.addToCart('item', '1');
  // @ts-expect-error Wishlist selection must be explicit boolean intent.
  controller.setWishlistSelected('item', 'true');
  pending.then((result) => {
    // @ts-expect-error Private operation receipts are not consumer results.
    result.receipt;
  });
  const interaction = createInteraction({
    isCurrent: () => true, getScope: () => ['guest', null, 'local'], changed: () => {},
    toast: { show: (notice) => { notice.message.toUpperCase(); } },
  });
  interaction.run('item', () => pending);
  return interaction;
}
