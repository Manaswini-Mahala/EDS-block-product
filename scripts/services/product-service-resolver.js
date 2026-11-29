import createLocalProductService from './local-product-adapter.js';
import createDummyJSONProductService from './dummyjson-product-service.js';
import { ProductServiceError } from './product-service.js';

/**
 * @param {() => import('../config/product-source').ProductSourceMetadata} readSource
 * @returns {{ getService: () => import('../models/services').NormalizedProductServiceContract }}
 */
export default function createProductServiceResolver(readSource) {
  let resolved = false;
  /** @type {import('../models/services').NormalizedProductServiceContract | null} */
  let service = null;
  /** @type {unknown} */
  let resolutionError;

  function getService() {
    if (!resolved) {
      resolved = true;
      try {
        const { count, value } = readSource();
        if (count === 0 || (count === 1 && value === 'local')) {
          service = createLocalProductService();
        } else if (count === 1 && value === 'dummyjson') {
          service = createDummyJSONProductService();
        } else {
          throw new ProductServiceError(
            'INVALID_DATA',
            'Product source must be absent or a single exact local or dummyjson metadata value.',
          );
        }
      } catch (error) {
        resolutionError = error;
      }
    }
    if (service) return service;
    throw resolutionError;
  }

  return { getService };
}
