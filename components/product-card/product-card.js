import { buildProductUrl } from '../../scripts/utils/product-navigation.js';
import { PRODUCT_IMAGE_UNAVAILABLE_TEXT } from '../../scripts/constants/product-constants.js';

/** @typedef {import('../../scripts/models/product').Product} Product */
/** @typedef {import('./product-card.types').ProductCardOptions} Options */
/** @typedef {import('./product-card.types').ProductCardPresentation} Presentation */

const prefixes = Object.freeze({
  full: 'product-listing',
  summary: 'related-products',
  recommendation: 'ai-product-recommendation',
  wishlist: 'wishlist',
});

/** @template {keyof HTMLElementTagNameMap} Tag
 * @param {Document} doc @param {Tag} tag @param {string} [className] @param {string} [text] */
function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  node.className = className ?? '';
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {Presentation} presentation @param {string} part @param {string} [legacyPart] */
function classes(presentation, part, legacyPart = part) {
  return `product-card-view-${part}${legacyPart ? ` ${prefixes[presentation]}-${legacyPart}` : ''}`;
}

/** @param {Product} product @param {Options} options */
function createMedia(product, options) {
  const { document: doc, presentation } = options;
  const recommendation = presentation === 'recommendation';
  const media = recommendation ? null : element(doc, 'div', classes(presentation, 'media'));
  const fallback = recommendation ? null : element(doc, 'span', classes(presentation, 'image-fallback'), PRODUCT_IMAGE_UNAVAILABLE_TEXT);
  if (fallback) media?.append(fallback);
  const hasImage = recommendation ? Boolean(product.image) : Boolean(product.image?.trim());
  if (presentation === 'wishlist' && fallback) fallback.hidden = hasImage;
  const image = hasImage ? element(doc, 'img', classes(presentation, 'image', recommendation ? 'thumb' : '')) : null;
  if (image) {
    image.alt = product.name;
    image.loading = options.imageLoading ?? 'lazy';
    if (!recommendation) {
      image.width = 480;
      image.height = 360;
    }
    if (presentation === 'summary') image.decoding = 'async';
    media?.append(image);
  }
  let connected = false;
  let removed = false;
  function loaded() {
    if (fallback) fallback.hidden = true;
    if (image) image.hidden = false;
  }
  function failed() {
    if (fallback) fallback.hidden = false;
    if (presentation === 'full' || presentation === 'wishlist') {
      image?.remove();
      removed = true;
    } else if (image) image.hidden = true;
  }
  function reconcile() {
    if (!image?.complete || !image.getAttribute('src')) return;
    if (image.naturalWidth > 0) loaded();
    else failed();
  }
  function onLoad() {
    if (presentation === 'summary') reconcile();
    else loaded();
  }
  function onError() {
    if (presentation === 'summary') reconcile();
    else failed();
  }
  function connect() {
    if (connected || !image || recommendation || removed) return;
    connected = true;
    image.addEventListener('load', onLoad);
    image.addEventListener('error', onError);
    reconcile();
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    image?.removeEventListener('load', onLoad);
    image?.removeEventListener('error', onError);
  }
  connect();
  if (image) image.src = product.image || '';
  if (!recommendation) reconcile();
  return { element: media ?? image, connect, disconnect };
}

/** @param {Product} product @param {Options} options */
function createTitle(product, options) {
  const { document: doc, presentation } = options;
  const heading = element(doc, options.headingTag ?? 'h3', classes(presentation, 'title', presentation === 'recommendation' ? '' : 'name'));
  const link = presentation === 'recommendation' ? null
    : element(doc, 'a', classes(presentation, 'link'), product.name);
  if (link) {
    link.href = buildProductUrl(product.id, options.source);
    heading.append(link);
  } else heading.textContent = product.name;
  return { element: heading, link };
}

/** @param {Product} product */
function ratingText(product) {
  return Number.isFinite(product.rating) ? String(product.rating) : '';
}

/** @param {Product} product @param {Options} options */
function createRating(product, options) {
  const value = ratingText(product);
  if (!value) return null;
  const { document: doc, presentation } = options;
  const rating = element(doc, 'p', `${classes(presentation, 'rating')} ds-rating`);
  rating.setAttribute('role', 'img');
  rating.setAttribute('aria-label', `Rating: ${value} out of 5`);
  const star = element(doc, 'span', `${classes(presentation, 'star')} ds-rating-star`);
  star.setAttribute('aria-hidden', 'true');
  if (presentation === 'wishlist') {
    for (let index = 0; index < 5; index += 1) {
      const item = element(doc, 'span', `${classes(presentation, 'rating-star')} ds-rating-star`);
      item.setAttribute('aria-hidden', 'true');
      item.style.setProperty('--star-fill', `${Math.max(0, Math.min(1, Number(product.rating) - index)) * 100}%`);
      rating.append(item);
    }
    if (typeof product.reviewCount === 'number'
      && Number.isSafeInteger(product.reviewCount) && product.reviewCount >= 0) {
      rating.append(element(
        doc,
        'span',
        'product-card-view-review-count',
        `(${product.reviewCount.toLocaleString()})`,
      ));
      rating.setAttribute('aria-label', `Rating: ${value} out of 5, ${product.reviewCount} reviews`);
    }
    return rating;
  }
  rating.append(star, doc.createTextNode(value));
  return rating;
}

/** @param {Product} product @param {Options} options */
function createPrice(product, options) {
  const recommendation = options.presentation === 'recommendation';
  const node = element(options.document, 'p', classes(options.presentation, 'price', recommendation ? 'meta' : 'price'));
  /** @param {string} text */
  function update(text) {
    const value = ratingText(product);
    const content = recommendation
      ? [text, ...(value ? [`\u2605 ${value}`] : []), product.category].filter(Boolean).join(' \u2022 ')
      : text;
    if (node.textContent !== content) node.textContent = content;
  }
  update(options.priceText);
  return { element: node, update };
}

/** @param {Options} options @param {string} part @param {string | undefined} text
 * @param {string} [legacyPart] @param {boolean} [includeEmpty] */
function textField(options, part, text, legacyPart = part, includeEmpty = false) {
  if (!includeEmpty && !text?.trim()) return null;
  return element(options.document, 'p', classes(options.presentation, part, legacyPart), text ?? '');
}

/** @param {Product} product @param {Options} options @param {HTMLAnchorElement | null} link */
function createActions(product, options, link) {
  const { document: doc, presentation } = options;
  const comparison = options.onCompare ? element(doc, 'label', classes(presentation, 'compare')) : null;
  const checkbox = comparison ? element(doc, 'input', 'ds-checkbox') : null;
  if (checkbox) {
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', `Compare ${product.name}`);
    comparison?.append(checkbox, element(doc, 'span', '', 'Compare'));
  }
  const add = options.onAdd ? element(doc, 'button', `${classes(presentation, 'add')} ds-button ds-button-primary`) : null;
  const success = add ? element(doc, 'span', classes(presentation, 'add-success'), 'Added') : null;
  if (add && success) {
    add.type = 'button';
    add.setAttribute('aria-label', `Add ${product.name} to cart`);
    success.hidden = true;
    success.setAttribute('aria-hidden', 'true');
    add.append(element(doc, 'span', classes(presentation, 'add-label'), options.addLabel ?? 'Add to cart'), success);
  }
  const remove = options.onRemove
    ? element(
      doc,
      'button',
      'product-card-view-remove ds-button ds-button-outline',
      options.removeLabel ?? 'Remove',
    ) : null;
  const heart = options.onWishlist || options.onRemove
    ? element(doc, 'button', 'product-card-view-heart ds-button ds-button-quiet') : null;
  if (remove) {
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${product.name} from wishlist`);
  }
  if (heart) {
    heart.type = 'button';
    heart.setAttribute('aria-label', options.onWishlist
      ? `Add ${product.name} to wishlist` : `Remove ${product.name} from wishlist`);
    heart.setAttribute('aria-pressed', String(!options.onWishlist));
  }
  const removeItem = () => { if (remove) options.onRemove?.(product.id, remove); };
  const removeHeart = () => {
    if (heart) (options.onWishlist ?? options.onRemove)?.(product.id, heart);
  };
  const compare = () => { if (checkbox) options.onCompare?.(product.id, checkbox); };
  const activate = () => { if (add) options.onAdd?.(product.id, add, link); };
  return {
    comparison,
    checkbox,
    add,
    success,
    remove,
    heart,
    connect() {
      checkbox?.addEventListener('change', compare);
      add?.addEventListener('click', activate);
      remove?.addEventListener('click', removeItem);
      heart?.addEventListener('click', removeHeart);
    },
    disconnect() {
      checkbox?.removeEventListener('change', compare);
      add?.removeEventListener('click', activate);
      remove?.removeEventListener('click', removeItem);
      heart?.removeEventListener('click', removeHeart);
    },
  };
}

/** @param {Product} product @param {Options} options
 * @returns {import('./product-card.types').ProductCardView} */
export default function createProductCard(product, options) {
  const { document: doc, presentation } = options;
  const node = element(
    doc,
    options.rootTag ?? (presentation === 'recommendation' ? 'article' : 'li'),
    `product-card-view ${classes(presentation, 'root', presentation === 'full' ? 'item' : 'card')}`,
  );
  node.dataset.productId = product.id;
  node.dataset.presentation = presentation;
  node.dataset.layout = options.layout ?? 'grid';
  const media = createMedia(product, options);
  const title = createTitle(product, options);
  const price = createPrice(product, options);
  const actions = createActions(product, options, title.link);
  const body = element(doc, 'div', classes(
    presentation,
    'body',
    {
      full: 'content', summary: 'card-content', recommendation: 'info', wishlist: 'content',
    }[presentation],
  ));
  const rating = presentation === 'recommendation' ? null : createRating(product, options);
  const description = textField(
    options,
    'description',
    product.description,
    presentation === 'recommendation' ? 'desc' : 'description',
    presentation === 'recommendation',
  );
  /** @type {(HTMLElement | null)[]} */
  let fields;
  if (presentation === 'full') {
    const metadata = textField(
      options,
      'meta',
      [product.brand, product.category].filter((value) => value?.trim()).join(' / '),
    );
    const availability = typeof product.availability === 'boolean'
      ? textField(options, 'availability', product.availability ? 'In stock' : 'Out of stock') : null;
    if (availability) availability.dataset.available = String(product.availability);
    fields = [metadata, title.element, price.element, rating, description, availability];
  } else if (presentation === 'wishlist') {
    const availability = typeof product.availability === 'boolean'
      ? textField(options, 'availability', product.availability ? 'In stock' : 'Out of stock') : null;
    if (availability) availability.dataset.available = String(product.availability);
    fields = [title.element, rating, price.element, availability];
  } else if (presentation === 'summary') fields = [title.element, rating, price.element];
  else fields = [title.element, price.element, description];
  body.append(...fields.filter((field) => field !== null));
  if (actions.comparison) body.append(actions.comparison);
  if (presentation === 'wishlist') {
    const controls = element(doc, 'div', 'product-card-view-actions');
    if (actions.add) controls.append(actions.add);
    if (actions.remove) controls.append(actions.remove);
    body.append(controls);
  } else {
    if (actions.add) body.append(actions.add);
    if (actions.remove) body.append(actions.remove);
  }
  if (media.element) node.append(media.element);
  node.append(body);
  if (actions.heart) node.append(actions.heart);
  let connected = false;
  function connect() {
    if (connected) return;
    connected = true;
    media.connect();
    actions.connect();
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    media.disconnect();
    actions.disconnect();
  }
  connect();
  return {
    element: node,
    link: title.link,
    update(view) {
      if (view.priceText !== undefined) price.update(view.priceText);
      if (view.layout !== undefined) node.dataset.layout = view.layout;
      if (actions.add) {
        if (view.addBusy !== undefined) actions.add.setAttribute('aria-busy', String(view.addBusy));
        if (view.addDisabled !== undefined) actions.add.disabled = view.addDisabled;
        if (view.added !== undefined) {
          if (view.added) actions.add.dataset.added = 'true';
          else delete actions.add.dataset.added;
          if (actions.success) actions.success.hidden = !view.added;
        }
      }
      if (actions.checkbox) {
        if (view.comparisonChecked !== undefined) actions.checkbox.checked = view.comparisonChecked;
        if (view.comparisonDisabled !== undefined) {
          actions.checkbox.disabled = view.comparisonDisabled;
        }
      }
      [actions.remove, ...(options.onWishlist ? [] : [actions.heart])].forEach((button) => {
        if (!button) return;
        if (view.removeDisabled !== undefined) button.disabled = view.removeDisabled;
        if (view.removeBusy !== undefined) button.setAttribute('aria-busy', String(view.removeBusy));
      });
      if (actions.heart && options.onWishlist) {
        if (view.wishlistSelected !== undefined) {
          actions.heart.setAttribute('aria-pressed', String(view.wishlistSelected));
          actions.heart.setAttribute('aria-label', view.wishlistSelected
            ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`);
        }
        if (view.wishlistDisabled !== undefined) {
          actions.heart.disabled = view.wishlistDisabled;
        }
        if (view.wishlistBusy !== undefined) {
          actions.heart.setAttribute('aria-busy', String(view.wishlistBusy));
        }
      }
    },
    connect,
    disconnect,
  };
}
