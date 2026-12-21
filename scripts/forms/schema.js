import {
  isRecord, isSafeId, validateRule, validateValues, initializeValues,
} from './validation.js';
import { MAX_FORM_FIELDS, DEFAULT_FORM_OPTION_LIMIT } from '../constants/form-constants.js';

/** @typedef {import('../models/forms').FormField} FormField */
/** @typedef {import('../models/forms').FormSchema} FormSchema */
/** @typedef {import('../models/forms').OptionSets} OptionSets */

const types = ['text', 'email', 'tel', 'password', 'date', 'select', 'checkbox', 'radio'];
const requiredColumns = ['id', 'label', 'type', 'required', 'order'];
export const fieldColumns = Object.freeze([...requiredColumns, 'placeholder', 'defaultValue',
  'minLength', 'maxLength', 'validator', 'validatorParams', 'requiredMessage', 'invalidMessage',
  'help', 'optionsRef', 'autocomplete', 'span', 'visibleWhen']);
export const requiredFieldColumns = Object.freeze(requiredColumns);
const autocomplete = ['on', 'off', 'name', 'given-name', 'family-name', 'organization', 'email',
  'tel', 'tel-national', 'tel-country-code', 'street-address', 'address-line1', 'address-line2',
  'country', 'country-name', 'address-level1', 'address-level2', 'postal-code',
  'username', 'current-password', 'new-password', 'bday'];

/** @param {FormSchema} schema */
export function formSchemaKey(schema) {
  return JSON.stringify(schema, (key, value) => (
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => (
        left.localeCompare(right)
      )))
      : value
  ));
}

/** @param {unknown} value @param {number} [maximum] @returns {value is string} */
function text(value, maximum = 500) {
  return typeof value === 'string' && value.length <= maximum;
}

/** @param {Record<string, unknown>} value @param {readonly string[]} allowed */
function exactKeys(value, allowed) {
  if (Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !allowed.includes(key))) {
    throw new TypeError('Unsupported configuration property.');
  }
}

/** @param {unknown} input @param {number} [maximum] @returns {OptionSets} */
export function normalizeOptionSets(input, maximum = DEFAULT_FORM_OPTION_LIMIT) {
  if (!isRecord(input) || Object.keys(input).length > 32) throw new TypeError('Invalid option sets.');
  return Object.freeze(Object.fromEntries(Object.entries(input).map(([id, options]) => {
    if (!isSafeId(id) || !Array.isArray(options) || !options.length || options.length > maximum) {
      throw new TypeError('Invalid option set.');
    }
    const seen = new Set();
    return [id, Object.freeze(Array.from(options, (option) => {
      if (!isRecord(option)) throw new TypeError('Invalid option.');
      exactKeys(option, ['value', 'label']);
      if (!text(option.value, 128) || !option.value.trim() || option.value !== option.value.trim()
        || ['constructor', 'prototype', '__proto__'].includes(option.value)
        || !text(option.label, 200) || !option.label.trim() || seen.has(option.value)) {
        throw new TypeError('Invalid or duplicate option.');
      }
      seen.add(option.value);
      return Object.freeze({ value: option.value, label: option.label });
    }))];
  })));
}

/** @param {unknown} input @returns {FormField} */
function normalizeField(input) {
  if (!isRecord(input)) throw new TypeError('Invalid field.');
  exactKeys(input, fieldColumns);
  if (!requiredColumns.every((column) => Object.hasOwn(input, column))
    || !isSafeId(input.id) || !text(input.label, 200) || !input.label.trim()
    || typeof input.type !== 'string' || !types.includes(input.type)
    || typeof input.required !== 'boolean'
    || !Number.isSafeInteger(input.order) || Number(input.order) < 0) {
    throw new TypeError('Invalid field identity, type, required flag or order.');
  }
  ['placeholder', 'requiredMessage', 'invalidMessage', 'help', 'autocomplete'].forEach((key) => {
    if (Object.hasOwn(input, key) && !text(input[key])) throw new TypeError('Invalid field text.');
  });
  ['requiredMessage', 'invalidMessage'].forEach((key) => {
    if (typeof input[key] === 'string' && !input[key].trim()) throw new TypeError('Empty error message.');
  });
  if (input.autocomplete !== undefined && !autocomplete.includes(String(input.autocomplete))) {
    throw new TypeError('Unsupported autocomplete token.');
  }
  const entry = ['text', 'email', 'tel', 'password'].includes(input.type);
  ['minLength', 'maxLength'].forEach((key) => {
    if (Object.hasOwn(input, key) && (!entry || !Number.isSafeInteger(input[key])
      || Number(input[key]) < 0 || Number(input[key]) > 10000)) {
      throw new TypeError('Invalid length constraint.');
    }
  });
  if (Number(input.minLength ?? 0) > Number(input.maxLength ?? 10000)) {
    throw new TypeError('Inverted length constraints.');
  }
  const span = Object.hasOwn(input, 'span') ? input.span : 12;
  if (!Number.isSafeInteger(span) || Number(span) < 1 || Number(span) > 12) {
    throw new TypeError('Invalid field span.');
  }
  const choice = input.type === 'select' || input.type === 'radio';
  if ((choice && !isSafeId(input.optionsRef)) || (!choice && input.optionsRef !== undefined)
    || (!entry && input.type !== 'select' && input.placeholder !== undefined)
    || (input.type === 'radio' && input.autocomplete !== undefined)) {
    throw new TypeError('Incompatible field properties.');
  }
  validateRule(input.validator, input.validatorParams, input.type);
  if (input.visibleWhen !== undefined) {
    if (!isRecord(input.visibleWhen)) throw new TypeError('Invalid visibility condition.');
    exactKeys(input.visibleWhen, ['field', 'equals']);
    if (!isSafeId(input.visibleWhen.field)
      || !['string', 'boolean'].includes(typeof input.visibleWhen.equals)
      || (typeof input.visibleWhen.equals === 'string' && !text(input.visibleWhen.equals))) {
      throw new TypeError('Invalid visibility dependency.');
    }
  }
  if (Object.hasOwn(input, 'defaultValue')) {
    const compatible = input.type === 'checkbox'
      ? typeof input.defaultValue === 'boolean' : typeof input.defaultValue === 'string';
    if (!compatible
      || (typeof input.defaultValue === 'string' && !text(input.defaultValue))) {
      throw new TypeError('Invalid field default.');
    }
    const personal = ['text', 'email', 'tel', 'date'].includes(input.type)
      && input.autocomplete !== undefined
      && !['on', 'off', 'organization'].includes(String(input.autocomplete));
    if ((input.type === 'email' || input.type === 'tel' || input.type === 'password'
      || input.type === 'date' || personal)
      && input.defaultValue !== '') {
      throw new TypeError('Personal fields cannot have public nonempty defaults.');
    }
  }
  const validatorParams = isRecord(input.validatorParams) ? { ...input.validatorParams } : {};
  return Object.freeze(/** @type {FormField} */ ({
    ...input,
    span,
    ...(input.validator ? {
      validatorParams: Object.freeze(validatorParams),
    } : {}),
    ...(isRecord(input.visibleWhen) ? {
      visibleWhen: Object.freeze({ ...input.visibleWhen }),
    } : {}),
  }));
}

/** @param {unknown} input @param {OptionSets} [optionProviders] @returns {FormSchema} */
export function normalizeConfiguration(input, optionProviders = {}) {
  if (!isRecord(input)) throw new TypeError('Invalid form configuration.');
  exactKeys(input, ['version', 'fields', 'optionSets']);
  if (input.version !== 1 || !Array.isArray(input.fields)
    || !input.fields.length || input.fields.length > MAX_FORM_FIELDS) throw new TypeError('Unsupported form schema.');
  const authoredOptions = normalizeOptionSets(Object.hasOwn(input, 'optionSets') ? input.optionSets : {});
  const providers = normalizeOptionSets(optionProviders);
  const optionSets = normalizeOptionSets({ ...authoredOptions, ...providers });
  const fields = Array.from(input.fields, normalizeField)
    .sort((left, right) => left.order - right.order);
  const ids = new Set();
  const orders = new Set();
  fields.forEach((field) => {
    if (ids.has(field.id) || orders.has(field.order)) throw new TypeError('Duplicate field ID or order.');
    ids.add(field.id);
    orders.add(field.order);
    if (field.optionsRef && !Object.hasOwn(optionSets, field.optionsRef)) {
      throw new TypeError('Unknown option reference.');
    }
  });
  const byId = new Map(fields.map((field) => [field.id, field]));
  fields.forEach((field) => {
    const visited = new Set([field.id]);
    let current = field;
    while (current.visibleWhen) {
      const parent = byId.get(current.visibleWhen.field);
      if (!parent || visited.has(parent.id)
        || (parent.type === 'checkbox'
          ? typeof current.visibleWhen.equals !== 'boolean'
          : typeof current.visibleWhen.equals !== 'string')) {
        throw new TypeError('Missing, cyclic or incompatible visibility dependency.');
      }
      const expected = current.visibleWhen.equals;
      if (parent.optionsRef && expected !== ''
        && !optionSets[parent.optionsRef].some((option) => option.value === expected)) {
        throw new TypeError('Visibility condition references an unknown option.');
      }
      visited.add(parent.id);
      current = parent;
    }
  });
  const schema = Object.freeze({
    version: /** @type {const} */ (1), fields: Object.freeze(fields), optionSets,
  });
  const defaults = initializeValues(schema);
  fields.forEach((field) => {
    if (field.defaultValue !== undefined && field.defaultValue !== '' && field.defaultValue !== false) {
      const { visibleWhen, ...unconditional } = field;
      const isolated = { ...schema, fields: [unconditional] };
      const checked = validateValues(isolated, { [field.id]: defaults[field.id] });
      if (!checked.valid) throw new TypeError('Invalid configured default.');
    }
  });
  return schema;
}
