import { normalizeConfiguration } from '../forms/schema.js';
import { initializeValues, isRecord, validateValues } from '../forms/validation.js';
import normalizeFieldRuntime from '../forms/runtime.js';
import { countries } from '../config/countries.js';
import {
  addressOptionProviders, states, cities, stateOptions, cityOptions,
} from '../config/address-geography.js';
import assertFieldPurposes from './field-policy.js';

/** @typedef {import('../models/forms').FormSchema} FormSchema */
/** @typedef {import('../models/forms').FormValues} FormValues */

const mandatory = {
  addressLine1: 'text', country: 'select', state: 'select', city: 'select', postalCode: 'text',
};
const autocomplete = {
  addressLine1: 'address-line1',
  addressLine2: 'address-line2',
  country: 'country',
  state: 'address-level1',
  city: 'address-level2',
  postalCode: 'postal-code',
};
const postalRules = {
  IN: { pattern: /^[1-9][0-9]{5}$/, message: 'Enter six PIN digits, beginning with 1-9.' },
  US: { pattern: /^[0-9]{5}(-[0-9]{4})?$/, message: 'Enter five ZIP digits or ZIP+4 (12345-6789).' },
};

/** @param {FormSchema} source @returns {FormSchema} */
export function prepareAddressSchema(source) {
  const schema = normalizeConfiguration(source);
  Object.entries(mandatory).forEach(([id, type]) => {
    const field = schema.fields.find((item) => item.id === id);
    if (!field || field.type !== type || !field.required || field.visibleWhen
      || (field.defaultValue !== undefined && field.defaultValue !== '')) {
      throw new TypeError('Mandatory Address fields have incompatible configuration.');
    }
  });
  const second = schema.fields.find((field) => field.id === 'addressLine2');
  if (second && (second.type !== 'text' || second.required)) {
    throw new TypeError('Address Line 2 must be optional text.');
  }
  [['country', 'countries'], ['state', 'states'], ['city', 'cities']].forEach(([id, reference]) => {
    const expected = addressOptionProviders[
      /** @type {keyof typeof addressOptionProviders} */ (reference)
    ];
    if (schema.fields.find((field) => field.id === id)?.optionsRef !== reference
      || JSON.stringify(schema.optionSets[reference])
        !== JSON.stringify(expected)) {
      throw new TypeError('Address geography must use the supported option providers.');
    }
  });
  assertFieldPurposes(schema.fields);
  return normalizeConfiguration({
    ...schema,
    fields: schema.fields.map((field) => {
      const token = autocomplete[/** @type {keyof typeof autocomplete} */ (field.id)];
      return token && !field.autocomplete ? { ...field, autocomplete: token } : field;
    }),
  });
}

/** @param {FormValues} values */
export function assertAddressGeography(values) {
  if ((values.country && !countries.some((record) => record.id === values.country))
    || (values.state && !states.some((record) => record.id === values.state
      && record.countryId === values.country))
    || (values.city && !cities.some((record) => record.id === values.city
      && record.stateId === values.state))) {
    throw new TypeError('Unsupported Address geographic combination.');
  }
}

/** @param {FormSchema} schema @param {FormValues} values */
export function resolveAddressRuntime(schema, values) {
  const validCountry = countries.some((record) => record.id === values.country);
  const validState = validCountry && states.some((record) => record.id === values.state
    && record.countryId === values.country);
  const availableStates = validCountry ? stateOptions(values.country) : [];
  const availableCities = validState ? cityOptions(values.state) : [];
  let stateHelp = validCountry ? '' : 'Select a country first.';
  let cityHelp = validState ? '' : 'Select a state first.';
  if (validCountry && !availableStates.length) stateHelp = 'No demonstration states are configured for this country.';
  if (validState && !availableCities.length) cityHelp = 'No demonstration cities are configured for this state.';
  return normalizeFieldRuntime(schema, {
    state: {
      options: availableStates,
      disabled: !validCountry || !availableStates.length,
      help: stateHelp,
    },
    city: {
      options: availableCities,
      disabled: !validState || !availableCities.length,
      help: cityHelp,
    },
  });
}

/** @param {FormSchema} schema @param {FormValues} previous @param {FormValues} patch */
export function applyAddressPatch(schema, previous, patch) {
  if (!isRecord(patch) || Reflect.ownKeys(patch).some((id) => typeof id !== 'string'
    || !schema.fields.some((field) => field.id === id))) {
    throw new TypeError('Address updates must contain known field IDs.');
  }
  const next = { ...initializeValues(schema, { ...previous, ...patch }) };
  if (next.country !== previous.country) { next.state = ''; next.city = ''; } else if (next.state !== previous.state) next.city = '';
  assertAddressGeography(next);
  return Object.freeze(next);
}

/** @param {FormValues} values @param {FormSchema} schema
 * @returns {import('../models/forms').ValidationResult} */
export function validateAddressDetails(values, schema) {
  const initialized = initializeValues(schema, values);
  const generic = validateValues(schema, initialized, resolveAddressRuntime(schema, initialized));
  const errors = { ...generic.errors };
  ['addressLine1', 'addressLine2'].forEach((id) => {
    const value = initialized[id];
    if (typeof value === 'string' && (value.length > 500 || /\p{Cc}/u.test(value))) {
      errors[id] = 'Use at most 500 characters without control characters.';
    }
  });
  if (initialized.country && !countries.some((record) => record.id === initialized.country)) {
    errors.country = 'Choose a supported country.';
  }
  if (initialized.state && !states.some((record) => record.id === initialized.state
    && record.countryId === initialized.country)) errors.state = 'Choose a state in the selected country.';
  if (initialized.city && !cities.some((record) => record.id === initialized.city
    && record.stateId === initialized.state)) errors.city = 'Choose a city in the selected state.';
  const postal = initialized.postalCode;
  const postalRule = typeof initialized.country === 'string'
    && Object.hasOwn(postalRules, initialized.country)
    ? postalRules[/** @type {keyof typeof postalRules} */ (initialized.country)] : undefined;
  if (initialized.country && !postalRule) {
    errors.country = 'Postal validation is not configured for this country.';
  }
  if (typeof postal === 'string' && postal.trim() && postalRule && !postalRule.pattern.test(postal)) {
    errors.postalCode = postalRule.message;
  }
  return Object.freeze({
    ...generic, valid: !Object.keys(errors).length, errors: Object.freeze(errors),
  });
}
