const documents = new WeakMap();

export function registerReviewTarget(block, scope, open, refresh) {
  if (!documents.has(block.ownerDocument)) documents.set(block.ownerDocument, new Set());
  const targets = documents.get(block.ownerDocument);
  const target = {
    block, scope, open, refresh,
  };
  targets.add(target);
  return () => targets.delete(target);
}

function matches(target, source, productId) {
  const scope = target.scope();
  return target.block.isConnected && scope?.source === source && scope.productId === productId;
}

export function openProductReview(origin, source, productId) {
  const targets = [...(documents.get(origin.ownerDocument) || [])]
    .filter((target) => matches(target, source, productId))
    .sort((first, second) => {
      const position = first.block.compareDocumentPosition(second.block);
      if (position === 4 || position === 20) return -1;
      if (position === 2 || position === 10) return 1;
      return 0;
    });
  const section = origin.closest('.section');
  const target = targets.find((entry) => section && entry.block.closest('.section') === section)
    || targets[0];
  target?.open();
  return Boolean(target);
}

export function refreshProductReviews(doc, source, productId) {
  [...(documents.get(doc) || [])].filter((target) => matches(target, source, productId))
    .forEach((target) => target.refresh());
}
