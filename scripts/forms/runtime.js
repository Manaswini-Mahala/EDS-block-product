import { normalizeOptionSets } from './schema.js';
import { isRecord } from './validation.js';
import { locationOptionLimit } from '../services/location-service.js';
import { DEFAULT_FORM_OPTION_LIMIT } from '../constants/form-constants.js';

/** @param {import('../models/forms').FormSchema} schema
 * @param {unknown} input @returns {import('../models/forms').FormRuntime} */
export default function normalizeFieldRuntime(schema, input = {}) {
  if (!isRecord(input)) throw new TypeError('Invalid field runtime configuration.');
  return Object.freeze(Object.fromEntries(Reflect.ownKeys(input).map((id) => {
    const field = schema.fields.find((item) => item.id === id);
    const entry = typeof id === 'string' ? input[id] : undefined;
    if (!field || !isRecord(entry)
      || Reflect.ownKeys(entry).some((key) => !['options', 'disabled', 'readOnly', 'help'].includes(String(key)))
      || Reflect.ownKeys(entry).some((key) => typeof key !== 'string')
      || (Object.hasOwn(entry, 'disabled') && typeof entry.disabled !== 'boolean')
      || (Object.hasOwn(entry, 'readOnly') && (typeof entry.readOnly !== 'boolean'
        || !['text', 'email', 'tel', 'password', 'date'].includes(field.type)))
      || (Object.hasOwn(entry, 'help') && (typeof entry.help !== 'string' || entry.help.length > 500))) {
      throw new TypeError('Invalid or unknown runtime field.');
    }
    const result = { ...entry };
    if (Object.hasOwn(entry, 'options')) {
      if (!['select', 'radio'].includes(field.type) || !Array.isArray(entry.options)) {
        throw new TypeError('Runtime options require a choice field and an array.');
      }
      result.options = entry.options.length
        ? normalizeOptionSets(
          { runtime: entry.options },
          field.type === 'select' && ['state', 'city'].includes(field.id)
            ? locationOptionLimit : DEFAULT_FORM_OPTION_LIMIT,
        ).runtime
        : Object.freeze([]);
    }
    return [id, Object.freeze(result)];
  })));
}
