import { supportedCurrencies } from './currency.js';

export const homepageCurrencyPath = '/index.plain.html';

/** @typedef {import('../models/currency').CurrencyCode} CurrencyCode */
/** @typedef {Readonly<{currency: CurrencyCode, expiresAt: number,
 * reusable?: boolean}>} ProductCurrencyConfiguration */

/** @param {ParentNode} root @returns {CurrencyCode} */
export function readHomepageCurrency(root) {
  const listings = root.querySelectorAll('.product-listing');
  if (listings.length !== 1) throw new Error('Exactly one homepage Product Listing is required.');
  const rows = Array.from(listings[0].children).filter((row) => (
    (row.children[0]?.textContent ?? row.textContent ?? '').trim().toLowerCase() === 'currency'
  ));
  if (rows.length !== 1 || rows[0].children.length !== 2) {
    throw new Error('Exactly one two-cell Currency row is required.');
  }
  const currency = (rows[0].children[1].textContent ?? '').trim().toUpperCase();
  const supported = supportedCurrencies.find(({ code }) => code === currency);
  if (!supported) throw new Error('Homepage currency is unavailable.');
  return supported.code;
}

/** @param {string} html @param {Document} [doc] @returns {CurrencyCode} */
export function parseHomepageCurrency(html, doc = document) {
  const template = doc.createElement('template');
  template.innerHTML = html;
  return readHomepageCurrency(template.content);
}

/**
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(html: string) => CurrencyCode} [options.parse]
 * @param {() => string} [options.origin]
 * @param {() => number} [options.now]
 * @returns {() => Promise<ProductCurrencyConfiguration>}
 */
export default function createProductCurrencyLoader({
  fetchImpl = (input, init) => fetch(input, init),
  parse = parseHomepageCurrency,
  origin = () => window.location.origin,
  now = Date.now,
} = {}) {
  /** @type {Promise<ProductCurrencyConfiguration> | null} */
  let pending = null;
  return function loadCurrency() {
    if (pending) return pending;
    pending = Promise.resolve().then(async () => {
      const url = new URL(homepageCurrencyPath, origin());
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetchImpl(url.href, {
          cache: 'no-cache', signal: controller.signal, redirect: 'error',
        });
        if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
          throw new Error('Homepage currency is unavailable.');
        }
        const currency = parse(await response.text());
        if (!supportedCurrencies.some(({ code }) => code === currency)) {
          throw new Error('Homepage currency is unavailable.');
        }
        const receivedAt = now();
        const control = response.headers.get('cache-control') || '';
        const maximum = /(?:^|,)\s*max-age\s*=\s*"?(\d+)/i.exec(control);
        const lifetime = maximum ? Number(maximum[1]) * 1000 : 60000;
        const age = Number(response.headers.get('age') || 0) * 1000;
        const date = Date.parse(response.headers.get('date') || '');
        const elapsed = Number.isFinite(date) ? Math.max(0, receivedAt - date) : 0;
        const remaining = Math.min(lifetime - Math.max(age, elapsed), 86400000);
        if (!Number.isSafeInteger(receivedAt) || !Number.isFinite(remaining) || remaining <= 0) {
          throw new Error('Homepage currency configuration has expired.');
        }
        const restricted = /(?:^|,)\s*no-(?:cache|store)\s*(?:=|,|$)/i.test(control);
        return Object.freeze({
          currency, expiresAt: receivedAt + remaining, ...(restricted ? { reusable: false } : {}),
        });
      } finally {
        clearTimeout(timeout);
      }
    }).finally(() => { pending = null; });
    return pending;
  };
}
