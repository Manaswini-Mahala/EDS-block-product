import {
  hasProductDemonstration, productDemonstrationDisclosure, productDetailMessage,
  productSpecificationLabel, watchProductDetail,
} from '../../scripts/utils/product-detail-block.js';
import createReviewStorage from '../../scripts/services/product-review-storage.js';
import { registerReviewTarget, refreshProductReviews } from '../../scripts/utils/product-review-navigation.js';
import {
  REVIEW_NAME_MAX_LENGTH, REVIEW_TEXT_MAX_LENGTH, REVIEW_MAX_RATING,
} from '../../scripts/constants/product-constants.js';

const instances = new WeakMap();
let sequence = 0;

export default function decorate(block) {
  const existing = instances.get(block);
  if (existing && block.contains(existing.content)) {
    existing.connect();
    return;
  }
  existing?.lifecycle.disconnect();
  const doc = block.ownerDocument;
  function element(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const authored = element('div', 'product-tabs-authored');
  authored.append(...block.childNodes);
  const introductionHeading = authored.querySelector('h1, h2, h3, h4, h5, h6');
  const headingTag = introductionHeading
    ? `h${Math.min(Number(introductionHeading.tagName.substring(1)) + 1, 6)}` : 'h2';
  const reviewHeadingTag = `h${Math.min(Number(headingTag.substring(1)) + 1, 6)}`;
  const status = element('p', 'product-tabs-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const retry = element('button', 'product-tabs-retry', 'Try again');
  retry.type = 'button';
  const content = element('section', 'product-tabs-content');
  const heading = element(headingTag, 'product-tabs-heading', 'Product Details');
  sequence += 1;
  heading.id = `product-tabs-details-${sequence}`;
  content.setAttribute('aria-labelledby', heading.id);
  const details = element('dl', 'product-tabs-details');
  const navigation = element('div', 'product-tabs-navigation');
  navigation.setAttribute('role', 'tablist');
  navigation.setAttribute('aria-label', 'Product details');
  const panels = new Map();
  const tabs = ['Overview', 'Specifications', 'Reviews', 'Q&A', 'Support'].map((label, index) => {
    const button = element('button', 'product-tabs-tab', label);
    button.type = 'button';
    button.id = `product-tabs-${sequence}-tab-${index}`;
    button.setAttribute('role', 'tab');
    const panel = element('div', 'product-tabs-panel');
    panel.id = `product-tabs-${sequence}-panel-${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    panel.tabIndex = 0;
    button.setAttribute('aria-controls', panel.id);
    navigation.append(button);
    panels.set(label, panel);
    return button;
  });
  const viewport = element('div', 'product-tabs-viewport');
  viewport.append(...panels.values());
  const disclosure = element('p', 'product-tabs-demonstration', productDemonstrationDisclosure);
  disclosure.hidden = true;
  content.append(heading, navigation, viewport, disclosure);
  block.replaceChildren(authored, status, retry, content);
  let currentProduct;
  let listeners;
  let scope;
  let unregister;
  let selected = 0;
  const storage = createReviewStorage(() => doc.defaultView.localStorage);
  const reviewList = element('div', 'product-tabs-review-list');
  const emptyReviews = element('p', 'product-tabs-empty', 'No reviews yet.');
  function star() {
    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    Object.entries({
      viewBox: '0 0 24 24',
      width: '24',
      height: '24',
      'aria-hidden': 'true',
      focusable: 'false',
    })
      .forEach(([name, value]) => icon.setAttribute(name, value));
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z');
    icon.append(path);
    return icon;
  }
  function rating(value, label = 'Rating', showNumber = true) {
    const group = element('div', 'product-tabs-rating');
    group.setAttribute('role', 'img');
    group.setAttribute('aria-label', `${label}: ${value} out of ${REVIEW_MAX_RATING}`);
    const stars = element('span', 'product-tabs-rating-stars');
    stars.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < REVIEW_MAX_RATING; index += 1) {
      const outline = element('span', 'product-tabs-star');
      const fill = element('span', 'product-tabs-star-fill');
      fill.style.width = `${Math.max(0, Math.min(1, value - index)) * 100}%`;
      fill.append(star());
      outline.append(star(), fill);
      stars.append(outline);
    }
    group.append(stars);
    if (showNumber) {
      const number = element('span', '', String(value));
      number.setAttribute('aria-hidden', 'true');
      group.append(number);
    }
    return group;
  }
  function reviewItem(name, value, text) {
    const item = element('article', 'product-tabs-review');
    const author = element('p', 'product-tabs-review-author');
    author.append(element('strong', '', name));
    item.append(author, rating(value, 'Rating', false), element('p', 'product-tabs-review-description', text));
    return item;
  }
  function storageMessage(result) {
    if (result === 'full') return 'This product has reached the limit of 200 saved reviews on this device. Your draft has been kept.';
    if (result === 'invalid-data') return 'Saved review data is invalid and has not been overwritten. Your draft has been kept.';
    return 'Browser storage is unavailable. Your review could not be saved; your draft has been kept.';
  }
  const form = element('form', 'product-tabs-review-form');
  form.noValidate = true;
  const formHeading = element(reviewHeadingTag, '', 'Write a review');
  formHeading.tabIndex = -1;
  const inputs = {};
  form.append(formHeading);
  [['name', 'Reviewer name', 'input'],
    ['text', 'Review', 'textarea']].forEach(([name, label, tag]) => {
    const field = element(tag, 'ds-control');
    field.name = name;
    field.id = `product-tabs-${sequence}-review-${name}`;
    field.required = true;
    field.maxLength = name === 'name' ? REVIEW_NAME_MAX_LENGTH : REVIEW_TEXT_MAX_LENGTH;
    field.placeholder = name === 'name' ? 'Enter your name' : 'Share your experience with this product';
    const caption = element('label', 'ds-label ds-visually-hidden', label);
    caption.htmlFor = field.id;
    inputs[name] = field;
    const row = element('div', 'product-tabs-review-field');
    row.append(caption, field);
    form.append(row);
  });
  const ratingField = element('fieldset', 'product-tabs-rating-field');
  const ratingOptions = element('div', 'product-tabs-rating-options');
  const radios = Array.from({ length: REVIEW_MAX_RATING }, (_, index) => {
    const option = element('label', 'product-tabs-rating-option');
    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'rating';
    radio.value = String(index + 1);
    radio.id = `product-tabs-${sequence}-review-rating-${index + 1}`;
    radio.required = true;
    const label = `${index + 1} ${index === 0 ? 'star' : 'stars'}`;
    radio.setAttribute('aria-label', label);
    option.title = label;
    option.htmlFor = radio.id;
    option.append(radio, star());
    ratingOptions.append(option);
    return radio;
  });
  ratingField.append(element('legend', 'ds-label ds-visually-hidden', 'Your rating'), ratingOptions);
  [inputs.rating] = radios;
  inputs.name.parentElement.before(ratingField);
  const submit = element('button', 'ds-button ds-button-primary', 'Submit review');
  submit.type = 'submit';
  const feedback = element('p', 'product-tabs-review-feedback');
  feedback.id = `product-tabs-${sequence}-feedback`;
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-atomic', 'true');
  [inputs.name, inputs.text, ...radios].forEach((input) => input.setAttribute('aria-describedby', feedback.id));
  form.append(submit, feedback);

  function activate(index) {
    selected = index;
    tabs.forEach((tab, position) => {
      tab.tabIndex = position === index ? 0 : -1;
      tab.setAttribute('aria-selected', String(position === index));
      panels.get(tab.textContent).hidden = position !== index;
    });
    viewport.scrollTop = 0;
  }
  activate(0);

  function notice(panel, label, text) {
    const group = element('section', 'product-tabs-example');
    group.append(element('p', 'product-tabs-disclosure', label), element('p', '', text));
    panel.append(group);
  }

  function refreshReviews() {
    if (!scope) return;
    const stored = storage.read(scope.source, scope.productId);
    emptyReviews.remove();
    reviewList.querySelectorAll('[data-local-review]').forEach((node) => node.remove());
    stored.reviews.forEach((review) => {
      const item = reviewItem(review.name, review.rating, review.text);
      item.dataset.localReview = 'true';
      reviewList.append(item);
    });
    if (!reviewList.children.length) reviewList.append(emptyReviews);
    if (!['empty', 'success'].includes(stored.status)) {
      feedback.textContent = storageMessage(stored.status);
    }
  }

  function render(snapshot) {
    block.dataset.productStatus = snapshot.status;
    block.setAttribute('aria-busy', String(snapshot.status === 'loading'));
    status.textContent = productDetailMessage(snapshot);
    retry.hidden = snapshot.status !== 'loading-error';
    content.hidden = snapshot.status !== 'ready';
    if (snapshot.status !== 'ready' || snapshot.product === currentProduct) return;
    currentProduct = snapshot.product;
    disclosure.hidden = !hasProductDemonstration(currentProduct);
    if (!disclosure.hidden) disclosure.dataset.productDisclosure = 'demonstration';
    else delete disclosure.dataset.productDisclosure;
    scope = { source: snapshot.route.source, productId: currentProduct.id };
    const focusInside = viewport.contains(doc.activeElement);
    const overview = panels.get('Overview');
    overview.replaceChildren();
    if (currentProduct.description?.trim()) overview.append(element('p', '', currentProduct.description));
    else notice(overview, 'Demo data', 'Example overview: product information can describe intended use and design. No product claims have been supplied.');
    [['Brand', currentProduct.brand], ['Category', currentProduct.category]].forEach(([label, value]) => {
      if (value?.trim()) overview.append(element('p', '', `${label}: ${value}`));
    });
    const entries = Object.entries(currentProduct.specifications || {})
      .filter(([key, value]) => key.trim() && value.trim());
    details.replaceChildren(...entries.map(([key, value]) => {
      const pair = element('div', 'product-tabs-pair');
      pair.append(element('dt', '', productSpecificationLabel(key)), element('dd', '', value));
      return pair;
    }));
    details.hidden = !entries.length;
    const specifications = panels.get('Specifications');
    specifications.replaceChildren(details);
    if (!entries.length) {
      notice(specifications, 'Demo data', 'No manufacturer specifications have been provided.');
      const sample = element('dl', 'product-tabs-demo-specifications');
      sample.append(
        element('dt', '', 'Example attribute'),
        element('dd', '', 'Illustrative value only; not a specification for this product.'),
      );
      specifications.append(sample);
    }
    const reviews = panels.get('Reviews');
    reviewList.replaceChildren();
    (currentProduct.reviews || []).filter((review) => !review.demonstration
      && currentProduct.pdpContentProvenance?.kind !== 'demonstration').forEach((review) => {
      const item = reviewItem(review.author || 'Anonymous', review.rating, review.comment);
      item.dataset.reviewOrigin = 'supplied';
      reviewList.append(item);
    });
    reviews.replaceChildren();
    if (currentProduct.rating !== undefined) {
      const summary = element('section', 'product-tabs-review-summary');
      summary.append(
        element(reviewHeadingTag, '', 'Customer reviews'),
        rating(currentProduct.rating, 'Product rating'),
      );
      reviews.append(summary);
    }
    reviews.append(form, reviewList);
    feedback.textContent = '';
    form.reset();
    refreshReviews();
    const questions = panels.get('Q&A');
    questions.replaceChildren();
    (currentProduct.qAndA || []).forEach((entry) => {
      const group = element('section');
      group.append(
        element('p', 'product-tabs-disclosure', entry.demonstration || currentProduct.pdpContentProvenance?.kind === 'demonstration' ? 'Example Q&A' : 'Supplied Q&A'),
        element('p', '', entry.question),
        element('p', '', entry.answer?.trim() || 'An answer has not been supplied.'),
      );
      questions.append(group);
    });
    if (!questions.children.length) notice(questions, 'Example Q&A', 'What configuration is included? Example answer: check the supplied specifications; no additional configuration is confirmed.');
    const support = panels.get('Support');
    support.replaceChildren();
    [['Warranty', currentProduct.warranty], ['Delivery', currentProduct.delivery?.text],
      ['Returns', currentProduct.returnPolicy], ['Support', currentProduct.support?.text]]
      .forEach(([label, value]) => {
        if (value?.trim()) support.append(element('p', '', `${label} (supplied information): ${value}`));
        else notice(support, 'Example support information', `${label}: consult the seller for confirmed details. This example is not a seller commitment.`);
      });
    (currentProduct.support?.links || []).forEach((link) => {
      const anchor = element('a', '', link.label);
      anchor.href = link.url;
      support.append(anchor);
    });
    activate(selected);
    if (focusInside) tabs[selected].focus();
  }

  const lifecycle = watchProductDetail(block, render, () => {
    listeners?.abort();
    listeners = null;
    unregister?.();
    unregister = null;
  }, { disclosure });
  function connect() {
    if (!listeners) {
      listeners = new doc.defaultView.AbortController();
      retry.addEventListener('click', () => {
        if (block.isConnected) lifecycle.retry();
      }, { signal: listeners.signal });
      const options = { signal: listeners.signal };
      tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => activate(index), options);
        tab.addEventListener('keydown', (event) => {
          let next;
          if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
          if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
          if (event.key === 'Home') next = 0;
          if (event.key === 'End') next = tabs.length - 1;
          if (next === undefined) return;
          event.preventDefault();
          tabs.forEach((button, position) => { button.tabIndex = position === next ? 0 : -1; });
          tabs[next].focus();
        }, options);
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const invalid = [inputs.name, inputs.rating, inputs.text].find(
          (input) => !input.value.trim() || !input.checkValidity(),
        );
        Object.values(inputs).forEach((input) => input.removeAttribute('aria-invalid'));
        if (invalid) {
          invalid.setAttribute('aria-invalid', 'true');
          feedback.textContent = 'Enter your name, choose a star rating, and enter review text.';
          invalid.focus();
          invalid.scrollIntoView({ block: 'nearest' });
          return;
        }
        const result = storage.append(scope.source, scope.productId, {
          name: inputs.name.value.trim(),
          rating: Number(form.elements.namedItem('rating').value),
          text: inputs.text.value.trim(),
        });
        if (result.status !== 'success') {
          feedback.textContent = storageMessage(result.status);
        } else {
          refreshProductReviews(doc, scope.source, scope.productId);
          form.reset();
          feedback.textContent = 'Review saved on this device.';
        }
        feedback.scrollIntoView({ block: 'nearest' });
      }, options);
      const open = () => {
        activate(2);
        formHeading.focus({ preventScroll: true });
        formHeading.scrollIntoView({ block: 'center', behavior: 'instant' });
      };
      unregister = registerReviewTarget(block, () => scope, open, refreshReviews);
      doc.defaultView.addEventListener('storage', (event) => {
        if (event.key === null || event.key?.startsWith('product-discovery.reviews.v1.')) refreshReviews();
      }, options);
    }
    lifecycle.connect();
    refreshReviews();
  }
  instances.set(block, { content, lifecycle, connect });
  connect();
}
