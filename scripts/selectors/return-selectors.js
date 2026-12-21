/** @param {import('../models/returns').ReturnSnapshot} snapshot */
export function selectReturnedProducts(snapshot) {
  const products = snapshot.selectedOrder.data?.products ?? [];
  return Object.freeze(snapshot.draft.items.map((item) => Object.freeze({
    ...item, product: products.find((product) => product.lineId === item.lineId) ?? null,
  })));
}
/** @param {import('../models/returns').ReturnSnapshot} snapshot */
export function selectReturnStepValidity(snapshot) {
  const order = snapshot.selectedOrder;
  const products = selectReturnedProducts(snapshot);
  const selected = order.status === 'ready' && order.data?.eligible === true && order.data.orderId === snapshot.draft.orderId;
  const quantities = selected && products.length > 0 && products.every((item) => item.product
    && Number.isSafeInteger(item.quantity) && item.quantity > 0 && item.quantity <= item
    .product.remainingQuantity);
  const details = quantities && products.every((item) => order.data?.reasons.includes(item.reason));
  const preview = details && snapshot.preview.status === 'ready' && snapshot.preview.data?.orderId === snapshot.draft.orderId
    && snapshot.preview.data.items.length === products.length && snapshot.preview.data.items
    .every((item) => products
      .some((selectedItem) => selectedItem.lineId === item.lineId && selectedItem
        .quantity === item.quantity));
  return Object.freeze({
    select_order: selected,
    select_products: quantities,
    return_details: details,
    refund_summary: preview,
    review_submit: preview && snapshot.draft.confirmed,
  });
}
/** @param {import('../models/returns').ReturnSnapshot} snapshot */
export function selectReturnNavigation(snapshot) {
  const validity = selectReturnStepValidity(snapshot);
  const locked = snapshot.submission.status === 'submitting' || snapshot.submission.status === 'uncertain'
    || snapshot.submission.status === 'completed' || snapshot.recovery.status !== 'clear';
  return Object.freeze({
    canNext: !!snapshot.owner && !locked && snapshot.draft.step !== 'review_submit' && validity[snapshot.draft.step],
    canBack: !!snapshot.owner && !locked && snapshot.draft.step !== 'select_order',
    canSubmit: !!snapshot.owner && !locked && snapshot.draft.step === 'review_submit' && validity.review_submit,
    locked,
  });
}
