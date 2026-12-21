import { isAddressLabel } from './customer-details-validation.js';
import { validateAddressPatch, AccountServiceError } from '../services/account-service.js';
import { deliveryAddressFromValues, validateAddressDetails } from '../checkout/address.js';
import { savedAddressLabels } from '../config/saved-addresses.js';

/** @param {import('../models/forms').FormValues} values */
export function savedAddressLabel(values) {
  return typeof values.savedAddressLabel === 'string'
    ? values.savedAddressLabel.trim().replace(/\s+/g, ' ') : '';
}

/** @param {import('../models/forms').FormValues} values */
export function savedAddressDetailsValues(values) {
  return Object.freeze(Object.fromEntries(Object.entries(values)
    .filter(([id]) => id !== 'savedAddressLabel')));
}

/** @param {import('../models/forms').FormValues} values
 * @param {import('../models/forms').FormSchema} schema
 * @param {Readonly<Record<string, string>>} [labels] */
export function validateSavedAddressForm(values, schema, labels = savedAddressLabels) {
  const checked = validateAddressDetails(savedAddressDetailsValues(values), schema);
  const errors = { ...checked.errors };
  if (!isAddressLabel(values.savedAddressLabel)) errors.savedAddressLabel = labels.invalidLabel;
  if (checked.valid) {
    try {
      validateAddressPatch({
        label: savedAddressLabel(values),
        deliveryAddress: deliveryAddressFromValues(values),
      }, true);
    } catch { errors.addressLine1 = labels.invalidAddress; }
  }
  return Object.freeze({ valid: !Object.keys(errors).length, errors: Object.freeze(errors) });
}

/** @param {import('../models/forms').FormValues} values
 * @returns {import('../models/account').AddressInput} */
export function savedAddressInput(values) {
  const deliveryAddress = deliveryAddressFromValues(values);
  const label = savedAddressLabel(values);
  validateAddressPatch({ label, deliveryAddress }, true);
  return Object.freeze({ label, deliveryAddress: Object.freeze(deliveryAddress) });
}

/** @param {import('../models/forms').FormValues} values
 * @param {import('../models/account').SavedAddress} baseline
 * @returns {import('../models/account').AddressPatch | null} */
export function changedSavedAddressPatch(values, baseline) {
  const input = savedAddressInput(values);
  const next = {
    ...input,
    deliveryAddress: {
      ...input.deliveryAddress,
      line2: Object.hasOwn(values, 'addressLine2')
        ? input.deliveryAddress.line2 : baseline.deliveryAddress.line2,
    },
  };
  const changedDelivery = Object.entries(next.deliveryAddress)
    .some(([key, value]) => Reflect.get(baseline.deliveryAddress, key) !== value);
  const patch = {
    ...(next.label !== baseline.label ? { label: next.label } : {}),
    ...(changedDelivery ? { deliveryAddress: next.deliveryAddress } : {}),
  };
  if (!Object.keys(patch).length) return null;
  return Object.freeze(validateAddressPatch(patch));
}

/** @param {import('../models/forms').FormSchema} source
 * @param {string} label @returns {import('../models/forms').FormSchema} */
export function createSavedAddressSchema(source, label) {
  if (source.fields.some((field) => field.id === 'savedAddressLabel')) {
    throw new AccountServiceError('INVALID_REQUEST');
  }
  return Object.freeze({
    ...source,
    fields: Object.freeze([
      Object.freeze({
        id: 'savedAddressLabel', label, type: 'text', required: true, order: 0, span: 12,
      }),
      ...source.fields.map((field) => Object.freeze({ ...field, order: field.order + 1 })),
    ]),
  });
}
