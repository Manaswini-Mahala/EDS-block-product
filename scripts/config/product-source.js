import { readCustomMetadata } from '../utils/custom-metadata.js';

/**
 * @typedef {object} ProductSourceMetadata
 * @property {number} count Number of matching custom metadata keys.
 * @property {string} value Exact corresponding values, joined for duplicate keys.
 */

/**
 * @param {Document} [doc]
 * @returns {ProductSourceMetadata}
 */
export default function readProductSource(doc = document) {
  return readCustomMetadata('product-source', doc);
}
