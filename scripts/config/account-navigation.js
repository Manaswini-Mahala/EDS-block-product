import { accountNavigation } from './access-policy.js';
import { createConfigurationReader, sheetRows } from '../utils/configuration-loader.js';
import { isRecord } from '../forms/validation.js';

export const accountNavigationLabels = Object.freeze({
  heading: 'My Account',
  greeting: 'Hi, {name}',
  logout: 'Log out',
  retry: 'Retry navigation',
  retrySession: 'Check session',
  loading: 'Loading account navigation...',
  checking: 'Checking your account...',
  unavailable: 'Your account could not be verified.',
  signin: 'Sign in',
  configuration: 'Account navigation is unavailable.',
  empty: 'No account links are enabled.',
  logoutPending: 'Signing out...',
  logoutFailed: 'Sign out could not be confirmed. Check your session.',
});
export const accountLayoutDesktopMedia = '(min-width: 900px)';
/** @type {Readonly<Record<string, string>>} */
export const accountNavigationIcons = Object.freeze({
  profile: 'user',
  addresses: 'location',
  orders: 'package',
  returns: 'arrow-right',
  wishlist: 'heart',
});
const columns = ['label', 'routeId', 'enabled'];
/** @param {string} key */
function column(key) {
  const normalized = key.trim().toLowerCase().replace(/[\s-]/g, '');
  if (normalized === 'routeid') return 'routeId';
  if (normalized === 'label' || normalized === 'enabled') return normalized;
  throw new TypeError('Unknown account navigation column.');
}
/** @param {unknown} input */
export function validateAccountNavigation(input) {
  if (!isRecord(input) || !Array.isArray(input.data)) throw new TypeError('Invalid navigation sheet.');
  const mapped = input.data.map((row) => {
    if (!isRecord(row)) throw new TypeError('Invalid navigation row.');
    const entries = Object.entries(row).map(([key, value]) => [column(key), value]);
    if (new Set(entries.map(([key]) => key)).size !== entries.length) {
      throw new TypeError('Duplicate navigation columns.');
    }
    return Object.fromEntries(entries);
  });
  let declared;
  if (Object.hasOwn(input, 'columns')) {
    if (!Array.isArray(input.columns) || !input.columns.every((key) => typeof key === 'string')) {
      throw new TypeError('Invalid navigation columns.');
    }
    declared = input.columns.map(column);
  }
  const rows = sheetRows(
    {
      ...input,
      data: mapped,
      ...(declared ? { columns: declared } : {}),
    },
    columns,
    columns,
    accountNavigation.destinations.length,
  );
  const seen = new Set();
  return Object.freeze(rows.flatMap((row) => {
    const destination = accountNavigation.destinations.find((item) => item.id === row.routeId);
    if (!destination || seen.has(row.routeId) || typeof row.label !== 'string'
      || !row.label.trim() || row.label.trim().length > 200 || /\p{Cc}/u.test(row.label)
      || ![true, false, 'true', 'false'].some((value) => value === row.enabled)) {
      throw new TypeError('Invalid account navigation entry.');
    }
    seen.add(row.routeId);
    return destination.enabled && (row.enabled === true || row.enabled === 'true')
      ? [Object.freeze({
        id: destination.id,
        path: destination.path,
        label: row.label.trim(),
        icon: accountNavigationIcons[destination.id] ?? 'user',
      })] : [];
  }));
}
/** @param {{fetchImpl?: typeof fetch, timeoutMs?: number}} [options] */
export function createAccountNavigationLoader(options = {}) {
  const read = createConfigurationReader(options);
  /** @param {string} base */
  return (base) => read('/data/account-navigation.json', base).then(validateAccountNavigation);
}
export default createAccountNavigationLoader();
