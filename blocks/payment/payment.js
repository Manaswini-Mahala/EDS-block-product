import getOrderContext, { resolveCommerceRoute } from '../../scripts/controllers/order-context.js';
import { buildCommerceUrl, buildOrderConfirmationUrl } from '../../scripts/utils/product-navigation.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import { getState } from '../../scripts/state/app-state.js';
import { APPLICATION_EVENTS } from '../../scripts/events/application-events.js';
import getProtectedNavigation from '../../scripts/controllers/protected-navigation.js';
import {
  FICTIONAL_CARD_DETAILS as fictionalCard, FICTIONAL_CARD_INSTRUCTIONS,
  DEMO_UPI_ID_PATTERN as upiPattern, DEMO_UPI_ID_MAX_LENGTH,
  DEMO_UPI_ID_PLACEHOLDER, DEMO_UPI_ID_ERROR,
} from '../../scripts/constants/payment-constants.js';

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
  const access = getProtectedNavigation(doc);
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
  function icon(name) {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.classList.add('payment-icon');
    node.setAttribute('viewBox', '0 0 24 24');
    node.setAttribute('fill', 'none');
    node.setAttribute('stroke', 'currentColor');
    node.setAttribute('stroke-width', '1.8');
    node.setAttribute('stroke-linecap', 'round');
    node.setAttribute('stroke-linejoin', 'round');
    node.setAttribute('aria-hidden', 'true');
    node.setAttribute('focusable', 'false');
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', {
      card: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM2 10h20M6 15h2',
      upi: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM10 5h4M11 19h2M9 11l2 2 4-4',
      cod: 'M1 4h13v13H1ZM14 9h5l4 4v4h-9M7 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM21 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
      settings: 'M4 7h16M4 17h16M8 4v6M16 14v6',
      error: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7v6M12 17h.01',
      warning: 'M12 3 2 21h20ZM12 10v4M12 18h.01',
      info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6M12 7h.01',
      processing: 'M22 12a10 10 0 1 1-10-10',
    }[name]);
    node.append(path);
    return node;
  }
  function simulationOptions(name, options) {
    const fieldset = element('fieldset', name);
    fieldset.append(element('legend', 'simulation-label', 'Simulated payment outcome'));
    options.forEach(([value, labelText], index) => {
      const label = element('label', 'simulation-option');
      const input = element('input', 'radio');
      input.type = 'radio'; input.name = `${name}-${sequence}`; input.value = value;
      input.checked = index === 0;
      label.append(input, doc.createTextNode(labelText));
      fieldset.append(label);
    });
    return fieldset;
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
  [['card', 'Credit / Debit Card', 'Pay using credit or debit card.'],
    ['upi', 'UPI', 'Pay using UPI ID or QR code.'], ['cod', 'Cash on Delivery', 'Pay when you receive your order.']]
    .forEach(([value, name, detail]) => {
      const label = element('label', 'method');
      const input = element('input', 'radio');
      input.type = 'radio'; input.name = `payment-method-${sequence}`; input.value = value;
      input.checked = value === 'card';
      const copy = element('span', 'method-copy');
      copy.append(element('strong', 'method-name', name), element('span', 'method-detail', detail));
      label.append(input, icon(value), copy); group.append(label); radios.push(input);
    });

  const panel = element('div', 'panel');
  const panelHeading = element('h3', 'panel-heading', 'Card payment');
  const panelCopy = element('p', 'panel-copy');
  panel.append(panelHeading, panelCopy);
  const cardForm = element('fieldset', 'card-form');
  cardForm.append(element('legend', 'card-legend', 'Card details'));
  const cardInputs = {};
  const cardErrors = {};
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
      const error = element('p', 'card-error');
      error.id = `${input.id}-error`;
      error.setAttribute('role', 'status');
      input.setAttribute('aria-describedby', error.id);
      const field = element('div', 'card-field');
      field.append(label, error);
      cardForm.append(field);
      cardInputs[name] = input;
      cardErrors[name] = error;
    });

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
  upiId.id = `upi-id-${sequence}`; upiId.type = 'text'; upiId.maxLength = DEMO_UPI_ID_MAX_LENGTH;
  upiId.autocomplete = 'off'; upiId.spellcheck = false; upiId.placeholder = DEMO_UPI_ID_PLACEHOLDER;
  idLabel.htmlFor = upiId.id;
  const idError = element('p', 'upi-error');
  idError.id = `upi-error-${sequence}`;
  idError.setAttribute('role', 'status');
  upiId.setAttribute('aria-describedby', idError.id);
  idPanel.append(idLabel, upiId, idError);
  const qrPanel = element('div', 'qr-panel');
  const qrImage = element('img', 'qr');
  qrImage.width = 220; qrImage.height = 220; qrImage.alt = 'Fictional non-payable UPI demonstration QR code';
  const qrStatus = element('p', 'qr-status');
  qrStatus.setAttribute('role', 'status');
  const retryQr = button('qr-retry', 'Retry QR');
  qrPanel.append(qrImage, qrStatus, retryQr);
  const outcome = simulationOptions('simulation-outcome', [
    ['success', 'Success'], ['failure', 'Failure'], ['timeout', 'Timeout'],
  ]);
  upiPanel.append(upiOptions, idPanel, qrPanel);
  panel.append(upiPanel, cardForm);

  const codPanel = element('div', 'cod');
  const codVerification = element('fieldset', 'cod-verification');
  codVerification.append(element('legend', 'cod-legend', 'Verify registered mobile'));
  const codMobile = element('p', 'cod-mobile');
  const otpLabel = element('label', 'cod-label', 'Six-digit verification code');
  const otpInput = element('input', 'cod-input');
  otpInput.id = `payment-cod-otp-${sequence}`; otpInput.type = 'text';
  otpInput.maxLength = 6; otpInput.inputMode = 'numeric'; otpInput.autocomplete = 'one-time-code';
  otpInput.setAttribute('pattern', '[0-9]{6}'); otpInput.spellcheck = false;
  otpLabel.htmlFor = otpInput.id; otpLabel.append(otpInput);
  const otpSend = button('cod-send', 'Send OTP');
  const otpVerify = button('cod-verify', 'Verify OTP', true);
  const otpResend = button('cod-resend', 'Resend OTP');
  const otpActions = element('div', 'cod-actions'); otpActions.append(otpSend, otpVerify, otpResend);
  const otpStatus = element('p', 'cod-status'); otpStatus.setAttribute('role', 'status');
  const otpTiming = element('p', 'cod-timing');
  otpStatus.id = `payment-cod-status-${sequence}`;
  otpTiming.id = `payment-cod-timing-${sequence}`;
  otpInput.setAttribute('aria-describedby', `${otpStatus.id} ${otpTiming.id}`);
  const profileLink = element('a', 'cod-profile', 'Add a mobile number in My Profile');
  profileLink.href = '/account/profile';
  codVerification.append(
    codMobile,
    otpLabel,
    otpActions,
    otpStatus,
    otpTiming,
    profileLink,
    element('p', 'cod-notice', 'Simulated OTP only. Retrieve it from the protected synthetic-demo inbox. No SMS is sent.'),
  );
  panel.append(codVerification);
  const contactCheck = simulationOptions('simulation-outcome-cod', [
    ['pass', 'Success (contact check passes)'], ['fail', 'Failure (contact check fails)'],
  ]);
  contactCheck.classList.add('payment-cod-contact-check');
  codPanel.append(contactCheck);
  const simulation = element('details', 'simulation');
  const simulationSummary = element('summary', 'simulation-summary');
  simulationSummary.append(icon('settings'), doc.createTextNode('Payment Simulation Controls'));
  simulation.append(
    simulationSummary,
    element('p', 'simulation-description', 'Configure the outcome for demonstration and testing.'),
    outcome,
    codPanel,
  );

  const status = element('p', 'status');
  status.id = `payment-status-${sequence}`;
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.tabIndex = -1;
  status.setAttribute('aria-atomic', 'true');
  const statusIcon = element('span', 'status-icon');
  statusIcon.setAttribute('aria-hidden', 'true');
  const statusText = element('span', 'status-text');
  status.append(statusIcon, statusText);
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
  const notice = element('p', 'notice', 'Demonstration only. Use fictional payment information. No real payment will be processed.');
  const actionArea = element('div', 'action-area');
  actionArea.append(actions);
  content.append(heading, description, group, panel, notice, simulation);
  content.append(status, issues, actionArea);
  block.replaceChildren(content);

  let connected = false;
  let generation = 0;
  let off;
  let observer;
  let busy = false;
  let message = '';
  let messageTone = 'info';
  let method = 'card';
  let upiOption = 'qr';
  const reviewedFields = new Set();
  let qrLoading = false;
  let qrFailed = false;
  let render;
  let hide;
  let codTimer;
  let otpChallenge = null;

  function paymentFieldErrors() {
    if (method === 'card') {
      return Object.fromEntries(Object.entries(cardInputs).filter(([name, input]) => (
        (name === 'number' ? input.value.replaceAll(' ', '') : input.value)
          !== fictionalCard[name][0]
      )).map(([name]) => [name, fictionalCard[name][1]]));
    }
    return method === 'upi' && upiOption === 'id' && !upiPattern.test(upiId.value)
      ? { upiId: DEMO_UPI_ID_ERROR } : {};
  }
  function renderFieldError(name, input, error, errors) {
    const text = reviewedFields.has(name) ? errors[name] ?? '' : '';
    input.setAttribute('aria-invalid', String(!!text));
    error.textContent = text;
    error.hidden = !text;
  }
  function validatePaymentFields() {
    const inputs = method === 'card' ? cardInputs : {};
    if (method === 'upi' && upiOption === 'id') inputs.upiId = upiId;
    Object.keys(inputs).forEach((name) => reviewedFields.add(name));
    const errors = paymentFieldErrors();
    render(context.getSnapshot());
    const first = Object.keys(errors)[0];
    if (!first) return true;
    if (busy) { busy = false; render(context.getSnapshot()); }
    inputs[first].focus();
    return false;
  }
  function isCurrent(current) {
    return connected && current === generation && block.isConnected && block.contains(content);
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
      PAYMENT_BUSY: 'Another payment operation is active. Check its result before trying another option.',
      RECOVERY_INVALID: 'The saved payment reference could not be verified. No new payment was submitted.',
      RECOVERY_REPLACED: 'A newer payment reference is saved. Click Pay again to check it.',
      RECOVERY_RETAINED: 'The saved payment reference could not be cleared. Check its status again before retrying.',
      RECOVERY_STORAGE_REQUIRED: 'Enable local storage to save a recovery reference before paying. No new payment was submitted.',
      PAYMENT_UNRESOLVED: 'An unresolved payment blocks another payment for this catalogue. Check Payment; do not pay again.',
      INVALID_SESSION: 'Your session needs verification. Sign in to check the saved payment; do not pay again.',
      AUTHENTICATION_REQUIRED: 'Verify your session before continuing. No new payment was submitted.',
      PAYMENT_PROVIDER_UNAVAILABLE: 'The simulated provider is unavailable. No new payment was admitted.',
      COD_PROFILE_MOBILE_REQUIRED: 'Add a registered mobile number in My Profile.',
      COD_VERIFICATION_REQUIRED: 'Verify your registered mobile for this checkout before placing a COD order.',
      COD_VERIFICATION_UNAVAILABLE: 'Simulated mobile verification is unavailable.',
      COD_RESEND_COOLDOWN: 'Wait for the resend cooldown before requesting another OTP.',
      COD_ISSUANCE_LIMIT: 'Too many OTP requests. Try again later.',
      COD_CODE_INVALID: 'Incorrect OTP. Check the code in the protected demo inbox.',
      COD_CODE_EXPIRED: 'The OTP expired. Request another code.',
      COD_ATTEMPT_LIMIT: 'Three incorrect attempts. Request another code after the cooldown.',
      COD_CHALLENGE_NOT_FOUND: 'This verification is no longer valid. Request another code.',
      COD_VERIFICATION_USED: 'This verification was already used. Check your payment outcome.',
      COD_PROFILE_UNAVAILABLE: 'Registered mobile information is unavailable. Retry the lookup.',
    };
    return messages[error?.code] ?? (error?.uncertain
      ? 'The result could not be confirmed. Your details are saved; click Pay again to check the submission.'
      : 'The payment service is unavailable. Your cart and details are saved. Try again shortly.');
  }
  function billingNeedsValidation(snapshot) {
    return snapshot.paymentEntry?.verified
      && !snapshot.appState.checkoutDetails.billingSameAsDelivery
      && Object.keys(snapshot.paymentEntry.details.errors.billing).length > 0;
  }
  async function run(action) {
    const current = generation;
    if (busy || !isCurrent(current)) return;
    busy = true; message = ''; messageTone = 'info'; render(context.getSnapshot());
    try {
      await action(current);
    } catch (error) {
      if (!isCurrent(current)) return;
      message = error?.code === 'CHECKOUT_INVALID' && billingNeedsValidation(context.getSnapshot())
        ? '' : paymentError(error);
      messageTone = error?.uncertain || error?.code === 'ORDER_CHANGED' ? 'warning' : 'error';
    } finally {
      if (isCurrent(current)) {
        busy = false;
        render(context.getSnapshot());
      }
    }
  }
  function success(result, current) {
    if (!isCurrent(current) || result.recovery === 'superseded') return;
    const { order } = result;
    if (!order) throw new Error('Order snapshot unavailable.');
    message = result.cart === 'pending' || result.recovery === 'retained'
      ? 'Your order is confirmed. Saved-cart or recovery cleanup is pending; do not pay again.'
      : 'Your order is confirmed.';
    messageTone = result.cart === 'pending' ? 'warning' : 'info';
    if (method === 'upi') { upiId.value = ''; reviewedFields.delete('upiId'); }
    if (method === 'card') {
      Object.values(cardInputs).forEach((input) => { input.value = ''; });
      Object.keys(cardInputs).forEach((name) => reviewedFields.delete(name));
    }
    if (isCurrent(current)) {
      win.location.assign(buildOrderConfirmationUrl(route.source, order.orderId));
    }
  }
  render = (snapshot) => {
    if (!isCurrent(generation)) return;
    const { appState, paymentEntry, payment } = snapshot;
    const validRoute = authoringValid && route.status === 'selected' && route.step === 'payment';
    const ready = validRoute && paymentEntry?.ready;
    const billingEditing = validRoute && billingNeedsValidation(snapshot);
    const recovering = validRoute && !!snapshot.paymentRecovery?.ticket;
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
    const fieldErrors = paymentFieldErrors();
    const { upiQr } = appState.payment;
    panelHeading.textContent = {
      card: 'Card payment', upi: 'UPI', cod: 'Cash on Delivery',
    }[method];
    if (method === 'card') {
      panelCopy.textContent = FICTIONAL_CARD_INSTRUCTIONS;
    } else if (method === 'upi') {
      panelCopy.textContent = 'Choose a UPI ID or a fictional, non-payable QR code.';
    } else {
      panelCopy.textContent = 'Payment is due on delivery.';
    }
    upiPanel.hidden = method !== 'upi';
    codPanel.hidden = method !== 'cod';
    codVerification.hidden = method !== 'cod';
    const cod = payment?.codVerification;
    const expired = !!cod?.expiresAt && Date.now() >= cod.expiresAt;
    const codVerified = cod?.status === 'verified' && !expired
      && cod.intent === context.codIntentIdentity();
    const challenge = cod?.challengeId ?? null;
    if (challenge !== otpChallenge || codVerified) { otpInput.value = ''; otpChallenge = challenge; }
    codMobile.textContent = cod?.maskedMobile ? `Registered mobile: ${cod.maskedMobile}` : '';
    profileLink.hidden = cod?.status !== 'missing' && cod?.errorCode !== 'COD_PROFILE_MOBILE_REQUIRED';
    otpSend.hidden = !!challenge || !profileLink.hidden;
    otpSend.textContent = cod?.status === 'error' && !cod.maskedMobile ? 'Retry mobile lookup' : 'Send OTP';
    otpSend.disabled = busy || !ready || recovering || cod?.status === 'loading';
    otpVerify.hidden = !challenge || codVerified;
    otpVerify.disabled = busy || !ready || recovering || expired || codVerified
      || cod?.errorCode === 'COD_ATTEMPT_LIMIT' || !/^[0-9]{6}$/.test(otpInput.value);
    otpResend.hidden = !challenge;
    otpResend.disabled = busy || !ready || recovering || codVerified
      || Date.now() < (cod?.resendAt ?? Infinity);
    otpInput.disabled = busy || !ready || recovering || !challenge || expired || codVerified
      || cod?.errorCode === 'COD_ATTEMPT_LIMIT';
    otpInput.setAttribute('aria-invalid', String(['COD_CODE_INVALID', 'COD_ATTEMPT_LIMIT'].includes(cod?.errorCode)));
    if (expired) otpStatus.textContent = 'OTP expired. Resend to continue.';
    else if (codVerified) otpStatus.textContent = 'Registered mobile verified for this checkout.';
    else if (cod?.errorCode) otpStatus.textContent = paymentError({ code: cod.errorCode });
    else if (cod?.status === 'loading') otpStatus.textContent = 'Loading registered mobile...';
    else if (cod?.status === 'pending') {
      otpStatus.textContent = 'OTP sent. Retrieve the simulated code from the protected inbox.';
    } else if (cod?.status === 'missing') otpStatus.textContent = 'A registered profile mobile is required.';
    else if (cod?.status === 'verifying') otpStatus.textContent = 'Verifying OTP...';
    else if (cod?.status === 'sending') otpStatus.textContent = 'Sending simulated OTP...';
    else otpStatus.textContent = '';
    otpTiming.textContent = challenge && !expired && !codVerified
      ? `Expires in ${Math.ceil((cod.expiresAt - Date.now()) / 1000)} seconds. Resend available in ${Math.max(0, Math.ceil((cod.resendAt - Date.now()) / 1000))} seconds.` : '';
    cardForm.hidden = method !== 'card';
    outcome.hidden = !['card', 'upi'].includes(method);
    group.disabled = busy;
    Object.values(cardInputs).forEach((input) => { input.disabled = busy; });
    Object.entries(cardInputs).forEach(([name, input]) => {
      renderFieldError(name, input, cardErrors[name], fieldErrors);
    });
    contactCheck.disabled = busy;
    idPanel.hidden = upiOption !== 'id'; qrPanel.hidden = upiOption !== 'qr';
    renderFieldError('upiId', upiId, idError, fieldErrors);
    upiId.disabled = busy;
    outcome.disabled = busy; optionInputs.forEach((input) => { input.disabled = busy; });
    if (upiQr && qrImage.getAttribute('src') !== upiQr) qrImage.src = upiQr;
    qrImage.hidden = !upiQr || qrFailed;
    if (qrLoading) qrStatus.textContent = 'Loading QR code...';
    else if (qrFailed) qrStatus.textContent = 'QR code is unavailable. Try again or enter a UPI ID.';
    else if (upiQr) qrStatus.textContent = 'Demo QR only. Not payable.';
    else qrStatus.textContent = 'QR is available for INR only.';
    retryQr.hidden = !qrFailed; retryQr.disabled = busy;
    if (busy) pay.textContent = 'Processing...';
    else if (recovering) pay.textContent = 'Check Payment';
    else if (method === 'cod') pay.textContent = 'Place Order';
    else pay.textContent = `Pay ${formatted}`;
    const newPaymentReady = (ready || billingEditing) && appState.cart.length
      && snapshot.order?.canProceed && (method !== 'upi' || (amount?.currency === 'INR'
        && (upiOption !== 'qr' || (upiQr && !qrFailed))));
    pay.disabled = busy || !validRoute || !(recovering || (newPaymentReady
      && (method !== 'cod' || codVerified)));
    let feedback = message;
    let tone = message ? messageTone : 'info';
    if (!validRoute) {
      feedback = 'Payment requires valid authoring and matching catalogue source metadata.';
      tone = 'error';
    } else if (busy) {
      feedback = 'Processing simulated payment...';
      tone = 'processing';
    } else if (!feedback && recovering) {
      feedback = 'A previous submission is saved. Check Payment before starting another payment.';
    } else if (!feedback && !snapshot.order?.cart.lines.length) {
      feedback = 'Your cart is empty. Return to Cart to add products.';
      tone = 'warning';
    } else if (!feedback && !ready && !billingEditing) {
      feedback ||= paymentEntry?.status === 'loading'
        ? 'Checking your saved checkout details...'
        : 'Checkout details could not be verified. Return to Checkout to review or save your details.';
      tone = paymentEntry?.status === 'loading' ? 'processing' : 'error';
    } else if (!feedback && payment?.status === 'failed') {
      feedback = 'The simulated payment failed. Your cart and details are saved; you can retry.';
      tone = 'error';
    } else if (!feedback && payment?.status === 'timed_out') {
      feedback = 'The simulated payment timed out. Your cart and details are saved; you can retry.';
      tone = 'warning';
    } else if (!feedback && payment?.status === 'unknown') {
      feedback = 'The payment result is unresolved. Check Payment for an update; do not start another payment.';
      tone = 'warning';
    } else if (!feedback && payment?.status === 'processing') {
      feedback = 'Checking the previous simulated submission...';
      tone = 'processing';
    }
    status.hidden = !feedback;
    status.dataset.tone = tone;
    status.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    status.setAttribute('aria-live', tone === 'error' ? 'assertive' : 'polite');
    if (statusIcon.dataset.tone !== tone) {
      statusIcon.replaceChildren(icon(tone));
      statusIcon.dataset.tone = tone;
    }
    statusText.textContent = feedback;
    const reasons = [...(paymentEntry?.details.reasons ?? [])];
    if (paymentEntry?.details && !paymentEntry.details.valid) {
      Object.entries(paymentEntry.details.errors).forEach(([role, errors]) => {
        if (role === 'billing') return;
        const label = {
          address: 'Delivery Address',
          contact: 'Contact Information',
          shipping: 'Shipping Method',
        }[role];
        if (Object.keys(errors).length) {
          reasons.push(`Review ${label} in Checkout.`);
        }
      });
    }
    issues.replaceChildren(...reasons.map((reason) => element('li', 'issue', reason)));
    content.setAttribute('aria-busy', String(busy));
  };

  async function loadQr() {
    const current = generation;
    if (!isCurrent(current) || busy || context.getSnapshot().order?.display?.total.currency !== 'INR'
      || (getState().payment.upiQr && !qrFailed)) return;
    qrLoading = true; qrFailed = false; render(context.getSnapshot());
    try {
      await context.loadUpiQr();
    } catch {
      if (isCurrent(current)) qrFailed = true;
    } finally {
      if (isCurrent(current)) {
        qrLoading = false;
        render(context.getSnapshot());
      }
    }
  }

  function clearCodVerification() {
    if (context.getSnapshot().payment?.codVerification) context.clearCodVerification();
  }
  radios.forEach((radio) => radio.addEventListener('change', () => {
    if (!isCurrent(generation)) return;
    method = radio.value; message = ''; messageTone = 'info'; render(context.getSnapshot());
    otpInput.value = ''; clearCodVerification();
    if (method === 'cod' && !context.getSnapshot().paymentRecovery?.ticket) run(() => context.loadCodProfile());
    if (method === 'upi' && upiOption === 'qr') loadQr();
  }));
  otpInput.addEventListener('input', () => render(context.getSnapshot()));
  const codPayment = () => ({
    method: 'cod',
    outcome: contactCheck.querySelector('input:checked').value === 'pass' ? 'success' : 'failure',
  });
  otpSend.addEventListener('click', () => {
    if (!otpSend.disabled) {
      run(() => (context.getSnapshot().payment?.codVerification?.status === 'error'
      && !context.getSnapshot().payment.codVerification.maskedMobile
        ? context.loadCodProfile() : context.sendCodOtp(codPayment())));
    }
  });
  otpResend.addEventListener('click', () => {
    if (!otpResend.disabled) run(() => context.sendCodOtp(codPayment(), true));
  });
  otpVerify.addEventListener('click', () => {
    if (!otpVerify.disabled) run(() => context.verifyCodOtp(otpInput.value));
  });
  contactCheck.addEventListener('change', () => {
    otpInput.value = ''; clearCodVerification();
    if (!context.getSnapshot().paymentRecovery?.ticket) run(() => context.loadCodProfile());
  });
  Object.entries({ ...cardInputs, upiId }).forEach(([name, input]) => {
    input.addEventListener('input', () => {
      if (isCurrent(generation) && !input.disabled) render(context.getSnapshot());
    });
    input.addEventListener('blur', () => {
      if (!isCurrent(generation) || input.disabled) return;
      reviewedFields.add(name);
      render(context.getSnapshot());
    });
  });
  retryQr.addEventListener('click', loadQr);
  qrImage.addEventListener('error', () => {
    if (!isCurrent(generation)) return;
    qrFailed = true; render(context.getSnapshot());
  });
  optionInputs.forEach((input) => input.addEventListener('change', () => {
    if (!isCurrent(generation)) return;
    upiOption = input.value; render(context.getSnapshot()); if (upiOption === 'qr') loadQr();
  }));
  pay.addEventListener('click', () => {
    if (!isCurrent(generation) || pay.disabled) return;
    run(async (current) => {
      let payment;
      if (method === 'cod') {
        payment = { method: 'cod', outcome: contactCheck.querySelector('input:checked').value === 'pass' ? 'success' : 'failure' };
      } else if (method === 'upi') {
        payment = { method: 'upi', option: upiOption, outcome: outcome.querySelector('input:checked').value };
      } else {
        payment = { method: 'card', outcome: outcome.querySelector('input:checked').value };
      }
      const result = await context.recoverOrSubmitPayment(payment, {
        isCurrent: () => isCurrent(current) && access.canAccess('payment'),
        authorizeSubmission: () => {
          if (!isCurrent(current) || !validatePaymentFields()) return false;
          const value = context.getSnapshot();
          if (method === 'cod' && (value.payment?.codVerification?.status !== 'verified'
            || Date.now() >= value.payment.codVerification.expiresAt
            || value.payment.codVerification.intent !== context.codIntentIdentity())) return false;
          if (billingNeedsValidation(value)) return context.validatePaymentBilling();
          return !!value.paymentEntry?.ready && !!value.appState.cart.length
            && !!value.order?.canProceed
            && (method !== 'upi'
              || (value.order.display?.total.currency === 'INR'
                && (upiOption !== 'qr' || (!!value.appState.payment.upiQr && !qrFailed))));
        },
      });
      if (!isCurrent(current) || result.kind === 'retired') return;
      if (result.kind === 'review_required') {
        message = 'Your payable total changed. Review the updated total, then click Pay again.';
        messageTone = 'warning';
      } else if (result.kind === 'successful') success(result, current);
      else if (result.kind === 'failed' || result.kind === 'timed_out') {
        messageTone = result.kind === 'timed_out' ? 'warning' : 'error';
        if (result.kind === 'timed_out') {
          message = 'The simulated payment timed out. Your cart and details are saved; you can retry.';
        } else if (method === 'cod') {
          message = 'The simulated contact check failed. Your cart and details are saved. Verify a new OTP before retrying Place Order.';
        } else {
          message = 'The simulated payment failed. Your cart and details are saved; you can retry.';
        }
      } else if (result.kind === 'unknown') {
        message = 'The payment result is unresolved. Check Payment for an update; do not start another payment.';
        messageTone = 'warning';
      } else if (result.kind === 'processing') {
        message = 'The simulated submission is processing. Click Pay again to check its status.';
        messageTone = 'processing';
      } else if (result.kind === 'blocked' && result.code === 'PAYMENT_DISABLED'
        && (billingNeedsValidation(context.getSnapshot())
          || Object.keys(paymentFieldErrors()).length)) {
        message = '';
      } else if (result.code) {
        message = paymentError(result);
        messageTone = 'error';
      }
    });
  });

  function disconnect() {
    if (!connected) return;
    connected = false;
    generation += 1;
    busy = false; qrLoading = false;
    otpInput.value = ''; win.clearInterval(codTimer);
    clearCodVerification();
    off?.(); observer?.disconnect();
    content.append(actionArea);
    win.removeEventListener('pagehide', hide);
  }
  hide = (event) => {
    otpInput.value = ''; clearCodVerification();
    if (!event.persisted) disconnect();
  };
  function connect() {
    if (connected) return;
    generation += 1;
    connected = true;
    off = context.subscribeView(render, [
      APPLICATION_EVENTS.CART_CHANGED, APPLICATION_EVENTS.SHIPPING_CHANGED,
      APPLICATION_EVENTS.PAYMENT_STATE_CHANGED,
    ]);
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    win.addEventListener('pagehide', hide);
    codTimer = win.setInterval(() => {
      if (method === 'cod' && isCurrent(generation)) render(context.getSnapshot());
    }, 1000);
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
