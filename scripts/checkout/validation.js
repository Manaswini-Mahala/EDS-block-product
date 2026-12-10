import { validateContactDetails } from './contact.js';
import { validateAddressDetails } from './address.js';
import { shippingMethods } from '../config/checkout.js';

const labels = {
  contact: 'Contact Information', address: 'Delivery Address', shipping: 'Shipping Method', summary: 'Order Summary',
};
/** @typedef {import('../models/order').CheckoutRole} CheckoutRole */
/** @typedef {import('../models/order').CheckoutSectionResult} SectionResult */

/** @param {import('../models/order').CheckoutValidationInput} input
 * @returns {import('../models/order').CheckoutValidationResult} */
export default function validateCheckout(input) {
  const reasons = [];
  const sections = /** @type {Record<CheckoutRole, SectionResult>} */ ({});
  /** @type {CheckoutRole[]} */
  const roles = ['contact', 'address', 'shipping', 'summary'];
  roles.forEach((role) => {
    let status = input.sections[role];
    let errors = {};
    if (status === 'ready') {
      if (role === 'contact') {
        const schema = input.contactSchema;
        if (schema) errors = validateContactDetails(input.contactValues, schema).errors;
        else status = 'error';
      }
      if (role === 'address') {
        const schema = input.addressSchema;
        if (schema) errors = validateAddressDetails(input.addressValues, schema).errors;
        else status = 'error';
      }
      if (role === 'shipping' && !shippingMethods.some((method) => method.id === input.shippingMethodId)) {
        errors = { shippingMethodId: 'Choose a supported shipping method.' };
      }
    }
    const valid = status === 'ready' && !Object.keys(errors).length;
    sections[role] = Object.freeze({ status, valid, errors: Object.freeze({ ...errors }) });
    if (!valid) reasons.push(status === 'ready' ? `Check ${labels[role]}.` : `${labels[role]} is ${status}.`);
  });
  const { order } = input;
  if (!order) reasons.push('Order calculation is unavailable.');
  else {
    reasons.push(...order.reasons);
    if (!order.merchandiseEligible) reasons.push('Current cart items are not eligible.');
    if (!order.calculationValid) reasons.push('Current order prices are unavailable.');
    if (!order.persistenceReady) reasons.push('Save current selections before continuing.');
  }
  if (input.couponStatus === 'pending') reasons.push('Your coupon is being verified.');
  return Object.freeze({
    sections: Object.freeze(sections),
    reasons: Object.freeze([...new Set(reasons)]),
    validationReady: roles.every((role) => sections[role].valid)
      && !!order?.merchandiseEligible && order.calculationValid && order.persistenceReady
      && input.couponStatus !== 'pending',
    navigationAllowed: false,
  });
}
