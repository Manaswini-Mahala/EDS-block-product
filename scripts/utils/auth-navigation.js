import { authRoutes, defaultAuthDestination } from '../config/auth-forms.js';
import { readProductRoute, readCommerceRoute } from './product-navigation.js';
import { isProtectedDestination } from '../config/access-policy.js';
import { readReturnRoute, returnPaths } from '../config/returns.js';

/** @param {string} value */
const unsafeCharacters = (value) => Array.from(value).some(
  (character) => character === '\\' || character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
);

/** @param {unknown} value @param {string} base @returns {string|null} */
export function validateAuthDestination(value, base) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')
    || value.length > 2048 || unsafeCharacters(value)) return null;
  let url;
  try {
    if (unsafeCharacters(decodeURIComponent(value))) return null;
    url = new URL(value, base);
  } catch { return null; }
  if (url.origin !== new URL(base).origin || url.username || url.password || url.hash) return null;
  if (url.pathname === returnPaths.history || url.pathname === returnPaths.request) {
    return readReturnRoute(url.href) ? `${url.pathname}${url.search}` : null;
  }
  if (url.pathname === '/product') {
    return readProductRoute(url).status === 'selected' ? `${url.pathname}${url.search}` : null;
  }
  if (['/order-confirmation', '/local/order-confirmation'].includes(url.pathname)) {
    const route = readCommerceRoute(url, {
      count: 1, value: url.pathname.startsWith('/local/') ? 'local' : 'dummyjson',
    });
    return route.status === 'selected' && route.step === 'order-confirmation'
      ? `${url.pathname}${url.search}` : null;
  }
  return (['/', '/local/', '/cart', '/local/cart'].includes(url.pathname)
    || isProtectedDestination(url.pathname)) && !url.search
    ? url.pathname : null;
}

/** @param {string} input @param {string} [authored] */
export function readAuthDestination(input, authored = defaultAuthDestination) {
  const url = new URL(input);
  const values = url.searchParams.getAll('returnTo');
  return (values.length === 1 ? validateAuthDestination(values[0], input) : null)
    ?? validateAuthDestination(authored, input) ?? defaultAuthDestination;
}

/** @param {keyof typeof authRoutes} mode @param {string} destination @param {string} base */
export function buildAuthModeUrl(mode, destination, base) {
  const url = new URL(authRoutes[mode], base);
  const safe = validateAuthDestination(destination, base);
  if (safe && safe !== defaultAuthDestination) url.searchParams.set('returnTo', safe);
  return `${url.pathname}${url.search}`;
}
