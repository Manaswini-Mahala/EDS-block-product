export const productSources = Object.freeze({
  local: Object.freeze({ homepagePath: '/local/', commercePrefix: '/local' }),
  dummyjson: Object.freeze({ homepagePath: '/', commercePrefix: '' }),
});

/** @satisfies {keyof typeof productSources} */
export const defaultProductSource = 'local';

/** @param {unknown} value @returns {value is keyof typeof productSources} */
export function isProductSource(value) {
  return typeof value === 'string' && Object.hasOwn(productSources, value);
}
