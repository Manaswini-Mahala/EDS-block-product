import { normalizeConfiguration } from '../forms/schema.js';
import { validateValues } from '../forms/validation.js';
import { countries, dialCountryOptions } from '../config/countries.js';
import assertFieldPurposes from './field-policy.js';
import locationService from '../services/location-service.js';
import { nationalMobilePatterns } from '../config/customer-details.js';
import { isProfileMobile } from '../forms/customer-details-validation.js';

export { formSchemaKey as contactSchemaKey } from '../forms/schema.js';

/** @typedef {import('../models/forms').FormSchema} FormSchema */
/** @typedef {import('../models/forms').FormValues} FormValues */

const mandatory = Object.freeze({
  firstName: { type: 'text', autocomplete: 'given-name' },
  lastName: { type: 'text', autocomplete: 'family-name' },
  email: { type: 'email', autocomplete: 'email' },
  dialCountry: { type: 'select', autocomplete: 'country' },
  mobile: { type: 'tel', autocomplete: 'tel-national' },
});
const contactAutocomplete = { email: 'email', tel: 'tel-national' };
const spans = {
  firstName: 6, lastName: 6, email: 6, dialCountry: 2, mobile: 4,
};

/** @param {Pick<import('../models/account').AccountProfile, 'fullName' | 'email'>} customer
 * @param {string | null} [mobile] */
export function customerContactValues(customer, mobile = null) {
  const [firstName = '', ...remaining] = customer.fullName.trim().split(/\s+/);
  const country = mobile && isProfileMobile(mobile)
    ? countries.find((item) => mobile.startsWith(item.dialCode)) : null;
  return {
    firstName,
    lastName: remaining.join(' '),
    email: customer.email,
    ...(country && mobile ? {
      dialCountry: country.id, mobile: mobile.slice(country.dialCode.length),
    } : {}),
  };
}

/** @param {FormSchema} source @returns {FormSchema} */
export function prepareContactSchema(source) {
  let schema = normalizeConfiguration(source);
  const legacy = schema.fields.find((field) => field.id === 'fullName');
  if (legacy) {
    if (legacy.type !== 'text' || !legacy.required || legacy.visibleWhen
      || (legacy.defaultValue !== undefined && legacy.defaultValue !== '')
      || schema.fields.some((field) => ['firstName', 'lastName'].includes(field.id))) {
      throw new TypeError('Legacy Contact name configuration is incompatible.');
    }
    const fields = schema.fields.flatMap((field) => (field.id === 'fullName'
      ? [
        {
          ...field, id: 'firstName', label: 'First Name', placeholder: 'Enter first name', autocomplete: 'given-name',
        },
        {
          ...field, id: 'lastName', label: 'Last Name', placeholder: 'Enter last name', autocomplete: 'family-name',
        },
      ] : [field])).map((field, index) => ({ ...field, order: (index + 1) * 10 }));
    schema = normalizeConfiguration({ ...schema, fields });
  }
  Object.entries(mandatory).forEach(([id, contract]) => {
    const field = schema.fields.find((item) => item.id === id);
    if (!field || field.type !== contract.type || !field.required || field.visibleWhen
      || (field.defaultValue !== undefined && field.defaultValue !== '')
      || (id === 'dialCountry' && field.optionsRef !== 'dial-countries')) {
      throw new TypeError('Mandatory Contact fields have incompatible configuration.');
    }
  });
  assertFieldPurposes(schema.fields);
  if (JSON.stringify(schema.optionSets['dial-countries'])
    !== JSON.stringify(dialCountryOptions['dial-countries'])) {
    throw new TypeError('Contact countries must use the supported country provider.');
  }
  return normalizeConfiguration({
    ...schema,
    fields: schema.fields.map((field) => {
      const contract = Object.hasOwn(mandatory, field.id)
        ? mandatory[/** @type {keyof typeof mandatory} */ (field.id)] : undefined;
      const autocomplete = contract?.autocomplete
        ?? contactAutocomplete[/** @type {keyof typeof contactAutocomplete} */ (field.type)];
      return {
        ...field,
        ...(Object.hasOwn(spans, field.id)
          ? { span: spans[/** @type {keyof typeof spans} */ (field.id)] } : {}),
        ...(autocomplete && !field.autocomplete ? { autocomplete } : {}),
      };
    }),
  });
}

/** @param {FormValues} values */
export function contactFullName(values) {
  const names = [values.firstName, values.lastName];
  if (names.every((value) => typeof value === 'string' && value.trim())) {
    return names.map((value) => String(value).trim()).join(' ');
  }
  return typeof values.fullName === 'string' ? values.fullName : '';
}

/** @param {FormValues} values @param {FormSchema} schema
 * @returns {import('../models/forms').ValidationResult} */
export function validateContactDetails(values, schema) {
  const available = locationService.peekCountries();
  const generic = validateValues(schema, values, {
    dialCountry: {
      options: available?.map((item) => ({
        value: item.iso2, label: `${item.name} (${item.dialCode})`,
      })) ?? [],
    },
  });
  const errors = { ...generic.errors };
  ['firstName', 'lastName'].forEach((id) => {
    const name = values[id];
    if (typeof name === 'string' && name.trim()
      && (name.length > 200 || !/\p{L}/u.test(name)
        || !/^[\p{L}\p{M}\p{Zs}'\u2019.-]+$/u.test(name))) {
      errors[id] = 'Use letters, spaces, apostrophes or hyphens.';
    }
  });
  if (errors.dialCountry) errors.dialCountry = 'Choose a code.';
  const country = countries.find((item) => item.id === values.dialCountry);
  if (values.dialCountry
    && (!country || !available?.some((item) => item.iso2 === values.dialCountry))) {
    errors.dialCountry = 'Choose a valid code.';
  }
  const { mobile } = values;
  if (typeof mobile === 'string' && mobile.trim() && country) {
    const pattern = country.id === 'IN' ? nationalMobilePatterns.IN : nationalMobilePatterns.US;
    if (!pattern.test(mobile)) {
      errors.mobile = country.id === 'IN'
        ? 'Enter ten national digits beginning with 6, 7, 8 or 9.'
        : 'Enter ten national digits with area and exchange codes beginning with 2-9.';
    }
  }
  return Object.freeze({
    ...generic, valid: !Object.keys(errors).length, errors: Object.freeze(errors),
  });
}
