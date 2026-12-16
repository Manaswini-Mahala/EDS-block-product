import { normalizeConfiguration } from '../forms/schema.js';
import { initializeValues, isRecord, validateValues } from '../forms/validation.js';
import normalizeFieldRuntime from '../forms/runtime.js';
import { supportedCountryCodes } from '../config/countries.js';
import {
  addressOptionProviders, states, cities,
} from '../config/address-geography.js';
import assertFieldPurposes from './field-policy.js';
import locationService from '../services/location-service.js';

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
export function addressLocation(values) {
  const state = states.find((item) => item.id === values.state);
  const city = cities.find((item) => item.id === values.city);
  const stateName = state?.name ?? String(values.state ?? '');
  const cityParent = states.find((item) => item.id === city?.stateId);
  return {
    country: String(values.country ?? ''),
    state: stateName,
    city: city?.id === 'IN-KA-MYS' ? 'Mysore' : city?.name ?? String(values.city ?? ''),
    stateMatches: !state || state.countryId === values.country,
    cityMatches: !city
      || (cityParent?.countryId === values.country && cityParent?.name === stateName),
  };
}

/** @param {FormValues} values @param {() => void} [onProgress] */
export async function loadAddressLocations(values, onProgress = () => {}) {
  await locationService.getCountries();
  onProgress();
  const selected = addressLocation(values);
  if (!selected.country) return;
  await locationService.getStates(selected.country);
  onProgress();
  if (!selected.state) return;
  await locationService.getCities(selected.country, selected.state);
  onProgress();
}

/** @param {FormValues} values @param {boolean} [verify] */
export function assertAddressGeography(values, verify = true) {
  if (!verify) return;
  const selected = addressLocation(values);
  const regions = locationService.peekStates(selected.country);
  const places = locationService.peekCities(selected.country, selected.state);
  if ((selected.country && !supportedCountryCodes.includes(selected.country))
    || (selected.state && !selected.country)
    || (selected.city && !selected.state)
    || !selected.stateMatches || !selected.cityMatches
    || (selected.state && regions && !regions.some((item) => item.name === selected.state))
    || (selected.city && places && !places.includes(selected.city))) {
    throw new TypeError('Unsupported Address geographic combination.');
  }
}

/** @param {string} value @param {string} label */
function savedOption(value, label) {
  return value && value.length <= 128 ? [{ value, label }] : [];
}

/** @param {FormSchema} schema @param {FormValues} values @param {boolean} [failed] */
export function resolveAddressRuntime(schema, values, failed = false) {
  const selected = addressLocation(values);
  const availableCountries = locationService.peekCountries();
  const validCountry = availableCountries?.some((item) => item.iso2 === selected.country);
  const availableStates = validCountry ? locationService.peekStates(selected.country) : undefined;
  const validState = availableStates?.some((item) => item.name === selected.state);
  const availableCities = validState
    ? locationService.peekCities(selected.country, selected.state) : undefined;
  const pending = failed ? 'Location options unavailable. Retry above.' : 'Loading location options...';
  const stateOptions = availableStates?.map((item) => ({
    value: item.name === selected.state ? String(values.state) : item.name, label: item.name,
  })) ?? savedOption(String(values.state ?? ''), selected.state);
  const cityOptions = availableCities?.map((city) => ({
    value: city === selected.city ? String(values.city) : city, label: city,
  })) ?? savedOption(String(values.city ?? ''), selected.city);
  let stateHelp = '';
  if (selected.country) {
    if (selected.state && availableStates && !validState) {
      stateHelp = 'Previously selected state is unavailable. Choose another state.';
    } else if (!availableStates?.length) stateHelp = pending;
  }
  let cityHelp = '';
  if (selected.state) {
    if (selected.city && availableCities && !availableCities.includes(selected.city)) {
      cityHelp = 'Previously selected city is unavailable. Choose another city.';
    } else if (!availableCities?.length) cityHelp = pending;
  }
  return normalizeFieldRuntime(schema, {
    country: {
      options: availableCountries?.map((item) => ({ value: item.iso2, label: item.name }))
        ?? savedOption(selected.country, selected.country),
      disabled: !availableCountries,
      help: availableCountries ? '' : pending,
    },
    state: {
      options: stateOptions,
      disabled: !availableStates?.length,
      help: stateHelp,
    },
    city: {
      options: cityOptions,
      disabled: !availableCities?.length,
      help: cityHelp,
    },
  });
}

/** @param {FormSchema} schema @param {FormValues} previous @param {FormValues} patch
 * @param {boolean} [verify] */
export function applyAddressPatch(schema, previous, patch, verify = true) {
  if (!isRecord(patch) || Reflect.ownKeys(patch).some((id) => typeof id !== 'string'
    || !schema.fields.some((field) => field.id === id))) {
    throw new TypeError('Address updates must contain known field IDs.');
  }
  const next = { ...initializeValues(schema, { ...previous, ...patch }) };
  if (next.country !== previous.country) {
    next.state = '';
    next.city = '';
  } else if (next.state !== previous.state) next.city = '';
  assertAddressGeography(next, verify);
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
  const selected = addressLocation(initialized);
  if (selected.country
    && !locationService.peekCountries()?.some((item) => item.iso2 === selected.country)) {
    errors.country = 'Choose a supported country after location options load.';
  }
  if (selected.state && (!selected.stateMatches
    || !locationService.peekStates(selected.country)?.some(
      (item) => item.name === selected.state,
    ))) {
    errors.state = 'Choose a verified state in the selected country.';
  }
  if (selected.city && (!selected.cityMatches
    || !locationService.peekCities(selected.country, selected.state)?.includes(selected.city))) {
    errors.city = 'Choose a verified city in the selected state.';
  }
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
