import {
  loadProducts as loadLocalCatalogue, refreshProducts as refreshLocalCatalogue,
} from './product-service.js';
import { normalizeLocalCatalogue } from './product-normalizer.js';

/** @returns {import('../models/services').NormalizedProductServiceContract} */
export default function createLocalProductService() {
  /** @type {Promise<readonly import('../models/product').Product[]> | null} */
  let catalogueRequest = null;
  /** @type {Promise<readonly import('../models/product').Product[]> | null} */
  let refreshRequest = null;

  function refreshProducts() {
    if (!refreshRequest) {
      refreshRequest = refreshLocalCatalogue().then((records) => {
        const products = normalizeLocalCatalogue(records);
        catalogueRequest = Promise.resolve(products);
        return products;
      }).finally(() => { refreshRequest = null; });
    }
    return refreshRequest;
  }

  function loadProducts() {
    if (refreshRequest) return refreshRequest;
    if (!catalogueRequest) {
      catalogueRequest = loadLocalCatalogue().then((records) => normalizeLocalCatalogue(records))
        .catch((error) => {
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
