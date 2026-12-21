import {
  getDiscoveryPricing, getProductDetailContext,
} from '../../scripts/controllers/product-discovery-context.js';
import createSwatchGroup from '../../components/swatch/swatch.js';
import {
  hasProductDemonstration, productDemonstrationDisclosure, productDetailMessage,
  productSpecificationLabel, watchProductDetail,
} from '../../scripts/utils/product-detail-block.js';
import { openProductReview } from '../../scripts/utils/product-review-navigation.js';
import {
  PRODUCT_PRICE_LOADING_TEXT, PRODUCT_PRICE_UNAVAILABLE_TEXT,
} from '../../scripts/constants/product-constants.js';

const instances = new WeakMap();
let sequence = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function highlightIcon(doc, kind, className) {
  const drawings = {
    processor: [
      'M6 6h12v12H6z M9 9h6v6H9z M8 2v4 M12 2v4 M16 2v4 M8 18v4 M12 18v4 M16 18v4',
      'M2 8h4 M2 12h4 M2 16h4 M18 8h4 M18 12h4 M18 16h4',
    ].join(' '),
    memory: [
      'M3 6h18v11H3z M6 9h3v5H6z M11 9h3v5h-3z M16 9h2v5h-2z',
      'M6 17v3 M10 17v3 M14 17v3 M18 17v3',
    ].join(' '),
    storage: 'M4 4h16v16H4z M4 15h16 M7 18h1 M11 18h1',
    display: 'M3 3h18v14H3z M12 17v4 M8 21h8',
    convertible: 'M4 3h16v13H4z M4 16l-2 5h20l-2-5 M9 19h6',
    hinge: 'M6 3h4v18H6z M14 3h4v18h-4z M10 7h4 M10 12h4 M10 17h4',
    information: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M12 11v6 M12 7h.01',
    check: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M7 12l3 3 7-7',
    battery: 'M2 6h18v12H2z M20 10h2v4h-2 M6 10h3 M7.5 8.5v3 M13 10h3',
    'shield-check': 'M12 2l9 4v6c0 5-5 8-9 10-4-2-9-5-9-10V6z M7 12l3 3 7-7',
  };
  const aliases = {
    cpu: 'processor', 'hard-drive': 'storage', monitor: 'display', laptop: 'convertible',
  };
  const drawingKind = Object.prototype.hasOwnProperty.call(aliases, kind) ? aliases[kind] : kind;
  const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  Object.entries({
    viewBox: '0 0 24 24',
    width: '24',
    height: '24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    class: className,
    'data-icon': kind,
  }).forEach(([name, value]) => icon.setAttribute(name, value));
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', Object.prototype.hasOwnProperty.call(drawings, drawingKind)
    ? drawings[drawingKind] : drawings.information);
  icon.append(path);
  return icon;
}

function specificationPresentation(key) {
  const presentations = {
    processor: 'processor',
    cpu: 'processor',
    ram: 'memory',
    memory: 'memory',
    storage: 'storage',
    ssd: 'storage',
    display: 'display',
    screen: 'display',
    'form factor': 'convertible',
    hinge: 'hinge',
  };
  const normalized = key.trim().toLowerCase();
  return [Object.prototype.hasOwnProperty.call(presentations, normalized)
    ? presentations[normalized] : 'information', productSpecificationLabel(key)];
}

export default function decorate(block) {
  const existing = instances.get(block);
  if (existing && block.contains(existing.content)) {
    existing.bindEvents();
    existing.lifecycle.connect();
    return;
  }
  existing?.lifecycle.disconnect();
  const doc = block.ownerDocument;
  const pricing = getDiscoveryPricing(doc);
  const detailContext = getProductDetailContext(doc);
  const locale = doc.documentElement.lang || undefined;
  const authored = element('div', 'product-information-authored');
  authored.append(...block.childNodes);
  const heading = authored.querySelector('h1, h2, h3, h4, h5, h6');
  const headingTag = heading ? `h${Math.min(Number(heading.tagName.substring(1)) + 1, 6)}` : 'h1';
  const status = element('p', 'product-information-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const retry = element('button', 'product-information-retry', 'Try again');
  retry.type = 'button';
  const content = element('article', 'product-information-content');
  sequence += 1;
  const badge = element('p', 'product-information-badge');
  const subtitle = element('p', 'product-information-subtitle');
  const demonstration = element(
    'p',
    'product-information-demonstration',
    productDemonstrationDisclosure,
  );
  demonstration.id = `product-information-demo-${sequence}`;
  const title = element(headingTag, 'product-information-name');
  const ratingRow = element('div', 'product-information-rating-row');
  const rating = element('p', 'product-information-rating ds-rating');
  rating.setAttribute('role', 'img');
  const ratingStar = element('span', 'ds-rating-star');
  ratingStar.setAttribute('aria-hidden', 'true');
  const ratingValue = doc.createTextNode('');
  rating.append(ratingStar, ratingValue);
  const ratingSeparator = element('span', 'product-information-rating-separator');
  ratingSeparator.setAttribute('aria-hidden', 'true');
  const reviewCount = element('p', 'product-information-review-count');
  const reviewAction = element('span', 'product-information-review-action');
  const writeReview = element('button', 'product-information-write-review', 'Write a Review');
  writeReview.type = 'button';
  const comingLater = element('span', 'product-information-review-later');
  comingLater.setAttribute('role', 'status');
  comingLater.id = `product-information-review-later-${sequence}`;
  writeReview.setAttribute('aria-describedby', comingLater.id);
  reviewAction.append(writeReview, comingLater);
  ratingRow.append(rating, ratingSeparator, reviewAction, reviewCount);
  const metadata = element('dl', 'product-information-metadata');
  const price = element('p', 'product-information-price');
  price.setAttribute('role', 'status');
  price.setAttribute('aria-atomic', 'true');
  const priceRow = element('div', 'product-information-price-row');
  const discount = element('p', 'product-information-discount');
  discount.hidden = true;
  priceRow.append(price, discount);
  const priceNotice = element('p', 'product-information-price-notice');
  const comparison = element('div', 'product-information-comparison');
  const originalLabel = element('span', '', 'Original price: ');
  const originalPrice = element('del', 'product-information-original-price');
  const savings = element('p', 'product-information-savings');
  const original = element('p');
  original.append(originalLabel, originalPrice);
  comparison.append(original, savings);
  const variantSelector = element('div', 'product-information-variants');
  const variantHelp = element('p', 'product-information-variant-help');
  variantHelp.id = `product-information-variant-help-${sequence}`;
  variantHelp.hidden = true;
  const description = element('p', 'product-information-description');
  const summaries = element('dl', 'product-information-summaries');
  summaries.setAttribute('aria-label', 'Product specification highlights');
  const features = element('ul', 'product-information-features');
  features.setAttribute('aria-label', 'Product highlights');
  content.append(
    badge,
    title,
    subtitle,
    ratingRow,
    priceRow,
    comparison,
    priceNotice,
    variantHelp,
    variantSelector,
    summaries,
    features,
    metadata,
    description,
    demonstration,
  );
  block.replaceChildren(authored, status, retry, content);
  let currentProduct;
  let currentSource;
  const variantViews = new Map();

  function clearVariantViews() {
    variantViews.forEach(({ view }) => view.disconnect());
    variantViews.clear();
    variantSelector.replaceChildren();
  }

  function renderVariantOptions(snapshot) {
    const groups = snapshot.variantGroups;
    const modern = snapshot.catalogueProduct.variants?.legacy === false;
    if (variantSelector.hidden !== !groups.length) variantSelector.hidden = !groups.length;
    if (variantHelp.hidden !== !modern) variantHelp.hidden = !modern;
    const helpText = modern
      ? 'Choose any option to change configuration. Conflicting choices are cleared; unavailable options remain selectable.'
      : '';
    if (variantHelp.textContent !== helpText) variantHelp.textContent = helpText;
    variantViews.forEach(({ view }, id) => {
      if (!groups.some((group) => group.id === id)) {
        view.disconnect();
        view.element.remove();
        variantViews.delete(id);
      }
    });
    groups.forEach((group, index) => {
      let entry = variantViews.get(group.id);
      if (entry?.group !== group) {
        const signature = JSON.stringify({
          id: group.id,
          label: group.label,
          options: group.options.map(({ id, label, presentation }) => (
            { id, label, presentation }
          )),
        });
        if (entry?.signature !== signature) {
          entry?.view.disconnect();
          entry?.view.element.remove();
          entry = {
            signature,
            view: createSwatchGroup(group, {
              document: doc,
              describedBy: `${demonstration.id} ${variantHelp.id}`,
              onSelect: (groupId, optionId) => detailContext.selectVariant(groupId, optionId),
            }),
          };
          variantViews.set(group.id, entry);
        }
        entry.group = group;
      }
      if (variantSelector.children[index] !== entry.view.element) {
        variantSelector.insertBefore(entry.view.element, variantSelector.children[index] ?? null);
      }
      entry.view.update({
        selectedOptionId: snapshot.variantSelections[group.id] ?? null,
        optionStates: modern ? Object.fromEntries((snapshot.variantOptions[group.id] ?? [])
          .map((option) => [
            option.id, { unavailable: !option.compatible || !option.available },
          ])) : {},
      });
    });
  }

  function render(snapshot) {
    block.dataset.productStatus = snapshot.status;
    block.setAttribute('aria-busy', String(snapshot.status === 'loading'));
    status.textContent = productDetailMessage(snapshot);
    retry.hidden = snapshot.status !== 'loading-error';
    const contentHidden = snapshot.status !== 'ready' && snapshot.status !== 'configuration-required';
    if (content.hidden !== contentHidden) content.hidden = contentHidden;
    if (contentHidden) {
      currentProduct = null;
      clearVariantViews();
      return;
    }
    currentSource = snapshot.route.source;
    renderVariantOptions(snapshot);
    if (snapshot.status === 'configuration-required') {
      currentProduct = null;
      title.textContent = snapshot.catalogueProduct.name;
      [badge, subtitle, ratingRow, comparison, priceNotice, summaries, features, metadata,
        description, demonstration, discount].forEach((node) => { node.hidden = true; });
      price.textContent = PRODUCT_PRICE_UNAVAILABLE_TEXT;
      return;
    }
    if (ratingRow.hidden) ratingRow.hidden = false;
    const { product } = snapshot;
    if (product !== currentProduct) {
      currentProduct = product;
      const isDemonstration = hasProductDemonstration(product);
      badge.textContent = product.badge || '';
      badge.hidden = !product.badge?.trim();
      subtitle.textContent = product.subtitle || '';
      subtitle.hidden = !product.subtitle?.trim();
      title.textContent = product.name;
      ratingValue.textContent = product.rating !== undefined
        ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(product.rating)
        : '';
      rating.hidden = product.rating === undefined;
      ratingSeparator.hidden = rating.hidden;
      if (rating.hidden) rating.removeAttribute('aria-label');
      else rating.setAttribute('aria-label', `Rating ${rating.textContent} out of 5`);
      reviewCount.textContent = product.reviewCount !== undefined
        ? `Review count: ${product.reviewCount}`
        : '';
      reviewCount.hidden = product.reviewCount === undefined;
      summaries.replaceChildren();
      const entries = product.specificationHighlights
        ?? (product.specificationHighlightKeys || []).filter(
          (key) => product.specifications?.[key]?.trim(),
        ).map((key) => {
          const [icon, label] = specificationPresentation(key);
          return {
            key, icon, label, value: product.specifications[key],
          };
        });
      entries.filter((entry) => entry.value?.trim() && entry.label?.trim()).slice(0, 4)
        .forEach((entry) => {
          const pair = element('div', 'product-information-summary');
          pair.dataset.specificationKey = entry.key;
          const value = element('dd');
          value.append(
            highlightIcon(doc, entry.icon, 'product-information-summary-icon'),
            element('span', '', entry.value),
          );
          pair.append(element('dt', '', productSpecificationLabel(entry.label)), value);
          summaries.append(pair);
        });
      summaries.hidden = !summaries.children.length;
      features.replaceChildren(...(product.highlights || []).filter((text) => text.trim())
        .slice(0, 3).map((text) => {
          const item = element('li');
          item.append(
            highlightIcon(doc, 'check', 'product-information-feature-icon'),
            doc.createTextNode(text),
          );
          return item;
        }));
      features.hidden = !features.children.length;
      demonstration.hidden = !isDemonstration;
      if (isDemonstration) demonstration.dataset.productDisclosure = 'demonstration';
      else delete demonstration.dataset.productDisclosure;
      [badge, subtitle, summaries, features, reviewCount].forEach((node) => {
        if (isDemonstration) node.setAttribute('aria-describedby', demonstration.id);
        else node.removeAttribute('aria-describedby');
      });
      metadata.replaceChildren();
      [['Brand', product.brand], ['Category', product.category], ['SKU', product.sku]]
        .forEach(([label, value]) => {
          if (!value?.trim()) return;
          const pair = element('div');
          pair.append(element('dt', '', label), element('dd', '', value));
          metadata.append(pair);
        });
      metadata.hidden = !metadata.children.length;
      description.textContent = product.description || '';
      description.hidden = !product.description?.trim();
    }
    const formatted = pricing.formatAmount(product.price, locale);
    const priceText = formatted ?? (!Number.isFinite(product.price)
      || snapshot.pricing.status === 'error' || snapshot.pricing.status === 'ready'
      ? PRODUCT_PRICE_UNAVAILABLE_TEXT : PRODUCT_PRICE_LOADING_TEXT);
    if (price.textContent !== priceText) price.textContent = priceText;
    const { quote } = snapshot.pricing;
    const priceComparison = !hasProductDemonstration(product) && typeof product.originalPrice === 'number'
      ? pricing.formatComparisonAmounts(product.price, product.originalPrice, locale) : null;
    const originalText = priceComparison?.original || '';
    const comparisonHidden = priceComparison === null;
    if (comparison.hidden !== comparisonHidden) comparison.hidden = comparisonHidden;
    if (originalPrice.textContent !== originalText) originalPrice.textContent = originalText;
    const savingsLabel = priceComparison ? `You save ${priceComparison.savings}` : '';
    if (savings.textContent !== savingsLabel) savings.textContent = savingsLabel;
    const percentage = product.discountPercentage;
    const discountHidden = typeof percentage !== 'number' || !Number.isFinite(percentage)
      || percentage <= 0 || percentage >= 100;
    if (discount.hidden !== discountHidden) discount.hidden = discountHidden;
    const discountText = discountHidden ? '' : `${percentage}% OFF`;
    if (discount.textContent !== discountText) discount.textContent = discountText;
    const noticeHidden = snapshot.pricing.status !== 'ready'
      || quote?.target === snapshot.pricing.targetCurrency;
    if (priceNotice.hidden !== noticeHidden) priceNotice.hidden = noticeHidden;
    const noticeText = priceNotice.hidden ? ''
      : `Prices shown in ${quote.target} instead of ${snapshot.pricing.targetCurrency}.`;
    if (priceNotice.textContent !== noticeText) priceNotice.textContent = noticeText;
  }

  let events = null;
  const lifecycle = watchProductDetail(block, render, () => {
    variantViews.forEach(({ view }) => view.disconnect());
    events?.abort();
    events = null;
  }, { title, disclosure: demonstration });
  function bindEvents() {
    if (events || !block.isConnected) return;
    variantViews.forEach(({ view }) => view.connect());
    events = new AbortController();
    retry.addEventListener('click', () => { lifecycle.retry(); }, { signal: events.signal });
    writeReview.addEventListener('click', () => {
      comingLater.textContent = openProductReview(block, currentSource, currentProduct?.id)
        ? '' : 'Review form is not available on this page.';
    }, { signal: events.signal });
  }
  instances.set(block, { content, lifecycle, bindEvents });
  bindEvents();
  lifecycle.connect();
}
