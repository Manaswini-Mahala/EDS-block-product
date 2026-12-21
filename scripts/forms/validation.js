/** @typedef {import('../models/forms').FormSchema} FormSchema */
/** @typedef {import('../models/forms').FormValues} FormValues */
/** @typedef {import('../models/forms').FieldValue} FieldValue */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

/** @param {unknown} value @returns {value is string} */
export function isSafeId(value) {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value)
    && !['constructor', 'prototype', '__proto__'].includes(value);
}

/** @param {unknown} rule @param {unknown} params @param {string} type */
export function validateRule(rule, params, type) {
  if (rule === undefined) {
    if (params !== undefined) throw new TypeError('Validation parameters need a rule.');
    return;
  }
  if (!['text', 'email', 'tel'].includes(type)
    || (params !== undefined && !isRecord(params))) {
    throw new TypeError('Invalid validation rule parameters.');
  }
  const settings = isRecord(params) ? params : {};
  if (rule === 'email' && Object.keys(settings).length === 0) return;
  if (rule === 'digits' && Object.keys(settings).length === 2
    && Object.hasOwn(settings, 'minDigits') && Object.hasOwn(settings, 'maxDigits')
    && Number.isSafeInteger(settings.minDigits) && Number.isSafeInteger(settings.maxDigits)
    && typeof settings.minDigits === 'number' && typeof settings.maxDigits === 'number'
    && settings.minDigits >= 1 && settings.maxDigits <= 30
    && settings.minDigits <= settings.maxDigits) return;
  throw new TypeError('Unsupported validation rule or parameters.');
}

/** @param {FormSchema} schema @param {FormValues} [values] @returns {FormValues} */
export function initializeValues(schema, values = {}) {
  if (!isRecord(values) || Object.keys(values).some(
    (id) => !schema.fields.some((field) => field.id === id),
  )) throw new TypeError('Unknown form values.');
  return Object.freeze(Object.fromEntries(schema.fields.map((field) => {
    const value = Object.hasOwn(values, field.id)
      ? values[field.id] : field.defaultValue ?? (field.type === 'checkbox' ? false : '');
    const compatible = field.type === 'checkbox'
      ? typeof value === 'boolean' : typeof value === 'string';
    if (!compatible) {
      throw new TypeError('Invalid form value type.');
    }
    return [field.id, value];
  })));
}

/** @param {FormSchema} schema @param {FormValues} values */
export function visibleFields(schema, values) {
  const byId = new Map(schema.fields.map((field) => [field.id, field]));
  /** @type {Map<string, boolean>} */
  const visibility = new Map();
  /** @param {import('../models/forms').FormField} field @returns {boolean} */
  function visible(field) {
    const previous = visibility.get(field.id);
    if (previous !== undefined) return previous;
    const condition = field.visibleWhen;
    const parent = condition ? byId.get(condition.field) : undefined;
    const result = !condition || (!!parent && visible(parent)
      && values[condition.field] === condition.equals);
    visibility.set(field.id, result);
    return result;
  }
  return schema.fields.filter(visible);
}

/** @param {FormSchema} schema @param {FormValues} values
 * @param {import('../models/forms').FormRuntime} [runtime]
 * @returns {import('../models/forms').ValidationResult} */
export function validateValues(schema, values, runtime = {}) {
  const initialized = initializeValues(schema, values);
  /** @type {Record<string, string>} */
  const errors = {};
  /** @type {Record<string, FieldValue>} */
  const active = {};
  visibleFields(schema, initialized).forEach((field) => {
    const value = initialized[field.id];
    active[field.id] = value;
    let empty;
    if (typeof value === 'boolean') empty = !value;
    else empty = field.type === 'password' ? value.length === 0 : !value.trim();
    if (empty) {
      if (field.required) errors[field.id] = field.requiredMessage ?? `${field.label} is required.`;
      return;
    }
    if (typeof value !== 'string') return;
    const invalidLength = (field.minLength !== undefined && value.length < field.minLength)
      || (field.maxLength !== undefined && value.length > field.maxLength);
    const invalidEmail = (field.type === 'email' || field.validator === 'email')
      && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value);
    const invalidDigits = field.validator === 'digits'
      && (!/^[0-9]+$/.test(value) || value.length < (field.validatorParams?.minDigits ?? 1)
        || value.length > (field.validatorParams?.maxDigits ?? 30));
    const invalidOption = field.optionsRef !== undefined
      && !(runtime[field.id]?.options ?? schema.optionSets[field.optionsRef])
        .some((option) => option.value === value);
    if (invalidLength || invalidEmail || invalidDigits || invalidOption) {
      errors[field.id] = field.invalidMessage ?? `Enter a valid value for ${field.label}.`;
    }
  });
  return Object.freeze({
    valid: Object.keys(errors).length === 0,
    errors: Object.freeze(errors),
    values: Object.freeze(active),
  });
}
