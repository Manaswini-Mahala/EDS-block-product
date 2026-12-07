import { productDetailMessage, watchProductDetail } from '../../scripts/utils/product-detail-block.js';
import createReviewStorage from '../../scripts/services/product-review-storage.js';
import { registerReviewTarget, refreshProductReviews } from '../../scripts/utils/product-review-navigation.js';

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
  content.append(heading, navigation, viewport);
  block.replaceChildren(authored, status, retry, content);
  let currentProduct;
  let listeners;
  let scope;
  let unregister;
  let selected = 0;
  const storage = createReviewStorage(() => doc.defaultView.localStorage);
  const reviewList = element('div', 'product-tabs-review-list');
  const localCount = element('p', 'product-tabs-local-count');
  const form = element('form', 'product-tabs-review-form');
  form.noValidate = true;
  const formHeading = element(headingTag, '', 'Write a Review');
  formHeading.tabIndex = -1;
  const inputs = {};
  form.append(formHeading);
  [['name', 'Reviewer name', 'input'], ['rating', 'Rating (1-5)', 'input'],
    ['text', 'Review text', 'textarea']].forEach(([name, label, tag]) => {
    const field = element(tag);
    field.name = name;
    field.id = `product-tabs-${sequence}-review-${name}`;
    field.required = true;
    if (name === 'rating') {
      field.type = 'number';
      field.min = '1';
      field.max = '5';
      field.step = '1';
    } else field.maxLength = name === 'name' ? 100 : 5000;
    const caption = element('label', '', label);
    caption.htmlFor = field.id;
    inputs[name] = field;
    form.append(caption, field);
  });
  const submit = element('button', '', 'Submit review');
  submit.type = 'submit';
  const feedback = element('p', 'product-tabs-review-feedback');
  feedback.id = `product-tabs-${sequence}-feedback`;
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-atomic', 'true');
  Object.values(inputs).forEach((input) => input.setAttribute('aria-describedby', feedback.id));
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
    reviewList.querySelectorAll('[data-local-review]').forEach((node) => node.remove());
    stored.reviews.forEach((review) => {
      const item = element('article', 'product-tabs-review');
      item.dataset.localReview = 'true';
      item.append(
        element('p', 'product-tabs-disclosure', 'Locally submitted'),
        element('p', '', `${review.name} - ${review.rating} out of 5`),
        element('p', '', review.text),
      );
      reviewList.append(item);
    });
    localCount.textContent = `Locally submitted reviews: ${stored.reviews.length}`;
    if (!['empty', 'success'].includes(stored.status)) {
      feedback.textContent = 'Saved reviews could not be read. Browser storage may be unavailable or invalid; your draft will be kept.';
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
      pair.append(element('dt', '', key), element('dd', '', value));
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
    const samples = currentProduct.reviews || [];
    samples.forEach((review) => {
      const item = element('article', 'product-tabs-review');
      const demo = review.demonstration || currentProduct.pdpContentProvenance?.kind === 'demonstration';
      item.append(
        element('p', 'product-tabs-disclosure', demo
          ? 'Demonstration reviews - supplied sample' : 'Supplied review'),
        element('p', '', `${review.author || 'Author not supplied'} - ${review.rating} out of 5`),
        element('p', '', review.comment),
      );
      if (review.date) item.append(element('p', '', review.date));
      reviewList.append(item);
    });
    if (!samples.length) notice(reviewList, 'Demonstration reviews', 'Example review: this sample shows where a customer could describe their experience. It is not genuine customer activity or a verified rating.');
    reviews.replaceChildren();
    if (currentProduct.rating !== undefined) reviews.append(element('p', '', `Supplied product rating: ${currentProduct.rating} out of 5`));
    if (currentProduct.reviewCount !== undefined) reviews.append(element('p', '', `${currentProduct.pdpContentProvenance?.kind === 'demonstration' ? 'Demonstration' : 'Provider'} review count: ${currentProduct.reviewCount}`));
    reviews.append(localCount, reviewList, form);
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
    if (currentProduct.pdpContentProvenance?.kind === 'demonstration') {
      support.prepend(element('p', 'product-tabs-disclosure', 'Demonstration content; supplied policies are not verified seller commitments.'));
      specifications.prepend(element('p', 'product-tabs-disclosure', 'Demo data: authored supplementary specifications are not independently verified.'));
    }
    activate(selected);
    if (focusInside) tabs[selected].focus();
  }

  const lifecycle = watchProductDetail(block, render, () => {
    listeners?.abort();
    listeners = null;
    unregister?.();
    unregister = null;
  });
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
        const invalid = Object.values(inputs).find(
          (input) => !input.value.trim() || !input.checkValidity(),
        );
        Object.values(inputs).forEach((input) => input.removeAttribute('aria-invalid'));
        if (invalid) {
          invalid.setAttribute('aria-invalid', 'true');
          feedback.textContent = 'Enter your name, a whole-number rating from 1 to 5, and review text.';
          invalid.focus();
          invalid.scrollIntoView({ block: 'nearest' });
          return;
        }
        const result = storage.append(scope.source, scope.productId, {
          name: inputs.name.value.trim(),
          rating: Number(inputs.rating.value),
          text: inputs.text.value.trim(),
        });
        if (result.status !== 'success') {
          feedback.textContent = 'Your review could not be saved in this browser. Your draft has been kept; check storage availability before trying again.';
        } else {
          refreshProductReviews(doc, scope.source, scope.productId);
          form.reset();
          feedback.textContent = 'Review saved in this browser. It is labelled Locally submitted and does not change the product rating or provider count.';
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
