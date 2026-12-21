/**
 * @param {import('./result-count.types').ResultCountOptions} options
 */
export default function createResultCount({
  document: doc, loadingText = 'Loading products...', errorText = 'Products unavailable.',
}) {
  const element = doc.createElement('p');
  element.className = 'result-count';
  /** @param {import('./result-count.types').ResultCountPresentation} value */
  function update({ status, total, range }) {
    const label = `${total} ${total === 1 ? 'product' : 'products'}`;
    const ready = range
      ? `${total ? `${range.start}-${range.end}` : '0'} of ${label}` : label;
    let text = loadingText;
    if (status === 'ready') text = ready;
    else if (status === 'error') text = errorText;
    if (element.textContent !== text) element.textContent = text;
  }
  return { element, update };
}
