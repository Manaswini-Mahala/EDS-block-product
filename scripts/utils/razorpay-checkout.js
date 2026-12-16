import { samePaymentMoney } from '../selectors/payment-selectors.js';

const sdkUrl = 'https://checkout.razorpay.com/v1/checkout.js';
const scripts = new WeakMap();
const modals = new WeakMap();

function loadSdk(doc) {
  if (typeof doc.defaultView.Razorpay === 'function') return Promise.resolve(doc.defaultView.Razorpay);
  if (scripts.has(doc)) return scripts.get(doc);
  const request = new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    let timer;
    function failed() {
      clearTimeout(timer);
      script.remove();
      reject(new Error('Payment window could not be loaded. Please retry.'));
    }
    timer = setTimeout(failed, 10000);
    script.src = sdkUrl;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      if (typeof doc.defaultView.Razorpay !== 'function') failed();
      else resolve(doc.defaultView.Razorpay);
    };
    script.onerror = failed;
    doc.head.append(script);
  }).catch((error) => { scripts.delete(doc); throw error; });
  scripts.set(doc, request);
  return request;
}

export default function createRazorpayCheckout({
  document: doc = document,
  load = () => loadSdk(doc), now = Date.now,
} = {}) {
  let current;
  function close() {
    const previous = current;
    current = null;
    if (modals.get(doc) === previous) modals.delete(doc);
    previous?.modal?.close();
  }
  return {
    async open({
      attempt, quote, isCurrent, onVerify, onDismiss, onFailure,
    }) {
      if (modals.has(doc)) throw new Error('A payment window is already active.');
      if (attempt.status !== 'Pending' || !/^rzp_test_[A-Za-z0-9]+$/.test(attempt.provider?.keyId)
        || !/^order_[A-Za-z0-9]+$/.test(attempt.provider?.orderId)
        || quote.source !== attempt.source || quote.checkoutId !== attempt.checkoutId
        || !samePaymentMoney(attempt.money, quote.money) || quote.expiresAt <= now()
        || (attempt.paymentAuthorization && (attempt.paymentAuthorization.status !== 'ready'
          || attempt.paymentAuthorization.freshQuoteId !== quote.quoteId
          || attempt.paymentAuthorization.expiresAt <= now()))
        || (!attempt.paymentAuthorization
          && (attempt.quoteId !== quote.quoteId || attempt.quoteExpired))) {
        throw new Error('Payment authorization is unavailable. Review your order again.');
      }
      const launch = { modal: null, done: false };
      current = launch;
      modals.set(doc, launch);
      const valid = () => current === launch && !launch.done && isCurrent();
      function finish(callback, value) {
        if (!valid()) return;
        launch.done = true;
        if (modals.get(doc) === launch) modals.delete(doc);
        Promise.resolve().then(() => callback(value)).catch(() => {});
      }
      try {
        const Razorpay = await load();
        if (!valid()) {
          if (current === launch) close();
          return false;
        }
        launch.modal = new Razorpay({
          key: attempt.provider.keyId,
          order_id: attempt.provider.orderId,
          amount: attempt.money.minorUnits,
          currency: attempt.money.currency,
          name: 'TechStore',
          remember_customer: false,
          retry: { enabled: false },
          config: {
            display: {
              blocks: { cards_only: { name: 'Pay via Card', instruments: [{ method: 'card' }] } },
              sequence: ['block.cards_only'],
              preferences: { show_default_blocks: false },
            },
          },
          handler(response) {
            if (!valid()) return;
            if (response?.razorpay_order_id !== attempt.provider.orderId
              || !/^pay_[A-Za-z0-9]+$/.test(response?.razorpay_payment_id)
              || !/^[a-f0-9]{64}$/i.test(response?.razorpay_signature)) {
              finish(onFailure, 'The payment response could not be verified. Check payment status.');
              return;
            }
            finish(onVerify, {
              attemptId: attempt.attemptId,
              orderId: attempt.provider.orderId,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            });
          },
          modal: { confirm_close: true, ondismiss: () => finish(onDismiss) },
        });
        launch.modal.on('payment.failed', () => {
          finish(onFailure, 'The payment window reported a failure. Check payment status before retrying.');
        });
        launch.modal.open();
        return true;
      } catch {
        if (current === launch) close();
        throw new Error('Payment window unavailable. Your order and details have been preserved.');
      }
    },
    close,
  };
}
