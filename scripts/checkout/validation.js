import { validateContactDetails } from './contact.js';
import { validateAddressDetails } from './address.js';
import { shippingMethods } from '../config/checkout.js';

const labels = {
  contact: 'Contact Information', address: 'Delivery Address', shipping: 'Shipping Method', summary: 'Order Summary',
};

/** @param {import('../models/checkout').CheckoutDetailsInput} input
 * @returns {import('../models/checkout').CheckoutDetailsResult} */
export function validateCheckoutDetails(input) {
  let billingErrors = {};
  if (input.billingRequired) {
    billingErrors = input.billingSchema
      ? validateAddressDetails(input.billingValues ?? {}, input.billingSchema).errors
      : { configuration: 'Billing configuration is unavailable.' };
  }
  const errors = Object.freeze({
    billing: Object.freeze(billingErrors),
    contact: Object.freeze(input.contactSchema
      ? validateContactDetails(input.contactValues, input.contactSchema).errors
      : { configuration: 'Contact configuration is unavailable.' }),
    address: Object.freeze(input.addressSchema
      ? validateAddressDetails(input.addressValues, input.addressSchema).errors
      : { configuration: 'Address configuration is unavailable.' }),
    shipping: Object.freeze(shippingMethods.some((method) => method.id === input.shippingMethodId)
      ? {} : { shippingMethodId: 'Choose a supported shipping method.' }),
  });
  const reasons = [];
  const { order } = input;
  if (!order) reasons.push('Order calculation is unavailable.');
  else {
    reasons.push(...order.reasons);
    if (!order.merchandiseEligible) reasons.push('Current cart items are not eligible.');
    if (!order.calculationValid) reasons.push('Current order prices are unavailable.');
    if (!order.persistenceReady) reasons.push('Save current selections before continuing.');
  }
  if (input.couponStatus === 'pending') reasons.push('Your coupon is being verified.');
  const checkoutValid = [errors.contact, errors.address, errors.shipping]
    .every((fields) => !Object.keys(fields).length)
    && !!order?.merchandiseEligible && order.calculationValid && order.persistenceReady
    && input.couponStatus !== 'pending';
  return Object.freeze({
    errors,
    reasons: Object.freeze([...new Set(reasons)]),
    checkoutValid,
    valid: checkoutValid && !Object.keys(errors.billing).length,
  });
}
/** @typedef {import('../models/checkout').CheckoutRole} CheckoutRole */
/** @typedef {import('../models/checkout').CheckoutSectionResult} SectionResult */

/** @param {import('../models/checkout').CheckoutValidationInput} input
 * @returns {import('../models/checkout').CheckoutValidationResult} */
export default function validateCheckout(input) {
  const reasons = [];
  const details = validateCheckoutDetails(input);
  const sections = /** @type {Record<CheckoutRole, SectionResult>} */ ({});
  /** @type {CheckoutRole[]} */
  const roles = ['contact', 'address', 'shipping', 'summary'];
  roles.forEach((role) => {
    let status = input.sections[role];
    let errors = {};
    if (status === 'ready') {
      errors = role === 'summary' ? {} : details.errors[role];
      if (Object.hasOwn(errors, 'configuration')) status = 'error';
    }
    const valid = status === 'ready' && !Object.keys(errors).length;
    sections[role] = Object.freeze({ status, valid, errors: Object.freeze({ ...errors }) });
    if (!valid) reasons.push(status === 'ready' ? `Check ${labels[role]}.` : `${labels[role]} is ${status}.`);
  });
  reasons.push(...details.reasons);
  return Object.freeze({
    sections: Object.freeze(sections),
    reasons: Object.freeze([...new Set(reasons)]),
    validationReady: roles.every((role) => sections[role].valid) && details.valid,
    navigationAllowed: false,
  });
}
