/**
 * @typedef {object} CustomMetadata
 * @property {number} count Number of matching custom metadata keys.
 * @property {string} value Exact corresponding values, joined for duplicate keys.
 */

/**
 * @param {string} key
 * @param {Document} [doc]
 * @returns {CustomMetadata}
 */
export function readCustomMetadata(key, doc = document) {
  const keys = /** @type {NodeListOf<HTMLMetaElement>} */ (
    doc.head.querySelectorAll('meta[name="custom-meta-key"]')
  );
  const values = /** @type {NodeListOf<HTMLMetaElement>} */ (
    doc.head.querySelectorAll('meta[name="custom-meta-value"]')
  );
  const matches = Array.from(keys).flatMap((entry, index) => (
    entry.content === key ? [values[index]?.content ?? ''] : []
  ));
  return {
    count: matches.length,
    value: matches.join(', '),
  };
}

export default readCustomMetadata;
