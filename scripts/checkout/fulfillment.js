import { countries } from '../config/countries.js';
import { deliveryAddressFromValues } from './address.js';
import { validFulfillment, PaymentServiceError } from '../services/payment-service.js';

/** Called only after existing contact/address/billing validation.
 * @param {import('../models/forms').FormValues} contact
 * @param {import('../models/forms').FormValues} address
 * @returns {import('../models/customer-payment').Fulfillment} */
export default function createFulfillment(contact, address) {
  /** @param {import('../models/forms').FormValues} values @param {string} key */
  const field = (values, key) => {
    const value = values[key];
    if (typeof value !== 'string') throw new PaymentServiceError('INVALID_FULFILLMENT');
    return value.trim();
  };
  const country = countries.find((value) => value.id === contact.dialCountry);
  if (!country) throw new PaymentServiceError('INVALID_FULFILLMENT');
  let deliveryAddress;
  try { deliveryAddress = deliveryAddressFromValues(address); } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new PaymentServiceError('INVALID_FULFILLMENT');
  }
  const fulfillment = {
    recipientName: `${field(contact, 'firstName')} ${field(contact, 'lastName')}`,
    email: field(contact, 'email').toLowerCase(),
    mobile: `${country.dialCode} ${field(contact, 'mobile')}`,
    deliveryAddress,
  };
  if (!validFulfillment(fulfillment)) throw new PaymentServiceError('INVALID_FULFILLMENT');
  return Object.freeze({
    ...fulfillment, deliveryAddress: Object.freeze(fulfillment.deliveryAddress),
  });
}
