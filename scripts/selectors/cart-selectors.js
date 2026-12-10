/* eslint-env es2021 */
export function canonicalPriceMinor(price) {
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
  const [mantissa, power = '0'] = String(price).split('e');
  const [integer, fraction = ''] = mantissa.split('.');
  const exponent = Number(power) - fraction.length + 2;
  const coefficient = BigInt(integer + fraction);
  const denominator = exponent < 0 ? 10n ** BigInt(-exponent) : 1n;
  const numerator = exponent > 0 ? coefficient * (10n ** BigInt(exponent)) : coefficient;
  const rounded = (numerator + denominator / 2n) / denominator;
  return rounded <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rounded) : null;
}

export function selectAddCapacity(snapshot, product) {
  const quantity = snapshot.cart.find((entry) => entry.productId === product.id)?.quantity ?? 0;
  return product.availability === false ? 0
    : Math.max(0, (product.stock ?? Number.MAX_SAFE_INTEGER) - quantity);
}

export function selectCart(snapshot, pricing) {
  const products = new Map(snapshot.products.map((product) => [product.id, product]));
  const lines = snapshot.cart.map((entry) => {
    const product = products.get(entry.productId);
    const issues = [];
    if (!product) issues.push('This product is no longer available.');
    else {
      if (product.availability === false) issues.push('This product is unavailable.');
      if (product.stock === undefined) issues.push('Stock quantity could not be verified.');
      else if (entry.quantity > product.stock) issues.push(`Only ${product.stock} available. Reduce the quantity or remove this item.`);
    }
    const unitPrice = pricing?.status === 'ready'
      && Object.prototype.hasOwnProperty.call(pricing.amounts, entry.productId)
      ? pricing.amounts[entry.productId] : null;
    let lineTotal = null;
    if (unitPrice) {
      const total = BigInt(unitPrice.minorUnits) * BigInt(entry.quantity);
      if (total <= BigInt(Number.MAX_SAFE_INTEGER)) {
        lineTotal = Object.freeze({ ...unitPrice, minorUnits: Number(total) });
      } else issues.push('The line total exceeds the supported amount. Reduce the quantity.');
    } else issues.push('Current price is unavailable.');
    const currentPriceMinor = canonicalPriceMinor(product?.price);
    return Object.freeze({
      ...entry,
      product,
      unitPrice,
      lineTotal,
      currentPriceMinor,
      priceChanged: currentPriceMinor !== null && entry.referenceUnitPriceMinor !== null
        && currentPriceMinor !== entry.referenceUnitPriceMinor,
      issues: Object.freeze(issues),
    });
  });
  const verified = snapshot.catalogueRefresh?.status === 'ready';
  return Object.freeze({
    lines: Object.freeze(lines),
    saved: Object.freeze(snapshot.savedForLaterIds.map((productId) => Object.freeze({
      productId, product: products.get(productId),
    }))),
    canCheckout: verified && lines.length > 0 && lines.every((line) => !line.issues.length),
    verified,
  });
}
