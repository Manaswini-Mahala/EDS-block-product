export default function seedHistoricalWishlist(store, storage, ids) {
  const snapshot = store.getState();
  const source = store.getProductSourceSelection()?.source;
  if (snapshot.commerce.mode !== 'guest' || !source || snapshot.status !== 'ready') {
    throw new Error('Historical Wishlist fixtures require initialized guest commerce.');
  }
  storage.setItem(`product-discovery.commerce.v3.${source}`, JSON.stringify({
    version: 3,
    source,
    cart: snapshot.cart,
    wishlistIds: ids,
    savedForLater: snapshot.savedForLater,
  }));
  store.resumeCommerce();
  if (JSON.stringify(store.getState().wishlistIds) !== JSON.stringify(ids)) {
    throw new Error('Historical Wishlist fixture was not restored.');
  }
}
