import productDiscoveryConfig from '../config/product-discovery.js';
import loadProductEnrichment, {
  enrichmentBaseUrl, invalidateProductEnrichment,
} from '../config/product-enrichment.js';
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
  /** @type {Promise<readonly import('../models/product').Product[]> | null} */
  let refreshRequest = null;

  async function fetchProviderPayload() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      let response;
      try {
        response = await fetch(productsUrl, { signal: controller.signal, cache: 'no-cache' });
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
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function fetchCatalogue() {
    const providerRequest = fetchProviderPayload();
    const enrichmentRequest = loadProductEnrichment().then(
      (configuration) => ({ configuration }),
      (error) => ({ error }),
    );
    const payload = await providerRequest;
    const result = await enrichmentRequest;
    if ('error' in result) throw result.error;
    const { dummyjson } = result.configuration;
    try {
      return normalizeDummyJSONCatalogue(payload, productsUrl, dummyjson, enrichmentBaseUrl);
    } catch (error) {
      if (error instanceof ProductServiceError && error.code === 'INVALID_DATA'
        && error.message.includes('enrichment')) invalidateProductEnrichment(result.configuration);
      throw error;
    }
  }

  function refreshProducts() {
    if (!refreshRequest) {
      refreshRequest = fetchCatalogue().then((products) => {
        catalogueRequest = Promise.resolve(products);
        return products;
      }).finally(() => { refreshRequest = null; });
    }
    return refreshRequest;
  }

  function loadProducts() {
    if (refreshRequest) return refreshRequest;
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

  return { loadProducts, getProductById, refreshProducts };
}
