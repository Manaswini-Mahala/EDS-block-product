const instances = new WeakMap();

export default function decorate(block) {
  if (instances.get(block)?.parentElement === block) return;
  const content = document.createElement('div');
  content.className = 'hero-banner-content';
  const firstRow = block.firstElementChild;
  const image = firstRow?.matches('img') ? firstRow : firstRow?.querySelector('img');
  let media;
  if (image) {
    media = document.createElement('div');
    media.className = 'hero-banner-media';
    media.setAttribute('aria-hidden', 'true');
    image.alt = '';
    media.append(image.closest('picture') || image);
    image.addEventListener('error', () => { media.hidden = true; }, { once: true });
    if (image.complete && !image.naturalWidth) media.hidden = true;
    if (firstRow.parentElement === block && !firstRow.textContent.trim()
      && [...firstRow.querySelectorAll('*')].every(
        (node) => ['DIV', 'P', 'SPAN', 'BR'].includes(node.tagName),
      )) firstRow.remove();
  }
  content.append(...block.childNodes);
  block.replaceChildren(content);
  if (media) block.prepend(media);
  instances.set(block, content);
}
