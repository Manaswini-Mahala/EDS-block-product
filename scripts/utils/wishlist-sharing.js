/* eslint-env es2021 */
import { buildProductUrl } from './product-navigation.js';

/** @param {readonly {product: import('../models/product').Product | null}[]} items
 * @param {import('../models/product').ProductSource} source
 * @param {string} origin @param {string} title */
export function buildWishlistShare(items, source, origin, title) {
  const base = new URL(origin);
  if (!['http:', 'https:'].includes(base.protocol)) throw new TypeError('Invalid sharing origin.');
  const text = items.flatMap(({ product }) => (product ? [
    `${product.name}\n${new URL(buildProductUrl(product.id, source), base.origin).href}`,
  ] : [])).join('\n\n');
  return text ? Object.freeze({ title, text }) : null;
}

/** @param {ShareData} data
 * @param {{navigator?: {share?: (data: ShareData) => Promise<void>,
 * canShare?: (data: ShareData) => boolean, clipboard?: Pick<Clipboard, 'writeText'>},
 * isCurrent?: () => boolean}} [options]
 * @returns {Promise<'shared'|'copied'|'cancelled'|'retired'>} */
export async function shareWishlist(data, {
  navigator: browser = globalThis.navigator, isCurrent = () => true,
} = {}) {
  if (!isCurrent()) return 'retired';
  try {
    if (browser?.share && (!browser.canShare || browser.canShare(data))) {
      await browser.share(data);
      return isCurrent() ? 'shared' : 'retired';
    }
    if (!browser?.clipboard?.writeText || !data.text) throw new Error('Clipboard unavailable.');
    await browser.clipboard.writeText(data.text);
    return isCurrent() ? 'copied' : 'retired';
  } catch (error) {
    if (!isCurrent()) return 'retired';
    if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
    throw error;
  }
}
