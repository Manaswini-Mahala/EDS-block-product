import getOrderContext, { resolveCommerceRoute } from '../../scripts/utils/order-context.js';
import { buildCommerceUrl, buildOrderConfirmationUrl } from '../../scripts/utils/product-navigation.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import { clearPurchasedCartOnce, getState } from '../../scripts/state/app-state.js';

const instances = new WeakMap();
const currency = createCurrencyService();
const upiPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9]{1,31}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let sequence = 0;

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const route = resolveCommerceRoute(doc);
  const context = getOrderContext(doc);
  let headingText = 'Payment Method';
  let authoringValid = true;
  const rows = [...block.children];
  if (rows.length) {
    const cells = [...(rows[0]?.children ?? [])];
    authoringValid = rows.length === 1 && cells.length === 2
      && cells[0].textContent.trim().toLowerCase() === 'heading' && !!cells[1].textContent.trim();
    if (authoringValid) headingText = cells[1].textContent.trim();
  }
  function element(tag, name, text) {
    const node = doc.createElement(tag);
    node.className = `payment-${name}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(name, text, primary = false) {
    const node = element('button', name, text);
    node.type = 'button';
    node.classList.add('ds-button', primary ? 'ds-button-primary' : 'ds-button-outline');
    return node;
  }

  sequence += 1;
  const content = element('section', 'content');
  const heading = element('h2', 'heading', headingText);
  heading.id = `payment-heading-${sequence}`;
  content.setAttribute('aria-labelledby', heading.id);
  const description = element('p', 'description', 'Choose your preferred payment option');
  const group = element('fieldset', 'methods');
  const legend = element('legend', 'legend', 'Payment method');
  legend.classList.add('ds-visually-hidden');
  group.append(legend);
  const radios = [];
  [['card', 'Credit / Debit Card', 'Fictional Test Mode card'],
    ['upi', 'UPI', 'Simulated UPI payment'], ['cod', 'Cash on Delivery', 'Pay when you receive your order']]
    .forEach(([value, name, detail]) => {
      const label = element('label', 'method');
      const input = element('input', 'radio');
      input.type = 'radio'; input.name = `payment-method-${sequence}`; input.value = value;
      input.checked = value === 'card';
      const copy = element('span', 'method-copy');
      copy.append(element('strong', 'method-name', name), element('span', 'method-detail', detail));
      label.append(input, copy); group.append(label); radios.push(input);
    });

  const panel = element('div', 'panel');
  const panelHeading = element('h3', 'panel-heading', 'Card payment');
  const panelCopy = element('p', 'panel-copy', 'MockAPI Test Mode. Fictional card only; no real payment is made.');
  panel.append(panelHeading, panelCopy);
  const cardForm = element('fieldset', 'card-form');
  cardForm.append(element('legend', 'card-legend', 'Test Mode card details'));
  const cardInputs = {};
  [['number', 'Card number', 19, 'numeric'], ['name', 'Cardholder name', 40, 'text'],
    ['expiry', 'Expiry', 5, 'numeric'], ['cvv', 'CVV', 3, 'numeric']]
    .forEach(([name, labelText, maxLength, inputMode]) => {
      const label = element('label', 'card-label', labelText);
      const input = element('input', `card-${name}`);
      input.id = `payment-card-${name}-${sequence}`;
      input.type = 'text';
      input.maxLength = maxLength;
      input.autocomplete = 'off';
      input.inputMode = inputMode;
      label.htmlFor = input.id;
      label.append(input);
      cardForm.append(label);
      cardInputs[name] = input;
    });
  const cardError = element('p', 'card-error');
  cardError.id = `payment-card-error-${sequence}`;
  cardError.setAttribute('role', 'status');
  Object.values(cardInputs).forEach((input) => input.setAttribute('aria-describedby', cardError.id));
  cardForm.append(cardError);

  const upiPanel = element('div', 'upi');
  const upiOptions = element('fieldset', 'upi-options');
  upiOptions.append(element('legend', 'legend', 'UPI option'));
  const optionInputs = ['qr', 'id'].map((value) => {
    const label = element('label', 'upi-option');
    const input = element('input', 'radio');
    input.type = 'radio'; input.name = `upi-option-${sequence}`; input.value = value;
    input.checked = value === 'qr';
    label.append(input, doc.createTextNode(value === 'qr' ? 'Scan QR Code' : 'Enter UPI ID'));
    upiOptions.append(label);
    return input;
  });
  const idPanel = element('div', 'upi-id-panel');
  const idLabel = element('label', 'upi-id-label', 'UPI ID');
  const upiId = element('input', 'upi-id');
  upiId.id = `upi-id-${sequence}`; upiId.type = 'text'; upiId.maxLength = 97;
  upiId.autocomplete = 'off'; upiId.spellcheck = false; upiId.placeholder = 'demo@poc';
  idLabel.htmlFor = upiId.id;
  const idError = element('p', 'upi-error');
  idError.id = `upi-error-${sequence}`;
  upiId.setAttribute('aria-describedby', idError.id);
  idPanel.append(idLabel, upiId, idError);
  const qrPanel = element('div', 'qr-panel');
  const qrImage = element('img', 'qr');
  qrImage.width = 220; qrImage.height = 220; qrImage.alt = 'Fictional non-payable UPI demonstration QR code';
  const qrStatus = element('p', 'qr-status');
  qrStatus.setAttribute('role', 'status');
  const retryQr = button('qr-retry', 'Retry QR');
  qrPanel.append(qrImage, qrStatus, retryQr);
  const outcomeLabel = element('label', 'simulation-label', 'Test Mode outcome');
  const outcome = element('select', 'simulation-outcome');
  outcome.id = `upi-outcome-${sequence}`; outcomeLabel.htmlFor = outcome.id;
  ['success', 'failure', 'timeout'].forEach((value) => {
    const option = doc.createElement('option'); option.value = value;
    option.textContent = { success: 'Success', failure: 'Failure', timeout: 'Timeout' }[value];
    outcome.append(option);
  });
  upiPanel.append(upiOptions, idPanel, qrPanel);
  panel.append(upiPanel, outcomeLabel, outcome, cardForm);

  const codPanel = element('div', 'cod');
  codPanel.classList.add('payment-upi');
  const contactLabel = element('label', 'simulation-label', 'Test Mode: simulated contact check');
  const contactCheck = element('select', 'simulation-outcome');
  contactCheck.classList.add('payment-cod-contact-check');
  contactCheck.id = `cod-contact-check-${sequence}`; contactLabel.htmlFor = contactCheck.id;
  ['pass', 'fail'].forEach((value) => {
    const option = doc.createElement('option'); option.value = value;
    option.textContent = value === 'pass' ? 'Pass' : 'Fail'; contactCheck.append(option);
  });
  codPanel.append(contactLabel, contactCheck);
  panel.append(codPanel);

  const status = element('p', 'status');
  status.id = `payment-status-${sequence}`;
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.tabIndex = -1;
  const issues = element('ul', 'issues');
  const actions = element('div', 'actions');
  const back = element('a', 'back', 'Back to Checkout');
  back.classList.add('ds-button', 'ds-button-outline');
  back.hidden = route.status !== 'selected';
  if (route.status === 'selected') back.href = buildCommerceUrl('checkout', route.source);
  const pay = button('pay', 'Pay', true);
  pay.setAttribute('aria-describedby', status.id);
  actions.append(back, pay);
  actions.style.display = 'grid';
  actions.style.gridTemplateColumns = 'minmax(0, 1fr) minmax(0, 1fr)';
  back.style.justifySelf = 'start'; pay.style.justifySelf = 'end'; back.style.marginRight = 'auto';
  const notice = element('p', 'notice', 'Simulated payment. No money is transferred.');
  const actionArea = element('div', 'action-area');
  actionArea.append(actions, notice);
  content.append(heading, description, group, panel, status, issues, actionArea);
  block.replaceChildren(content);

  let connected = false;
  let off;
  let observer;
  let busy = false;
  let message = '';
  let method = 'card';
  let upiOption = 'qr';
  let idTouched = false;
  let cardTouched = false;
  let qrLoading = false;
  let qrFailed = false;
  let pendingSubmissionId = null;
  let render;
  let hide;
  const pendingKey = `product-discovery.payment-submission.v1.${route.source}`;

  function validTestCard() {
    return cardInputs.number.value.replaceAll(' ', '') === '4242424242424242'
      && cardInputs.name.value === 'TEST USER' && cardInputs.expiry.value === '12/30'
      && cardInputs.cvv.value === '123';
  }
  function readPendingSubmission() {
    if (pendingSubmissionId && uuidPattern.test(pendingSubmissionId)) return pendingSubmissionId;
    try {
      const stored = win.localStorage.getItem(pendingKey);
      if (stored && uuidPattern.test(stored)) pendingSubmissionId = stored;
    } catch { /* session storage is optional for in-page retries */ }
    return pendingSubmissionId;
  }
  function savePendingSubmission(id) {
    pendingSubmissionId = id;
    try { win.localStorage.setItem(pendingKey, id); } catch { /* retain in memory */ }
  }
  function clearPendingSubmission() {
    pendingSubmissionId = null;
    try { win.localStorage.removeItem(pendingKey); } catch { /* ignore unavailable storage */ }
  }
  function paymentError(error) {
    const messages = {
      FX_REFRESH_FAILED: 'Exchange rates are unavailable. Try again shortly.',
      CHECKOUT_INVALID: 'Complete or correct the customer, delivery or billing details on Checkout before paying.',
      MERCHANDISE_UNAVAILABLE: 'An item is unavailable. Return to Cart to review it.',
      COUPON_INVALID: 'Your coupon could not be verified. Return to Cart to review it.',
      ORDER_CHANGED: 'Your payable total changed. Review the updated total, then click Pay again.',
      UPI_INR_REQUIRED: 'UPI simulation is available for INR only.',
      INVALID_DATA: 'Payment details could not be verified. Check them and try again.',
      PAYMENT_DISABLED: 'Payment is unavailable on this page.',
    };
    return messages[error?.code] ?? (error?.uncertain
      ? 'The result could not be confirmed. Your details are saved; click Pay again to check the submission.'
      : 'The payment service is unavailable. Your cart and details are saved. Try again shortly.');
  }
  async function run(action) {
    if (busy || !connected) return;
    busy = true; message = ''; render(context.getSnapshot());
    try {
      await action();
    } catch (error) {
      message = paymentError(error);
    } finally {
      busy = false;
      if (connected) render(context.getSnapshot());
    }
  }
  function success(result) {
    const { order } = result;
    if (!order) throw new Error('Order snapshot unavailable.');
    clearPendingSubmission();
    if (method === 'upi') { upiId.value = ''; idTouched = false; }
    if (method === 'card') {
      Object.values(cardInputs).forEach((input) => { input.value = ''; });
      cardTouched = false;
    }
    clearPurchasedCartOnce(order.orderId, order.lines);
    win.location.assign(buildOrderConfirmationUrl(route.source, order.orderId));
  }
  render = (snapshot) => {
    if (!connected || !block.isConnected) return;
    const { appState, paymentEntry, payment } = snapshot;
    const validRoute = authoringValid && route.status === 'selected' && route.step === 'payment';
    const ready = validRoute && paymentEntry?.ready;
    const section = block.closest('.section');
    const billingBlocks = section?.querySelectorAll('.delivery-address[data-address-type="billing"]');
    const billingWrapper = billingBlocks?.length === 1 ? billingBlocks[0].parentElement : null;
    if (billingWrapper?.parentElement === section) {
      if (billingWrapper.nextElementSibling !== actionArea) billingWrapper.after(actionArea);
    } else if (actionArea.parentElement !== content) content.append(actionArea);
    block.dataset.checkoutReady = String(!!ready);
    block.dataset.entryStatus = paymentEntry?.status ?? 'idle';
    const amount = snapshot.order?.display?.total;
    const formatted = amount ? currency.formatMoney(amount, doc.documentElement.lang || undefined) : '--';
    const validId = upiPattern.test(upiId.value);
    const cardValid = validTestCard();
    const { upiQr } = appState.payment;
    panelHeading.textContent = {
      card: 'Card payment', upi: 'UPI', cod: 'Cash on Delivery',
    }[method];
    if (method === 'card') {
      panelCopy.textContent = 'MockAPI Test Mode. Use the approved fictional card; no real payment is made.';
    } else if (method === 'upi') {
      panelCopy.textContent = 'MockAPI Test Mode. UPI ID checks format only; QR is fictional and non-payable.';
    } else {
      panelCopy.textContent = 'Payment is due on delivery. The contact check is simulated; no SMS is sent.';
    }
    upiPanel.hidden = method !== 'upi';
    codPanel.hidden = method !== 'cod';
    cardForm.hidden = method !== 'card';
    outcomeLabel.hidden = !['card', 'upi'].includes(method);
    outcome.hidden = !['card', 'upi'].includes(method);
    Object.values(cardInputs).forEach((input) => { input.disabled = busy; });
    Object.values(cardInputs).forEach((input) => input.setAttribute('aria-invalid', String(cardTouched && !cardValid)));
    cardError.textContent = cardTouched && !cardValid ? 'Use the approved fictional Test Mode card details.' : '';
    contactCheck.disabled = busy;
    idPanel.hidden = upiOption !== 'id'; qrPanel.hidden = upiOption !== 'qr';
    idError.textContent = idTouched && !validId
      ? 'Enter a UPI ID in name@handle format, for example demo@poc.' : '';
    upiId.setAttribute('aria-invalid', String(idTouched && !validId)); upiId.disabled = busy;
    outcome.disabled = busy; optionInputs.forEach((input) => { input.disabled = busy; });
    if (upiQr && qrImage.getAttribute('src') !== upiQr) qrImage.src = upiQr;
    qrImage.hidden = !upiQr || qrFailed;
    if (qrLoading) qrStatus.textContent = 'Loading QR code...';
    else if (qrFailed) qrStatus.textContent = 'QR code is unavailable. Try again or enter a UPI ID.';
    else if (upiQr) qrStatus.textContent = 'Demo QR only. Not payable.';
    else qrStatus.textContent = 'QR is available for INR only.';
    retryQr.hidden = !qrFailed; retryQr.disabled = busy;
    if (busy) pay.textContent = 'Processing...';
    else if (method === 'cod') pay.textContent = 'Place Order';
    else pay.textContent = `Pay ${formatted}`;
    pay.disabled = busy || !ready || !appState.cart.length || !snapshot.order?.canProceed
      || (method === 'card' && !cardValid)
      || (method === 'upi' && (amount?.currency !== 'INR'
        || (upiOption === 'id' ? !validId : !upiQr || qrFailed)));
    let feedback = message;
    if (!validRoute) {
      feedback = 'Payment requires valid authoring and matching catalogue source metadata.';
    } else if (!snapshot.order?.cart.lines.length) {
      feedback = 'Your cart is empty. Return to Cart to add products.';
    } else if (!ready) {
      feedback ||= paymentEntry?.status === 'loading'
        ? 'Checking your saved checkout details...'
        : 'Checkout details could not be verified. Return to Checkout to review or save your details.';
    } else if (!feedback && payment?.status === 'failed') {
      feedback = 'The simulated payment failed. Your cart and details are saved; you can retry.';
    } else if (!feedback && payment?.status === 'timed_out') {
      feedback = 'The simulated payment timed out. Your cart and details are saved; you can retry.';
    } else if (!feedback && payment?.status === 'unknown') {
      feedback = 'The submission result is uncertain. Click Pay to check its status before retrying.';
    } else if (!feedback && payment?.status === 'processing') {
      feedback = 'Checking the previous simulated submission...';
    }
    status.textContent = feedback;
    const reasons = [...(paymentEntry?.details.reasons ?? [])];
    if (paymentEntry?.details && !paymentEntry.details.valid) {
      Object.entries(paymentEntry.details.errors).forEach(([role, errors]) => {
        const label = {
          address: 'Delivery Address',
          contact: 'Contact Information',
          shipping: 'Shipping Method',
          billing: 'Billing Address',
        }[role];
        if (Object.keys(errors).length) {
          reasons.push(role === 'billing'
          && !appState.checkoutDetails.billingSameAsDelivery
            ? 'Review Billing Address below.' : `Review ${label} in Checkout.`);
        }
      });
    }
    issues.replaceChildren(...reasons.map((reason) => element('li', 'issue', reason)));
    content.setAttribute('aria-busy', String(busy));
  };

  async function loadQr() {
    if (busy || context.getSnapshot().order?.display?.total.currency !== 'INR'
      || (getState().payment.upiQr && !qrFailed)) return;
    qrLoading = true; qrFailed = false; render(context.getSnapshot());
    try {
      await context.loadUpiQr();
    } catch {
      qrFailed = true;
    } finally {
      qrLoading = false;
      render(context.getSnapshot());
    }
  }

  radios.forEach((radio) => radio.addEventListener('change', () => {
    method = radio.value; message = ''; render(context.getSnapshot());
    if (method === 'upi' && upiOption === 'qr') loadQr();
  }));
  Object.values(cardInputs).forEach((input) => {
    input.addEventListener('input', () => { cardTouched = true; render(context.getSnapshot()); });
    input.addEventListener('blur', () => { cardTouched = true; render(context.getSnapshot()); });
  });
  retryQr.addEventListener('click', loadQr);
  qrImage.addEventListener('error', () => { qrFailed = true; render(context.getSnapshot()); });
  optionInputs.forEach((input) => input.addEventListener('change', () => {
    upiOption = input.value; render(context.getSnapshot()); if (upiOption === 'qr') loadQr();
  }));
  upiId.addEventListener('input', () => { idTouched = true; render(context.getSnapshot()); });
  upiId.addEventListener('blur', () => { idTouched = true; render(context.getSnapshot()); });
  pay.addEventListener('click', () => {
    if (pay.disabled) return;
    run(async () => {
      let id = readPendingSubmission();
      if (id) {
        let existing;
        try { existing = await context.checkPaymentSubmission(id); } catch (error) {
          if (error.code !== 'NOT_FOUND') throw error;
        }
        if (existing?.status === 'successful') { success(existing); return; }
        if (existing?.status === 'processing') {
          message = 'The previous simulated submission is still processing. Click Pay again to check later.';
          return;
        }
        if (existing?.status === 'unknown') {
          clearPendingSubmission();
          message = 'The previous simulated result could not be confirmed. Click Pay again to start a new simulation.';
          return;
        }
        if (existing?.status === 'failed' || existing?.status === 'timed_out') clearPendingSubmission();
      }
      id = readPendingSubmission() ?? win.crypto.randomUUID();
      savePendingSubmission(id);
      let payment;
      if (method === 'cod') {
        payment = { method: 'cod', outcome: contactCheck.value === 'pass' ? 'success' : 'failure' };
      } else if (method === 'upi') {
        payment = { method: 'upi', option: upiOption, outcome: outcome.value };
      } else {
        payment = { method: 'card', outcome: outcome.value };
      }
      const result = await context.submitPayment(payment, id);
      if (result.status === 'order_changed') {
        clearPendingSubmission();
        message = 'Your payable total changed. Review the updated total, then click Pay again.';
      } else if (result.status === 'successful') success(result);
      else if (result.status === 'failed' || result.status === 'timed_out') {
        clearPendingSubmission();
        if (result.status === 'timed_out') {
          message = 'The simulated payment timed out. Your cart and details are saved; you can retry.';
        } else if (method === 'cod') {
          message = 'The simulated contact check failed. Your cart and details are saved; retry Place Order.';
        } else {
          message = 'The simulated payment failed. Your cart and details are saved; you can retry.';
        }
      } else if (result.status === 'unknown') {
        message = 'The submission result is uncertain. Click Pay to check its status before retrying.';
      } else message = 'The simulated submission is processing. Click Pay again to check its status.';
    });
  });

  function disconnect() {
    if (!connected) return;
    connected = false; off?.(); observer?.disconnect();
    content.append(actionArea);
    win.removeEventListener('pagehide', hide);
  }
  hide = (event) => { if (!event.persisted) disconnect(); };
  function connect() {
    if (connected) return;
    connected = true;
    off = context.subscribe(render);
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    win.addEventListener('pagehide', hide);
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
