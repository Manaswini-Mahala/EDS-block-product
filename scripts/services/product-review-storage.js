export function validReview(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 3
    && typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 100
    && Number.isInteger(value.rating) && value.rating >= 1 && value.rating <= 5
    && typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= 5000;
}

export default function createReviewStorage(getStorage = () => window.localStorage) {
  function key(source, productId) {
    if (!['local', 'dummyjson'].includes(source) || typeof productId !== 'string'
      || !productId.trim() || productId !== productId.trim()) throw new TypeError('Invalid review scope');
    return `product-discovery.reviews.v1.${source}.${encodeURIComponent(productId)}`;
  }
  function read(source, productId) {
    let raw;
    try {
      raw = getStorage().getItem(key(source, productId));
    } catch {
      return { status: 'unavailable', reviews: [] };
    }
    if (raw === null) return { status: 'empty', reviews: [] };
    try {
      if (typeof raw !== 'string') return { status: 'invalid-data', reviews: [] };
      const data = JSON.parse(raw);
      if (!data || Object.keys(data).length !== 4 || data.version !== 1 || data.source !== source
        || data.productId !== productId || !Array.isArray(data.reviews)
        || data.reviews.length > 200 || !Array.from(data.reviews).every(validReview)) {
        return { status: 'invalid-data', reviews: [] };
      }
      return { status: 'success', reviews: data.reviews };
    } catch {
      return { status: 'invalid-data', reviews: [] };
    }
  }
  function append(source, productId, review) {
    if (!validReview(review)) return { status: 'invalid-data' };
    const stored = read(source, productId);
    if (!['empty', 'success'].includes(stored.status)) return { status: stored.status };
    if (stored.reviews.length >= 200) return { status: 'full' };
    const reviews = [...stored.reviews, { ...review }];
    try {
      getStorage().setItem(key(source, productId), JSON.stringify({
        version: 1, source, productId, reviews,
      }));
      return { status: 'success', reviews };
    } catch {
      return { status: 'unavailable' };
    }
  }
  return { read, append };
}
