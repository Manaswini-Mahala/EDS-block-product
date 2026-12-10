import { normalizeConfiguration } from '../forms/schema.js';
import { validateValues } from '../forms/validation.js';
import { countries, dialCountryOptions } from '../config/countries.js';
import assertFieldPurposes from './field-policy.js';

export { formSchemaKey as contactSchemaKey } from '../forms/schema.js';

/** @typedef {import('../models/forms').FormSchema} FormSchema */
/** @typedef {import('../models/forms').FormValues} FormValues */

const mandatory = Object.freeze({
  fullName: { type: 'text', autocomplete: 'name' },
  email: { type: 'email', autocomplete: 'email' },
  dialCountry: { type: 'select', autocomplete: 'country' },
  mobile: { type: 'tel', autocomplete: 'tel-national' },
});
const contactAutocomplete = { email: 'email', tel: 'tel-national' };

/** @param {FormSchema} source @returns {FormSchema} */
export function prepareContactSchema(source) {
  const schema = normalizeConfiguration(source);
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
      return autocomplete && !field.autocomplete ? { ...field, autocomplete } : field;
    }),
  });
}

/** @param {FormValues} values @param {FormSchema} schema
 * @returns {import('../models/forms').ValidationResult} */
export function validateContactDetails(values, schema) {
  const generic = validateValues(schema, values);
  const errors = { ...generic.errors };
  const name = values.fullName;
  if (typeof name === 'string' && name.trim()
    && (name.length > 200 || !/\p{L}/u.test(name)
      || !/^[\p{L}\p{M}\p{Zs}'\u2019.-]+$/u.test(name))) {
    errors.fullName = 'Enter a name using letters, spaces, apostrophes or hyphens.';
  }
  const country = countries.find((item) => item.id === values.dialCountry);
  if (values.dialCountry && !country) errors.dialCountry = 'Choose a supported country.';
  const { mobile } = values;
  if (typeof mobile === 'string' && mobile.trim() && country) {
    const pattern = country.id === 'IN' ? /^[6-9][0-9]{9}$/ : /^[2-9][0-9]{2}[2-9][0-9]{6}$/;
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
