import { commerceSteps } from '../../scripts/utils/product-navigation.js';
import getOrderContext, { resolveCommerceRoute } from '../../scripts/utils/order-context.js';

const instances = new WeakMap();

export function selectProgressSteps(route, completedSteps = [], orderConfirmed = false) {
  return commerceSteps.map((step) => Object.freeze({
    ...step,
    current: !orderConfirmed && route.status === 'selected' && route.implemented && route.step === step.id,
    completed: route.status === 'selected' && route.implemented && completedSteps.includes(step.id)
      && (orderConfirmed || route.step !== step.id),
  }));
}

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const route = resolveCommerceRoute(doc);
  const content = doc.createElement('nav');
  content.className = 'checkout-progress-content';
  content.setAttribute('aria-label', 'Checkout progress');
  const list = doc.createElement('ol');
  function render(snapshot) {
    const confirmedCheckout = route.step === 'order-confirmation'
      ? snapshot.appState.payment.checkouts[route.checkoutId] : null;
    const orderConfirmed = confirmedCheckout?.lifecycle === 'completed'
      && !!confirmedCheckout.completedOrder;
    let completed = [];
    if (orderConfirmed) completed = commerceSteps.map((step) => step.id);
    else if (snapshot.cartCompleted) completed = ['cart'];
    if (!orderConfirmed && snapshot.checkoutCompleted) completed.push('checkout');
    list.replaceChildren();
    const steps = selectProgressSteps(route, completed, orderConfirmed);
    steps.forEach((step, index) => {
      const item = doc.createElement('li');
      item.className = 'checkout-progress-step';
      item.dataset.status = 'upcoming';
      if (step.completed) item.dataset.status = 'completed';
      if (step.current) item.dataset.status = 'current';
      if (step.current) item.setAttribute('aria-current', 'step');
      const marker = doc.createElement('span');
      marker.className = 'checkout-progress-marker';
      marker.setAttribute('aria-hidden', 'true');
      if (step.completed) {
        const check = doc.createElement('img');
        check.className = 'checkout-progress-check';
        check.src = '/icons/check.svg';
        check.alt = '';
        check.width = 18;
        check.height = 18;
        marker.replaceChildren(check);
      } else marker.textContent = String(index + 1);
      const label = doc.createElement('span');
      label.className = 'checkout-progress-label';
      label.textContent = step.label;
      const status = doc.createElement('span');
      status.className = 'ds-visually-hidden';
      status.textContent = ', not completed';
      if (step.completed) status.textContent = ', completed';
      if (step.current) status.textContent = ', current step';
      item.append(marker, label, status);
      list.append(item);
    });
  }
  content.append(list);
  if (route.status !== 'selected') {
    const error = doc.createElement('p');
    error.setAttribute('role', 'status');
    error.textContent = route.message;
    content.append(error);
  }
  block.append(content);
  let off;
  let observer;
  let connected = false;
  function disconnect() {
    connected = false;
    off?.();
    observer?.disconnect();
  }
  function connect() {
    if (connected) return;
    connected = true;
    off = getOrderContext(doc).subscribe(render);
    observer = new doc.defaultView.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
