import {
  fieldColumns, normalizeConfiguration, normalizeOptionSets, requiredFieldColumns,
} from './schema.js';
import { isRecord, isSafeId } from './validation.js';
import { MAX_FORM_FIELDS } from '../constants/form-constants.js';
import {
  createConfigurationReader, resolveConfigurationUrl, sheetRows,
} from '../utils/configuration-loader.js';

export { resolveConfigurationUrl };

/** @typedef {import('../models/forms').FormSchema} FormSchema */
/** @typedef {import('../models/forms').OptionSets} OptionSets */
/** @typedef {{optionsRef?: string, schemaVersion?: number,
 * optionProviders?: OptionSets}} LoadOptions */

/** @param {unknown} value */
function sheetInteger(value) {
  if (typeof value !== 'number'
    && (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value))) {
    throw new TypeError('Sheet number must be a nonnegative integer.');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new TypeError('Sheet number must be a nonnegative safe integer.');
  }
  return parsed;
}

/** @param {Record<string, unknown>} row */
function normalizeSheetField(row) {
  /** @type {Record<string, unknown>} */
  const result = {};
  Object.entries(row).forEach(([key, value]) => {
    if (!requiredFieldColumns.includes(key) && value === '') return;
    if (key === 'required' || (key === 'defaultValue' && row.type === 'checkbox')) {
      if (value !== 'true' && value !== 'false' && typeof value !== 'boolean') {
        throw new TypeError('Sheet boolean must be true or false.');
      }
      result[key] = value === true || value === 'true';
    } else if (['order', 'span', 'minLength', 'maxLength'].includes(key)) {
      result[key] = sheetInteger(value);
    } else if (key === 'validatorParams' || key === 'visibleWhen') {
      if (typeof value !== 'string') throw new TypeError('Structured sheet cells must be JSON text.');
      result[key] = JSON.parse(value);
    } else {
      result[key] = value;
    }
  });
  return result;
}

/** @param {unknown} input */
function normalizeOptionsDocument(input) {
  if (isRecord(input) && input[':type'] === 'sheet') {
    const rows = sheetRows(input, ['setId', 'value', 'label', 'order'], ['setId', 'value', 'label', 'order'], 2000);
    /** @type {Record<string, {value: string, label: string, order: number}[]>} */
    const sets = {};
    rows.forEach((row) => {
      if (!isSafeId(row.setId) || typeof row.value !== 'string' || typeof row.label !== 'string') {
        throw new TypeError('Invalid options sheet row.');
      }
      const order = sheetInteger(row.order);
      const options = sets[row.setId] ?? [];
      if (options.some((option) => option.order === order)) {
        throw new TypeError('Duplicate option order.');
      }
      options.push({ value: row.value, label: row.label, order });
      sets[row.setId] = options;
    });
    return Object.fromEntries(Object.entries(sets).map(([id, options]) => {
      const ordered = options.sort((left, right) => left.order - right.order)
        .map(({ value, label }) => ({ value, label }));
      return [id, ordered];
    }));
  }
  if (!isRecord(input) || input.version !== 1 || !isRecord(input.optionSets)
    || Object.keys(input).length !== 2) throw new TypeError('Invalid options document.');
  return input.optionSets;
}

/** @param {unknown} fields @param {unknown} [options] @param {number} [version]
 * @param {OptionSets} [providersInput]
 * @returns {FormSchema} */
export function normalizeConfigurationDocuments(fields, options, version = 1, providersInput = {}) {
  if (version !== 1) throw new TypeError('Unsupported requested form schema version.');
  const providers = normalizeOptionSets(providersInput);
  /** @param {unknown} raw */
  function normalize(raw) {
    if (isRecord(raw) && Object.hasOwn(raw, 'optionSets')) {
      const authored = normalizeOptionSets(raw.optionSets);
      Object.keys(providers).forEach((id) => {
        if (Object.hasOwn(authored, id)
          && JSON.stringify(authored[id]) !== JSON.stringify(providers[id])) {
          throw new TypeError('Conflicting option provider definitions.');
        }
      });
    }
    return normalizeConfiguration(raw, providers);
  }
  const optionSets = options === undefined ? undefined : normalizeOptionsDocument(options);
  if (isRecord(fields) && fields[':type'] === 'sheet') {
    const rows = sheetRows(fields, fieldColumns, requiredFieldColumns, MAX_FORM_FIELDS);
    return normalize({
      version, fields: rows.map(normalizeSheetField), optionSets: optionSets ?? {},
    });
  }
  if (optionSets !== undefined) {
    if (!isRecord(fields) || Object.hasOwn(fields, 'optionSets')) {
      throw new TypeError('Use either inline or referenced option sets, not both.');
    }
    return normalize({ ...fields, optionSets });
  }
  return normalize(fields);
}

/** @param {{fetchImpl?: typeof fetch, baseUrl?: string | URL, timeoutMs?: number}} [settings] */
export function createConfigurationLoader({
  fetchImpl = (...args) => fetch(...args), baseUrl, timeoutMs = 10000,
} = {}) {
  const readDocument = createConfigurationReader({ fetchImpl, timeoutMs });
  /** @type {Map<string, Promise<FormSchema>>} */
  const configurations = new Map();
  /** @param {string} url */
  function fetchDocument(url) {
    return readDocument(url, url);
  }
  /** @param {string} reference @param {LoadOptions} [options] */
  return function loadConfiguration(reference, options = {}) {
    const { optionsRef, schemaVersion = 1 } = options;
    const providers = normalizeOptionSets(options.optionProviders === undefined
      ? {} : options.optionProviders);
    const base = baseUrl ?? document.location.href;
    const url = resolveConfigurationUrl(reference, base);
    const optionsUrl = optionsRef === undefined
      ? undefined : resolveConfigurationUrl(optionsRef, base);
    if (schemaVersion !== 1) throw new TypeError('Unsupported requested form schema version.');
    const providerKey = Object.keys(providers).sort().map((id) => [id, providers[id]]);
    const key = JSON.stringify([url, optionsUrl, schemaVersion, providerKey]);
    let request = configurations.get(key);
    if (!request) {
      const documents = [fetchDocument(url), optionsUrl ? fetchDocument(optionsUrl) : undefined];
      request = Promise.all(documents)
        .then((loaded) => normalizeConfigurationDocuments(
          loaded[0],
          loaded[1],
          schemaVersion,
          providers,
        ))
        .catch((error) => { configurations.delete(key); throw error; });
      configurations.set(key, request);
    }
    return request;
  };
}

export default createConfigurationLoader();
