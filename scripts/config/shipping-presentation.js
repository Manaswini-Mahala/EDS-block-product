import { shippingMethods } from './checkout.js';
import { createConfigurationReader, resolveConfigurationUrl, sheetRows } from '../utils/configuration-loader.js';

/** @typedef {import('../models/checkout').ShippingPresentation} ShippingPresentation */
const columns = ['id', 'label', 'description', 'icon'];
const icons = ['truck', 'zap', 'clock'];

/** @param {unknown} input @returns {readonly ShippingPresentation[]} */
export function validateShippingPresentation(input) {
  const rows = sheetRows(input, columns, columns, shippingMethods.length);
  if (rows.length !== shippingMethods.length) throw new TypeError('Missing shipping methods.');
  const seen = new Set();
  rows.forEach((row) => {
    if (!shippingMethods.some((method) => method.id === row.id) || seen.has(row.id)
      || typeof row.icon !== 'string' || !icons.includes(row.icon)
      || typeof row.label !== 'string' || !row.label.trim() || row.label.length > 200
      || typeof row.description !== 'string' || !row.description.trim()
      || row.description.length > 1000) throw new TypeError('Invalid shipping presentation.');
    seen.add(row.id);
  });
  return Object.freeze(shippingMethods.map((method) => {
    const row = rows.find((entry) => entry.id === method.id);
    if (!row) throw new TypeError('Missing shipping presentation.');
    return Object.freeze({
      id: method.id,
      label: /** @type {string} */ (row.label),
      description: /** @type {string} */ (row.description),
      icon: /** @type {ShippingPresentation['icon']} */ (row.icon),
    });
  }));
}

/** @param {{fetchImpl?: typeof fetch, baseUrl?: string | URL, timeoutMs?: number}} [settings] */
export function createShippingPresentationLoader({ fetchImpl, baseUrl, timeoutMs } = {}) {
  const read = createConfigurationReader({
    ...(fetchImpl ? { fetchImpl } : {}), ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  /** @type {Map<string, Promise<readonly ShippingPresentation[]>>} */
  const configurations = new Map();
  /** @param {string} reference */
  return function loadShippingPresentation(reference) {
    const url = resolveConfigurationUrl(reference, baseUrl ?? document.location.href);
    let request = configurations.get(url);
    if (!request) {
      request = read(url, url).then(validateShippingPresentation).catch((error) => {
        configurations.delete(url);
        throw error;
      });
      configurations.set(url, request);
    }
    return request;
  };
}

export default createShippingPresentationLoader();
