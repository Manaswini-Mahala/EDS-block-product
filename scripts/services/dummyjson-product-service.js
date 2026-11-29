import productDiscoveryConfig from '../config/product-discovery.js';
import { ProductServiceError } from './product-service.js';
import { normalizeDummyJSONCatalogue } from './product-normalizer.js';

const requestTimeoutMs = 10000;

/** @returns {import('../models/services').NormalizedProductServiceContract} */
export default function createDummyJSONProductService() {
  const productsUrl = new URL(productDiscoveryConfig.productsEndpoint);
  productsUrl.searchParams.set('limit', '0');
  productsUrl.searchParams.set('skip', '0');
  /** @type {Promise<readonly import('../models/product').Product[]> | null} */
  let catalogueRequest = null;

  async function fetchCatalogue() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      let response;
      try {
        response = await fetch(productsUrl, { signal: controller.signal });
      } catch {
        throw new ProductServiceError('NETWORK_ERROR', controller.signal.aborted
          ? 'DummyJSON product request timed out after 10 seconds.'
          : 'Unable to load the DummyJSON product catalogue.');
      }
      if (!response.ok) {
        throw new ProductServiceError(
          'HTTP_ERROR',
          'Unable to load the DummyJSON product catalogue.',
          response.status,
        );
      }
      /** @type {unknown} */
      let payload;
      try {
        payload = await response.json();
      } catch {
        if (controller.signal.aborted) {
          throw new ProductServiceError(
            'NETWORK_ERROR',
            'DummyJSON product request timed out after 10 seconds.',
          );
        }
        throw new ProductServiceError(
          'INVALID_JSON',
          'The DummyJSON product catalogue is not valid JSON.',
        );
      }
      return normalizeDummyJSONCatalogue(payload, productsUrl);
    } finally {
      clearTimeout(timeout);
    }
  }

  function loadProducts() {
    if (!catalogueRequest) {
      catalogueRequest = fetchCatalogue().catch((error) => {
        catalogueRequest = null;
        throw error;
      });
    }
    return catalogueRequest;
  }

  /** @param {string} id */
  async function getProductById(id) {
    if (typeof id !== 'string' || !id.trim() || id !== id.trim()) {
      throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
    }
    const products = await loadProducts();
    return products.find((product) => product.id === id) ?? null;
  }

  return { loadProducts, getProductById };
}
