import createLocalProductService from './local-product-adapter.js';
import createDummyJSONProductService from './dummyjson-product-service.js';
import { ProductServiceError } from './product-service.js';
import { defaultProductSource, isProductSource, productSources } from '../config/product-sources.js';

/** @satisfies {Readonly<Record<import('../models/product').ProductSource,
 * () => import('../models/services').NormalizedProductServiceContract>>} */
const adapters = Object.freeze({
  local: createLocalProductService,
  dummyjson: createDummyJSONProductService,
});

/**
 * @param {() => import('../config/product-source').ProductSourceMetadata} readSource
 * @returns {{ getService: () => import('../models/services').NormalizedProductServiceContract,
 * resolveSourceSelection:
 * () => import('../models/product-discovery').ProductSourceSelection,
 * getSourceSelection: () => import('../models/product-discovery').ProductSourceSelection | null }}
 */
export default function createProductServiceResolver(readSource) {
  let resolved = false;
  /** @type {import('../models/services').NormalizedProductServiceContract | null} */
  let service = null;
  /** @type {import('../models/product-discovery').ProductSourceSelection | null} */
  let selection = null;
  /** @type {unknown} */
  let resolutionError;

  function getService() {
    if (!resolved) {
      resolved = true;
      try {
        const { count, value } = readSource();
        const source = count === 0 ? defaultProductSource : value;
        if ((count !== 0 && count !== 1) || !isProductSource(source)) {
          throw new ProductServiceError(
            'INVALID_DATA',
            `Product source must be absent or a single exact ${Object.keys(productSources).join(' or ')} metadata value.`,
          );
        }
        service = adapters[source]();
        selection = Object.freeze({ source, explicit: count === 1 });
      } catch (error) {
        resolutionError = error;
      }
    }
    if (service) return service;
    throw resolutionError;
  }

  function resolveSourceSelection() {
    getService();
    // A successful source resolution assigns both the service and its validated selection.
    return /** @type {NonNullable<typeof selection>} */ (selection);
  }

  return { getService, resolveSourceSelection, getSourceSelection: () => selection };
}
