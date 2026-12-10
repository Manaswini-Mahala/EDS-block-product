import getOrderContext, { resolveCommerceRoute } from '../../scripts/utils/order-context.js';
import {
  buildCommerceUrl, buildOrderConfirmationUrl,
} from '../../scripts/utils/product-navigation.js';
import paymentConfig from '../../scripts/config/payment.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import { samePaymentMoney, selectPaymentReview } from '../../scripts/selectors/payment-selectors.js';
import createRazorpayCheckout from '../../scripts/utils/razorpay-checkout.js';

const instances = new WeakMap();
const currency = createCurrencyService();
let sequence = 0;

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const route = resolveCommerceRoute(doc);
  const context = getOrderContext(doc);
  const mockMode = paymentConfig.mode === 'mock';
  const adapter = mockMode ? null : createRazorpayCheckout({ document: doc });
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
  [['card', 'Credit / Debit Card', 'Pay securely with your card'],
    ['upi', 'UPI', 'Test Mode simulation'], ['cod', 'Cash on Delivery', 'Pay when you receive your order']]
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
  const panelCopy = element('p', 'panel-copy', mockMode
    ? 'MockAPI Test Mode. Fictional card only; no real payment is made.'
    : 'Enter your card details securely in Razorpay when you pay.');
  panel.append(panelHeading, panelCopy);
  const cardForm = element('fieldset', 'card-form');
  cardForm.append(element('legend', 'card-legend', 'Test Mode card details'));
  const cardInputs = {};
  [
    ['number', 'Card number', 19, 'numeric'],
    ['name', 'Cardholder name', 40, 'text'],
    ['expiry', 'Expiry', 5, 'numeric'],
    ['cvv', 'CVV', 3, 'numeric'],
  ].forEach(([name, labelText, maxLength, inputMode]) => {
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
  const fillTestCard = button('use-test-card', 'Use test card');
  const cardError = element('p', 'card-error');
  cardError.id = `payment-card-error-${sequence}`;
  cardError.setAttribute('role', 'status');
  Object.values(cardInputs).forEach((input) => input.setAttribute('aria-describedby', cardError.id));
  cardForm.append(fillTestCard, cardError);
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
  qrImage.width = 220; qrImage.height = 220;
  qrImage.alt = 'Fictional non-payable UPI demonstration QR code';
  const qrStatus = element('p', 'qr-status');
  qrStatus.setAttribute('role', 'status');
  const retryQr = button('qr-retry', 'Retry QR');
  qrPanel.append(qrImage, qrStatus, retryQr);
  const outcomeLabel = element('label', 'simulation-label', 'Test Mode outcome');
  const outcome = element('select', 'simulation-outcome');
  outcome.id = `upi-outcome-${sequence}`; outcomeLabel.htmlFor = outcome.id;
  ['success', 'failure', 'timeout'].forEach((value) => {
    const option = doc.createElement('option');
    option.value = value;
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
  contactCheck.id = `cod-contact-check-${sequence}`;
  contactLabel.htmlFor = contactCheck.id;
  ['pass', 'fail'].forEach((value) => {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = value === 'pass' ? 'Pass' : 'Fail';
    contactCheck.append(option);
  });
  codPanel.append(contactLabel, contactCheck);
  panel.append(codPanel);
  const status = element('p', 'status');
  status.id = `payment-status-${sequence}`;
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.tabIndex = -1;
  const issues = element('ul', 'issues');
  const checkStatus = button('check-status', 'Check payment status');
  const acceptance = element('label', 'acceptance');
  const accept = element('input', 'accept');
  accept.type = 'checkbox';
  const acceptanceText = element('span', 'acceptance-text');
  acceptance.append(accept, acceptanceText);
  const actions = element('div', 'actions');
  const back = element('a', 'back', 'Back to Checkout');
  back.classList.add('ds-button', 'ds-button-outline');
  back.hidden = route.status !== 'selected';
  if (route.status === 'selected') back.href = buildCommerceUrl('checkout', route.source);
  const pay = button('pay', 'Pay', true);
  const continueOrder = button('continue-order', 'Continue to Order Confirmation', true);
  pay.setAttribute('aria-describedby', status.id);
  continueOrder.setAttribute('aria-describedby', status.id);
  actions.append(back, pay, continueOrder);
  actions.style.display = 'grid';
  actions.style.gridTemplateColumns = 'minmax(0, 1fr) minmax(0, 1fr)';
  back.style.justifySelf = 'start';
  pay.style.justifySelf = 'end';
  back.style.marginRight = 'auto';
  const notice = element('p', 'notice', 'Test mode. No real money is charged.');
  const actionArea = element('div', 'action-area');
  actionArea.append(actions, notice);
  const replacementApproval = element('label', 'acceptance');
  const approveReplacement = element('input', 'replace-accept');
  approveReplacement.type = 'checkbox';
  replacementApproval.append(approveReplacement, element(
    'span',
    'acceptance-text',
    'A previous payment could still complete. I want to pay for my updated cart.',
  ));
  content.append(heading, description, group, panel, status, issues);
  content.append(
    acceptance,
    replacementApproval,
    checkStatus,
    actionArea,
  );
  block.replaceChildren(content);
  let connected = false;
  let off;
  let observer;
  let timer;
  let busy = false;
  let message = '';
  let method = 'card';
  let upiOption = 'qr';
  let idTouched = false;
  let cardTouched = false;
  let qrLoading = false;
  let qrFailed = false;
  let launchId = 0;
  let modalOpen = false;
  let needsCheck = false;
  let replacementQuoteId = null;
  let reviewedQuoteId = null;
  let confirmationRequired = false;
  let lastSnapshot;
  let lastDebugRender;
  let render;
  let hide;
  const intents = new Map();
  function validTestCard() {
    return cardInputs.number.value.replaceAll(' ', '') === '4242424242424242'
      && cardInputs.name.value === 'TEST USER'
      && cardInputs.expiry.value === '12/30'
      && cardInputs.cvv.value === '123';
  }
  function debug(event, details = {}) {
    console.warn('[Payment Debug]', event, details);
  }
  function operationId(key) {
    if (!intents.has(key)) intents.set(key, win.crypto.randomUUID());
    return intents.get(key);
  }
  function currentAttempt(snapshot) {
    return snapshot.appState.payment.attempts[snapshot.payment?.currentCartAttemptId] ?? null;
  }
  function statusAttempt(snapshot) {
    const records = Object.values(snapshot.appState.payment.attempts);
    const unresolved = (record) => (['card-simulated', 'upi-simulated', 'cod-simulated'].includes(record.kind)
      ? record.reconciliationRequired || ['Pending', 'Processing'].includes(record.status)
      : record.reconciliationRequired || (!record.paymentVerified && !record.retryAllowed));
    return records.find((record) => record.checkoutId === snapshot.appState.payment.activeCheckoutId
      && unresolved(record))
      ?? ((snapshot.payment?.paymentBlocked || snapshot.payment?.otherSourceUnresolved)
        ? records.find(unresolved) : null);
  }
  function quoteMatches(snapshot) {
    const { payment } = snapshot.appState;
    return selectPaymentReview(
      payment.quote,
      snapshot.order,
      route.source,
      payment.activeCheckoutId,
      Date.now(),
    ).matches;
  }
  async function run(action) {
    if (busy || !connected) {
      debug('Action early return', { busy, connected });
      return;
    }
    debug('Action start; clearing previous feedback');
    busy = true; message = ''; render(context.getSnapshot());
    debug('Initial action render completed');
    try { await action(); } catch (error) {
      debug('Action caught exception', {
        code: typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code)
          ? error.code : 'UNCLASSIFIED',
        typeError: error instanceof TypeError,
        connected,
      });
      const actionLabel = method === 'cod' ? 'Place Order' : 'Pay';
      const messages = {
        FX_REFRESH_FAILED: `Exchange rates are unavailable. Try ${actionLabel} again in a moment.`,
        REVIEW_REQUIRED: `Prices changed. Check the updated total and try ${actionLabel} again.`,
        QUOTE_EXPIRED: `Your payment total expired. Click ${actionLabel} to check the latest total.`,
        CHECKOUT_INVALID: 'Review the highlighted checkout details before paying.',
        MERCHANDISE_UNAVAILABLE: 'An item is unavailable. Return to Cart to review it.',
        COUPON_INVALID: 'Your coupon could not be verified. Return to Cart to review it.',
        PAYMENT_BLOCKED: 'Check the status of your earlier payment before trying again.',
        REPLACEMENT_BLOCKED: 'Your earlier payment needs a status check before you can continue.',
        CART_UNCHANGED: 'This cart already has a payment. Check its status before trying again.',
        RECOVERY_REQUIRED: 'A payment request has an unknown outcome. Check payment status before retrying.',
        INVALID_DATA: 'Payment details could not be verified. Reload this page and try again.',
      };
      message = Object.entries(messages).find(([code]) => code === error.code)?.[1]
        ?? 'The payment service is unavailable. Try again shortly. Your cart and details are saved.';
    } finally {
      debug('Action finished', { connected, hasFeedback: !!message });
      busy = false;
      if (connected) render(context.getSnapshot());
    }
  }
  render = (snapshot) => {
    if (!connected || !block.isConnected) {
      debug('Render early return', { connected, blockConnected: block.isConnected });
      return;
    }
    lastSnapshot = snapshot;
    const { appState, paymentEntry, payment } = snapshot;
    if (modalOpen && payment?.paymentBlocked) {
      launchId += 1;
      modalOpen = false;
      adapter?.close();
    }
    const attempt = currentAttempt(snapshot);
    const completedCheckout = !appState.payment.activeCheckoutId
      ? Object.values(appState.payment.checkouts).filter((entry) => entry.lifecycle === 'completed'
        && (entry.completedOrder?.source === route.source
          || entry.attemptIds.some((id) => appState.payment.attempts[id]?.source === route.source)))
        .sort((first, second) => (second.completedAt ?? 0) - (first.completedAt ?? 0))[0] ?? null
      : null;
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
    const reviewed = ready && !!appState.payment.review && quoteMatches(snapshot);
    const accepted = reviewed && appState.payment.review?.accepted;
    const canReplace = reviewed && payment?.activeCheckout?.replacementAvailable && !attempt;
    if (replacementQuoteId !== appState.payment.quote?.quoteId) {
      approveReplacement.checked = false;
      replacementQuoteId = appState.payment.quote?.quoteId;
    }
    replacementApproval.hidden = !canReplace;
    approveReplacement.disabled = busy || modalOpen;
    const amount = snapshot.order?.display?.total;
    const formatted = amount ? currency.formatMoney(amount, doc.documentElement.lang || undefined) : '--';
    const cod = attempt?.kind === 'cod-simulated';
    const simulatedCard = attempt?.kind === 'card-simulated';
    const simulatedUpi = attempt?.kind === 'upi-simulated';
    const simulated = cod || simulatedCard || simulatedUpi;
    const successful = attempt?.status === 'Successful'
      && attempt.successfulAttemptId === attempt.attemptId
      && (simulated || (attempt.paymentVerified && attempt.providerOrderStatus === 'paid'));
    block.dataset.paymentState = attempt?.status ?? 'unbound';
    content.setAttribute('aria-busy', String(busy));
    radios.forEach((radio) => { radio.disabled = busy || modalOpen; });
    const methodNames = { card: 'Card payment', upi: 'UPI', cod: 'Cash on Delivery' };
    panelHeading.textContent = methodNames[method];
    if (method === 'card' && mockMode) {
      panelCopy.textContent = 'MockAPI Test Mode. Fictional card only; no real payment is made.';
    } else if (method === 'card') {
      panelCopy.textContent = 'Enter your card details securely in Razorpay when you pay.';
    } else if (method === 'upi') {
      panelCopy.textContent = 'Test Mode only. No money is transferred. UPI ID checks format only, not bank ownership.';
    } else {
      panelCopy.textContent = 'Payment will be collected upon delivery. The contact check is simulated; no SMS is sent and mobile ownership is not verified.';
    }
    upiPanel.hidden = method !== 'upi';
    codPanel.hidden = method !== 'cod';
    cardForm.hidden = method !== 'card' || !mockMode;
    outcomeLabel.hidden = !['card', 'upi'].includes(method) || !mockMode;
    outcome.hidden = !['card', 'upi'].includes(method) || !mockMode;
    Object.values(cardInputs).forEach((input) => { input.disabled = busy || modalOpen; });
    fillTestCard.disabled = busy || modalOpen;
    const cardValid = validTestCard();
    Object.values(cardInputs).forEach((input) => {
      input.setAttribute('aria-invalid', String(cardTouched && !cardValid));
    });
    cardError.textContent = cardTouched && !cardValid
      ? 'Use the approved fictional Test Mode card details.' : '';
    contactCheck.disabled = busy || modalOpen;
    idPanel.hidden = upiOption !== 'id';
    qrPanel.hidden = upiOption !== 'qr';
    const validId = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9]{1,31}$/.test(upiId.value);
    idError.textContent = idTouched && !validId ? 'Enter a UPI ID in name@handle format, for example demo@poc.' : '';
    upiId.setAttribute('aria-invalid', String(idTouched && !validId));
    upiId.disabled = busy || modalOpen;
    outcome.disabled = busy || modalOpen;
    optionInputs.forEach((input) => { input.disabled = busy || modalOpen; });
    const image = appState.payment.upiQr;
    if (image && qrImage.getAttribute('src') !== image) qrImage.src = image;
    qrImage.hidden = !image || qrFailed;
    if (qrLoading) qrStatus.textContent = 'Loading QR code...';
    else if (qrFailed) qrStatus.textContent = 'QR code is unavailable. Try again or enter a UPI ID.';
    else qrStatus.textContent = image ? 'Demo QR only. Not payable.' : 'QR is available for INR only.';
    retryQr.hidden = !qrFailed;
    retryQr.disabled = busy || modalOpen;
    acceptance.hidden = !reviewed || !confirmationRequired
      || successful || !!canReplace;
    accept.disabled = busy || modalOpen || !reviewed;
    accept.checked = !!accepted;
    acceptanceText.textContent = `I have reviewed the total of ${formatted}.`;
    const command = method === 'cod' ? 'Place Order' : `Pay ${formatted}`;
    pay.textContent = busy ? 'Processing...' : command;
    continueOrder.hidden = !successful && !completedCheckout?.completedOrder;
    continueOrder.disabled = busy || modalOpen || !validRoute;
    pay.hidden = successful || !!completedCheckout;
    const canOpen = !attempt || (!needsCheck && !attempt.paymentVerified
      && ((attempt.status === 'Pending' && !attempt.reconciliationRequired) || attempt.retryAllowed)
      && samePaymentMoney(attempt.money, amount));
    const attemptMethod = {
      'razorpay-test': 'card',
      'card-simulated': 'card',
      'upi-simulated': 'upi',
      'cod-simulated': 'cod',
    }[attempt?.kind];
    const wrongMethod = attempt && method !== attemptMethod;
    pay.disabled = busy || modalOpen || !validRoute || wrongMethod
      || (method === 'card' && mockMode && !cardValid)
      || (method === 'upi' && (amount?.currency !== 'INR'
        || (upiOption === 'id' ? !validId : !image || qrFailed)))
      || !appState.cart.length || !canOpen || successful || payment?.paymentBlocked
      || payment?.otherSourceUnresolved
      || payment?.recoveryRequired || appState.payment.operation.status === 'pending'
      || (canReplace && !approveReplacement.checked)
      || (!canReplace && reviewed && confirmationRequired && !accepted);
    const pendingAttempt = statusAttempt(snapshot);
    checkStatus.hidden = !needsCheck && !pendingAttempt && !payment?.recoveryRequired
      && !payment?.paymentBlocked && !payment?.otherSourceUnresolved;
    checkStatus.disabled = busy || modalOpen || !validRoute
      || pendingAttempt?.nextReconciliationAt > Date.now();
    let feedback = message;
    if (!validRoute) {
      feedback = 'Payment requires valid authoring and matching catalogue source metadata.';
    } else if (!snapshot.order?.cart.lines.length) feedback = 'Your cart is empty. Return to Cart to add products.';
    else if (!ready) {
      feedback ||= paymentEntry?.status === 'loading'
        ? 'Checking your saved checkout details...'
        : 'Checkout details could not be verified. Return to Checkout to review or save your details.';
    } else if (successful) {
      feedback = message || (simulated
        ? simulatedCard
          ? 'Card Test Mode simulation successful. No payment was verified or transferred.'
          : 'UPI simulation successful. No money was transferred. Your cart and checkout details are saved.'
        : 'Payment verified. Your cart and checkout details have been preserved.');
      if (cod) feedback = 'Order accepted. Payment due on delivery.';
    } else if (completedCheckout) {
      feedback = completedCheckout.completedOrder
        ? 'Order completed. Continue to view your confirmation.'
        : 'Order completed, but its historical details are unavailable. Your cart has been preserved.';
    } else if (!feedback && attempt) {
      feedback = simulated ? `${simulatedCard ? 'Card Test Mode' : cod ? 'Cash on Delivery' : 'UPI simulation'}: ${attempt.status}. ${attempt.retryAllowed
        ? `You can try ${method === 'cod' ? 'Place Order' : 'Pay'} again. Your cart and details are saved.`
        : 'Your cart and details are saved.'}`
        : `${attempt.status}. ${attempt.status === 'Processing'
          ? 'Waiting for backend verification.' : 'Check payment status before retrying an unresolved payment.'}`;
      if (cod) feedback = 'Simulated contact check failed. Try Place Order again. Your cart and details are saved.';
    }
    if (method === 'upi' && amount?.currency !== 'INR') feedback = 'UPI simulation is available for INR only. Choose Card or return to change currency.';
    else if (wrongMethod && !successful) {
      feedback = `Continue with ${methodNames[attemptMethod]} for this checkout.`;
    }
    if (payment?.otherSourceUnresolved) feedback = 'An unresolved payment from another catalogue must be reviewed before paying.';
    if (payment?.recoveryRequired) feedback = 'A previous request has an unknown outcome. Check payment status before taking another payment action.';
    if (payment?.manualReviewRequired) feedback = 'A previous payment needs review. Please contact the store before paying again.';
    else if (payment?.paymentBlocked) feedback = 'Please check the status of your previous payment before paying again.';
    status.textContent = feedback;
    const debugRender = JSON.stringify({
      busy,
      modalOpen,
      validRoute,
      ready: !!ready,
      reviewed: !!reviewed,
      accepted: !!accepted,
      confirmationRequired,
      replacementAvailable: !!payment?.activeCheckout?.replacementAvailable,
      boundAttempt: !!attempt,
      replacementVisible: !replacementApproval.hidden,
      acceptanceVisible: !acceptance.hidden,
      payDisabled: !!pay.disabled,
      canOpen: !!canOpen,
      needsCheck,
      paymentBlocked: !!payment?.paymentBlocked,
      recoveryRequired: !!payment?.recoveryRequired,
      otherSourceUnresolved: !!payment?.otherSourceUnresolved,
      hasFeedback: !!feedback,
      localFeedbackOverridden: !!message && feedback !== message,
    });
    if (debugRender !== lastDebugRender) {
      lastDebugRender = debugRender;
      debug('Render eligibility and feedback', JSON.parse(debugRender));
    }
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
          reasons.push(role === 'billing' && !appState.checkoutDetails.billingSameAsDelivery
            ? 'Review Billing Address below.' : `Review ${label} in Checkout.`);
        }
      });
    }
    issues.replaceChildren(...reasons.map((reason) => element('li', 'issue', reason)));
  };
  const openWindow = async () => {
    debug('Razorpay launch: checkout refresh start');
    const checkoutId = context.getSnapshot().appState.payment.activeCheckoutId;
    await context.executePayment('getCheckout', { checkoutId });
    const snapshot = context.getSnapshot();
    const attempt = currentAttempt(snapshot);
    debug('Razorpay launch eligibility', {
      boundAttempt: !!attempt,
      checkoutReady: !!snapshot.paymentEntry.ready,
      quoteMatches: quoteMatches(snapshot),
      paymentBlocked: !!snapshot.payment.paymentBlocked,
      checkoutUnchanged: snapshot.appState.payment.activeCheckoutId === checkoutId,
      accepted: !!snapshot.appState.payment.review?.accepted,
    });
    if (!attempt || attempt.kind !== 'razorpay-test' || !snapshot.paymentEntry.ready || !quoteMatches(snapshot)
      || snapshot.payment.paymentBlocked
      || snapshot.appState.payment.activeCheckoutId !== checkoutId
      || !snapshot.appState.payment.review?.accepted) {
      debug('Razorpay launch stopped: review guard');
      throw new Error('Review required.');
    }
    launchId += 1;
    const token = launchId;
    const isCurrent = () => connected && block.isConnected && launchId === token
      && context.getSnapshot().payment.currentCartAttemptId === attempt.attemptId
      && !context.getSnapshot().payment.paymentBlocked
      && context.getSnapshot().appState.payment.activeCheckoutId === attempt.checkoutId;
    modalOpen = true;
    render(snapshot);
    try {
      debug('Razorpay adapter open start');
      await adapter.open({
        attempt,
        quote: snapshot.appState.payment.quote,
        isCurrent,
        onVerify: (input) => {
          if (!isCurrent()) { debug('Verify callback early return: stale launch'); return; }
          modalOpen = false; busy = false;
          run(async () => { await context.executePayment('verifyAttempt', input); })
            .finally(() => { if (connected) status.focus(); });
        },
        onDismiss: () => {
          if (!isCurrent()) { debug('Dismiss callback early return: stale launch'); return; }
          modalOpen = false; busy = false; needsCheck = true;
          run(async () => {
            await context.executePayment('cancelAttempt', { attemptId: attempt.attemptId });
            message = 'Payment window closed. Check payment status before retrying.';
          }).finally(() => { if (connected) checkStatus.focus(); });
        },
        onFailure: (text) => {
          if (!isCurrent()) { debug('Failure callback early return: stale launch'); return; }
          debug('Razorpay adapter failure callback');
          modalOpen = false; needsCheck = true; message = text;
          render(context.getSnapshot());
        },
      });
      debug('Razorpay adapter open completed');
    } catch (error) {
      debug('Razorpay adapter caught exception', {
        code: typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code)
          ? error.code : 'UNCLASSIFIED',
        typeError: error instanceof TypeError,
      });
      modalOpen = false;
      message = error.message;
    }
  };
  function loadQr() {
    if (busy || context.getSnapshot().order?.display?.total.currency !== 'INR'
      || (context.getSnapshot().appState.payment.upiQr && !qrFailed)) return;
    run(async () => {
      qrLoading = true; qrFailed = false;
      render(context.getSnapshot());
      try {
        await context.initializePayment();
        await context.executePayment('getUpiQr', {});
      } catch { qrFailed = true; } finally { qrLoading = false; }
    });
  }
  radios.forEach((radio) => radio.addEventListener('change', () => {
    method = radio.value;
    render(context.getSnapshot());
    if (method === 'upi' && upiOption === 'qr') loadQr();
  }));
  fillTestCard.addEventListener('click', () => {
    cardInputs.number.value = '4242 4242 4242 4242';
    cardInputs.name.value = 'TEST USER';
    cardInputs.expiry.value = '12/30';
    cardInputs.cvv.value = '123';
    cardTouched = true;
    render(context.getSnapshot());
  });
  Object.values(cardInputs).forEach((input) => {
    input.addEventListener('input', () => {
      cardTouched = true;
      render(context.getSnapshot());
    });
    input.addEventListener('blur', () => {
      cardTouched = true;
      render(context.getSnapshot());
    });
  });
  retryQr.addEventListener('click', loadQr);
  qrImage.addEventListener('error', () => {
    qrFailed = true;
    render(context.getSnapshot());
  });
  optionInputs.forEach((input) => input.addEventListener('change', () => {
    upiOption = input.value;
    render(context.getSnapshot());
    if (upiOption === 'qr') loadQr();
  }));
  upiId.addEventListener('input', () => { idTouched = true; render(context.getSnapshot()); });
  upiId.addEventListener('blur', () => { idTouched = true; render(context.getSnapshot()); });
  approveReplacement.addEventListener('change', () => render(context.getSnapshot()));
  accept.addEventListener('change', () => {
    if (accept.checked) {
      try {
        context.acceptPaymentReview(context.getSnapshot().appState.payment.quote.quoteId);
      } catch {
        debug('Acceptance caught exception: review no longer valid');
        message = 'The order changed. Review the current total again.';
      }
    } else context.invalidatePaymentReview();
    render(context.getSnapshot());
  });
  checkStatus.addEventListener('click', () => run(async () => {
    await context.initializePayment();
    const snapshot = context.getSnapshot();
    const record = statusAttempt(snapshot);
    if (record) {
      await context.executePayment(record.kind !== 'razorpay-test'
        ? 'getAttempt' : 'reconcileAttempt', { attemptId: record.attemptId });
    }
    await context.initializePayment();
    reviewedQuoteId = null;
    confirmationRequired = false;
    needsCheck = false;
    const refreshed = record && context.getSnapshot().appState.payment.attempts[record.attemptId];
    message = refreshed
      ? `Payment status: ${refreshed.status}. Your cart and details are saved.`
      : 'Payment status updated. Your cart and details are saved.';
  }));
  pay.addEventListener('click', () => {
    const actionLabel = method === 'cod' ? 'Place Order' : 'Pay';
    debug('Pay click received', {
      disabled: !!pay.disabled, cardSelected: method === 'card', busy, connected, modalOpen,
    });
    if (pay.disabled) {
      debug('Pay early return: initial eligibility');
      return;
    }
    run(async () => {
      let snapshot = context.getSnapshot();
      debug('Pay initial eligibility', {
        checkoutReady: !!snapshot.paymentEntry?.ready,
        hasCart: !!snapshot.appState.cart.length,
        quoteMatches: quoteMatches(snapshot),
        hasReview: !!snapshot.appState.payment.review,
        reviewedQuoteCurrent: reviewedQuoteId === snapshot.appState.payment.quote?.quoteId,
      });
      if (!quoteMatches(snapshot) || !snapshot.appState.payment.review
        || reviewedQuoteId !== snapshot.appState.payment.quote?.quoteId) {
        debug('Checkout review preparation start');
        const previousTotal = snapshot.order?.display?.total;
        const result = await context.preparePaymentReview();
        debug('Checkout review preparation result', {
          matches: result.matches, pricesChanged: result.pricesChanged,
        });
        snapshot = context.getSnapshot();
        reviewedQuoteId = snapshot.appState.payment.quote.quoteId;
        confirmationRequired ||= result.pricesChanged
          || !samePaymentMoney(previousTotal, snapshot.order?.display?.total);
        if (snapshot.payment.activeCheckout?.replacementAvailable && !currentAttempt(snapshot)) {
          debug('Pay early return: replacement confirmation required');
          message = 'Your updated cart needs a new checkout. Confirm below to continue.';
          return;
        }
        if (confirmationRequired) {
          debug('Pay early return: changed-total confirmation required');
          message = `Prices updated. Accept the new total below, then click ${actionLabel}.`;
          return;
        }
      }
      if (snapshot.payment.activeCheckout?.replacementAvailable && !currentAttempt(snapshot)) {
        if (!approveReplacement.checked) {
          debug('Pay early return: replacement not acknowledged');
          return;
        }
        debug('Acknowledged replacement continuation start');
        const { payment } = snapshot.appState;
        await context.replacePaymentCheckout({
          acknowledged: true,
          operationId: operationId(`replace:${payment.activeCheckoutId}:${payment.quote.quoteId}`),
        });
        reviewedQuoteId = context.getSnapshot().appState.payment.quote.quoteId;
        confirmationRequired = true;
        message = `Your updated cart is ready. Accept the total below, then click ${actionLabel}.`;
        debug('Pay early return: successor total acceptance required');
        return;
      }
      const { quote } = snapshot.appState.payment;
      if (confirmationRequired && !snapshot.appState.payment.review?.accepted) {
        debug('Pay early return: total not accepted');
        return;
      }
      debug('Payment review acceptance start');
      context.acceptPaymentReview(quote.quoteId);
      debug('Payment review accepted');
      const boundAttempt = currentAttempt(snapshot);
      if (method !== 'card' || mockMode) {
        const kind = method === 'cod' ? 'cod-simulated'
          : method === 'upi' ? 'upi-simulated' : 'card-simulated';
        if (method === 'upi' && quote.money.currency !== 'INR') {
          throw Object.assign(new Error(), { code: 'UPI_INR_REQUIRED' });
        }
        const priorAttempt = boundAttempt ?? snapshot.payment.attempts.find((record) => (
          record.checkoutId === snapshot.appState.payment.activeCheckoutId));
        if (priorAttempt && (priorAttempt.kind !== kind || !priorAttempt.retryAllowed
          || priorAttempt.reconciliationRequired)) {
          needsCheck = true;
          message = 'An earlier payment is unresolved or complete. Check payment status before continuing.';
          return;
        }
        const created = await context.executePayment('createAttempt', {
          kind,
          quoteId: quote.quoteId,
          expectedMoney: quote.money,
          ...(method === 'cod' ? { cod: { contactCheck: contactCheck.value } }
            : method === 'upi'
              ? { upi: { option: upiOption, id: upiOption === 'id' ? upiId.value : null, outcome: outcome.value } }
              : { card: { outcome: outcome.value } }),
        }, { operationId: operationId(`${method}:${quote.quoteId}:${priorAttempt?.attemptId ?? 'new'}`) });
        if (method !== 'upi' || created.status === 'Successful') {
          upiId.value = '';
          idTouched = false;
        }
        if (method === 'card' && created.status === 'Successful') {
          Object.values(cardInputs).forEach((input) => { input.value = ''; });
          cardTouched = false;
        }
        await context.executePayment('getCheckout', { checkoutId: snapshot.appState.payment.activeCheckoutId });
        return;
      }
      if (boundAttempt?.kind === 'razorpay-test' && boundAttempt.retryAllowed) {
        debug('Backend-approved bound retry start');
        await context.executePayment('resumeAttempt', {
          attemptId: boundAttempt.attemptId, quoteId: quote.quoteId, expectedMoney: quote.money,
        }, { operationId: operationId(`resume:${boundAttempt.attemptId}:${quote.quoteId}`) });
        await openWindow();
        debug('Pay return: bound retry handled');
        return;
      }
      if (!currentAttempt(snapshot)) {
        const retry = snapshot.payment.attempts.find((record) => record.kind === 'razorpay-test'
          && record.retryAllowed
          && record.checkoutId === snapshot.appState.payment.activeCheckoutId
          && samePaymentMoney(record.money, quote.money));
        if (retry) {
          debug('Backend-approved recovered retry start');
          await context.executePayment('resumeAttempt', {
            attemptId: retry.attemptId, quoteId: quote.quoteId, expectedMoney: quote.money,
          }, { operationId: operationId(`resume:${retry.attemptId}:${quote.quoteId}`) });
          await openWindow();
          debug('Pay return: recovered retry handled');
          return;
        }
        if (snapshot.payment.activeCheckout?.attemptIds.length) {
          debug('Pay early return: existing unresolved attempt');
          needsCheck = true;
          message = 'An earlier payment is unresolved. Check payment status before continuing.';
          return;
        }
        debug('Attempt creation eligibility passed');
        await context.executePayment(
          'createAttempt',
          { quoteId: quote.quoteId, expectedMoney: quote.money },
          { operationId: operationId(`create:${quote.quoteId}`) },
        );
        debug('Attempt creation completed');
      }
      await openWindow();
    });
  });
  continueOrder.addEventListener('click', () => run(async () => {
    const snapshot = context.getSnapshot();
    const completed = !snapshot.appState.payment.activeCheckoutId
      ? Object.values(snapshot.appState.payment.checkouts).filter((entry) => entry.lifecycle === 'completed'
        && entry.completedOrder?.source === route.source)
        .sort((first, second) => (second.completedAt ?? 0) - (first.completedAt ?? 0))[0] ?? null
      : null;
    if (completed?.completedOrder) {
      win.location.assign(buildOrderConfirmationUrl(route.source, completed.checkoutId));
      return;
    }
    const attempt = currentAttempt(snapshot);
    if (!attempt) throw Object.assign(new Error(), { code: 'PAYMENT_BLOCKED' });
    const checkout = await context.completePaymentOrder(attempt.checkoutId, attempt.attemptId);
    if (checkout.lifecycle !== 'completed') throw Object.assign(new Error(), { code: 'PAYMENT_BLOCKED' });
    if (!checkout.completedOrder) {
      message = 'Order completed, but its historical details are unavailable. Your cart has been preserved.';
      return;
    }
    win.location.assign(buildOrderConfirmationUrl(route.source, checkout.checkoutId));
  }));
  function disconnect() {
    if (!connected) { debug('Disconnect early return: already disconnected'); return; }
    debug('Payment disconnect', {
      busy, blockConnected: block.isConnected, contentPresent: block.contains(content),
    });
    connected = false; launchId += 1; modalOpen = false;
    context.invalidatePaymentReview();
    adapter?.close(); off?.(); observer?.disconnect(); clearInterval(timer);
    content.append(actionArea);
    win.removeEventListener('pagehide', hide);
  }
  hide = (event) => {
    debug('Payment pagehide', { persisted: !!event.persisted, busy });
    launchId += 1; modalOpen = false;
    needsCheck = !!currentAttempt(context.getSnapshot());
    adapter?.close();
    context.invalidatePaymentReview();
    if (!event.persisted) disconnect();
  };
  function connect() {
    if (connected) return;
    connected = true;
    off = context.subscribe(render);
    timer = setInterval(() => { if (lastSnapshot) render(context.getSnapshot()); }, 1000);
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    win.addEventListener('pagehide', hide);
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
