import { productSources } from './product-sources.js';
import { commerceSteps, buildCommerceUrl, readCommerceRoute } from '../utils/product-navigation.js';
import { readReturnRoute, returnPaths } from './returns.js';
import { authRoutes } from './auth-forms.js';

/** @param {string} pathname */
export function isAuthenticationEntry(pathname) {
  return pathname === authRoutes.login || pathname === authRoutes.register;
}

export const accountNavigation = Object.freeze({
  signIn: 'Sign In',
  account: 'My Account',
  checking: 'Account',
  unavailable: 'Account unavailable',
  signOut: 'Sign Out',
  retry: 'Check session',
  destinations: Object.freeze([
    Object.freeze({
      id: 'profile', label: 'My Profile', path: '/account/profile', enabled: true,
    }),
    Object.freeze({
      id: 'orders', label: 'My Orders', path: '/account/orders', enabled: true,
    }),
    Object.freeze({
      id: 'addresses', label: 'Saved Addresses', path: '/account/addresses', enabled: true,
    }),
    Object.freeze({
      id: 'wishlist', label: 'Saved Items', path: '/account/wishlist', enabled: true,
    }),
    Object.freeze({
      id: 'returns', label: 'Returns & Refunds', path: '/account/returns', enabled: true,
    }),
  ]),
});

export const accessLabels = Object.freeze({
  checking: 'Checking your session...',
  unavailable: 'Your session could not be verified. Protected content remains unavailable.',
  privacy: 'Checkout details could not be safely cleared or restored. Retry before continuing.',
  invalid: 'This page requires matching, explicit catalogue source metadata.',
  signIn: 'Sign in to continue',
  retry: 'Retry verification',
  recovery: 'Sign in to check or submit a customer payment.',
  checkPayment: 'Check saved payment',
  noPayment: 'No unresolved reference was returned. Previous payment outcomes are not inferred.',
  recoveryFailed: 'The previous payment could not be verified. Its reference is retained; no payment was submitted.',
  processing: 'The previous demo payment is processing. Check again before making another payment.',
  unknown: 'The previous demo payment remains uncertain. No new payment was submitted.',
  failed: 'The previous demo payment failed or timed out. No new payment was submitted.',
  confirmed: 'The previous demo order is confirmed.',
  confirmation: 'View order confirmation',
});

/** @param {string} pathname */
export function isProtectedDestination(pathname) {
  return Object.keys(productSources).some((source) => (
    ['checkout', 'payment', 'order-confirmation'].some((step) => buildCommerceUrl(step, source) === pathname)
  )) || accountNavigation.destinations.some((item) => item.enabled && item.path === pathname)
    || pathname === returnPaths.request;
}

/** @param {string} input @param {{count: number, value: string}} metadata
 * @returns {import('../models/navigation').PageAccessPolicy} */
export function resolveAccessPolicy(input, metadata) {
  const url = new URL(input);
  const commerce = Object.keys(productSources).some((source) => (
    commerceSteps.some((step) => buildCommerceUrl(step.id, source) === url.pathname)
  ));
  if (commerce) {
    const route = readCommerceRoute(url, metadata);
    if (route.status !== 'selected') return { kind: 'invalid', source: null, step: null };
    return {
      kind: ['checkout', 'payment', 'order-confirmation'].includes(route.step) ? 'protected' : 'public',
      source: route.source,
      step: route.step,
    };
  }
  if (url.pathname.startsWith('/account/')) {
    if (url.pathname === returnPaths.history || url.pathname === returnPaths.request) {
      return { kind: readReturnRoute(input) ? 'protected' : 'invalid', source: null, step: null };
    }
    return {
      kind: accountNavigation.destinations.some((item) => (
        item.enabled && item.path === url.pathname && !url.search && !url.hash
      )) ? 'protected' : 'invalid',
      source: null,
      step: null,
    };
  }
  return { kind: 'public', source: null, step: null };
}
