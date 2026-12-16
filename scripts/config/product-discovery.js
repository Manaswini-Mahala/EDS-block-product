export const discoveryDesktopMedia = '(min-width: 1065px)';

/** @type {import('../models/product-discovery').ProductDiscoveryConfig} */
const productDiscoveryConfig = Object.freeze({
  productsEndpoint: 'https://dummyjson.com/products',
  sourceCurrency: 'USD',
  defaultListingPageSize: 3,
  searchDebounceMs: 300,
});

export default productDiscoveryConfig;
