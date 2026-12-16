import { supportedCountryCodes } from '../config/countries.js';

export const locationApiBaseUrl = 'https://countriesnow.space/api/v0.1';
export const locationOptionLimit = 5000;
const responseLimit = 2 * 1024 * 1024;

export class LocationServiceError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'LocationServiceError';
  }
}

/** @param {unknown} value @returns {Record<string, unknown>} */
function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new LocationServiceError('Invalid location response.');
  }
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {unknown} value @returns {string} */
function name(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128
    || /\p{Cc}/u.test(value) || ['constructor', 'prototype', '__proto__'].includes(value.trim())) {
    throw new LocationServiceError('Invalid location name.');
  }
  return value.trim().normalize('NFC');
}

/** @param {unknown} value @returns {unknown[]} */
function list(value) {
  if (!Array.isArray(value) || value.length > locationOptionLimit) {
    throw new LocationServiceError('Invalid or oversized location list.');
  }
  return value;
}

/** @template {{name: string}} Item @param {Item[]} values @returns {readonly Readonly<Item>[]} */
function sorted(values) {
  return Object.freeze(values.sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((value) => Object.freeze(value)));
}

/**
 * @param {{fetchImpl?: typeof fetch, supportedCountries?: readonly string[],
 * timeoutMs?: number}} [settings]
 */
export function createLocationService({
  fetchImpl = (...args) => fetch(...args),
  supportedCountries = supportedCountryCodes,
  timeoutMs = 10000,
} = {}) {
  if (!supportedCountries.length || supportedCountries.length > 32
    || new Set(supportedCountries).size !== supportedCountries.length
    || supportedCountries.some((code) => !/^[A-Z]{2}$/.test(code))
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new TypeError('Invalid location service configuration.');
  }
  /**
   * @typedef {{name: string, iso2: string, iso3: string,
   * dialCode: string, flagUrl: string}} Country
   */
  /** @typedef {{name: string, id: string, stateCode: string}} State */
  /** @type {readonly Readonly<Country>[] | undefined} */
  let countries;
  /** @type {Promise<readonly Readonly<Country>[]> | undefined} */
  let pendingCountries;
  /** @type {Map<string, Record<string, unknown>> | undefined} */
  let codesCache;
  /** @type {Map<string, Record<string, unknown>> | undefined} */
  let flagsCache;
  /** @type {Map<string, readonly Readonly<State>[]>} */
  const states = new Map();
  /** @type {Map<string, readonly string[]>} */
  const cities = new Map();
  /** @type {Map<string, Promise<unknown>>} */
  const requests = new Map();

  /** @template Value @param {string} path @param {(data: unknown) => Value} normalize
   * @returns {Promise<Value>} */
  function request(path, normalize) {
    const pending = requests.get(path);
    if (pending) return /** @type {Promise<Value>} */ (pending);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const promise = (async () => {
      try {
        const response = await fetchImpl(`${locationApiBaseUrl}${path}`, {
          credentials: 'omit', signal: controller.signal,
        });
        if (!response.ok || Number(response.headers.get('content-length')) > responseLimit) {
          throw new LocationServiceError('Location provider is unavailable.');
        }
        const text = await response.text();
        if (controller.signal.aborted) throw new LocationServiceError('Location request timed out. Please retry.');
        if (new TextEncoder().encode(text).length > responseLimit) {
          throw new LocationServiceError('Location response is too large.');
        }
        const payload = record(JSON.parse(text));
        if (payload.error !== false || !Object.hasOwn(payload, 'data')) {
          throw new LocationServiceError('Location provider returned invalid data.');
        }
        return normalize(payload.data);
      } catch (error) {
        if (controller.signal.aborted) throw new LocationServiceError('Location request timed out. Please retry.');
        if (error instanceof LocationServiceError) throw error;
        throw new LocationServiceError('Location options could not be loaded. Please retry.');
      }
    })().finally(() => {
      clearTimeout(timer);
      requests.delete(path);
    });
    requests.set(path, promise);
    return promise;
  }

  /** @param {unknown} data @param {'code'|'iso2'} key
   * @returns {Map<string, Record<string, unknown>>} */
  function countryRecords(data, key) {
    const records = list(data).map(record);
    return new Map(supportedCountries.map((iso2) => {
      const matches = records.filter((item) => item[key] === iso2);
      const unique = new Map(matches.map((item) => [
        JSON.stringify(key === 'code' ? [item.name, item.dial_code] : [item.iso3, item.flag]), item,
      ]));
      if (unique.size !== 1) throw new LocationServiceError('Supported country metadata is missing or ambiguous.');
      const item = [...unique.values()][0];
      if (key === 'code') {
        name(item.name);
        if (typeof item.dial_code !== 'string' || !/^\+[0-9]{1,4}$/.test(item.dial_code.replace(/\s/g, ''))) {
          throw new LocationServiceError('Invalid dialing code.');
        }
      } else {
        if (typeof item.iso3 !== 'string' || !/^[A-Z]{3}$/.test(item.iso3)
          || typeof item.flag !== 'string' || item.flag.length > 2048) {
          throw new LocationServiceError('Invalid country flag metadata.');
        }
        let url;
        try { url = new URL(item.flag); } catch { throw new LocationServiceError('Invalid country flag URL.'); }
        if (url.protocol !== 'https:' || url.username || url.password) {
          throw new LocationServiceError('Invalid country flag URL.');
        }
      }
      return [iso2, item];
    }));
  }

  function getCountries() {
    if (countries) return Promise.resolve(countries);
    if (pendingCountries) return pendingCountries;
    pendingCountries = (async () => {
      codesCache ??= await request('/countries/codes', (data) => countryRecords(data, 'code'));
      flagsCache ??= await request('/countries/flag/images', (data) => countryRecords(data, 'iso2'));
      const codes = codesCache;
      const flags = flagsCache;
      const result = supportedCountries.map((iso2) => {
        const code = codes.get(iso2);
        const flag = flags.get(iso2);
        if (!code || !flag) throw new LocationServiceError('Missing country metadata.');
        const dialCode = typeof code.dial_code === 'string' ? code.dial_code.replace(/\s/g, '') : '';
        if (!/^\+[0-9]{1,4}$/.test(dialCode)
          || typeof flag.iso3 !== 'string' || !/^[A-Z]{3}$/.test(flag.iso3)) {
          throw new LocationServiceError('Invalid country codes.');
        }
        const url = new URL(String(flag.flag));
        if (url.protocol !== 'https:' || url.username || url.password) {
          throw new LocationServiceError('Invalid country flag URL.');
        }
        return {
          name: name(code.name), iso2, iso3: flag.iso3, dialCode, flagUrl: url.href,
        };
      });
      if (new Set(result.map((item) => item.name)).size !== result.length) {
        codesCache = undefined;
        throw new LocationServiceError('Ambiguous country names.');
      }
      countries = sorted(result);
      return countries;
    })().finally(() => { pendingCountries = undefined; });
    return pendingCountries;
  }

  /** @param {unknown} country */
  async function countryRecord(country) {
    if (typeof country !== 'string' || !supportedCountries.includes(country)) {
      throw new LocationServiceError('Choose a supported country.');
    }
    const found = (await getCountries()).find((item) => item.iso2 === country);
    if (!found) throw new LocationServiceError('Country metadata is unavailable.');
    return found;
  }

  /** @param {unknown} country */
  async function getStates(country) {
    const selected = await countryRecord(country);
    const cached = states.get(selected.iso2);
    if (cached) return cached;
    return request(`/countries/states/q?country=${encodeURIComponent(selected.name)}`, (data) => {
      const payload = record(data);
      if (payload.iso2 !== selected.iso2) throw new LocationServiceError('Location country mismatch.');
      /** @type {Map<string, State>} */
      const unique = new Map();
      list(payload.states).forEach((value) => {
        const item = record(value);
        const stateName = name(item.name);
        if (typeof item.state_code !== 'string' || !/^[A-Za-z0-9-]{1,16}$/.test(item.state_code)) {
          throw new LocationServiceError('Invalid state code.');
        }
        const state = { name: stateName, id: `${selected.iso2}-${item.state_code}`, stateCode: item.state_code };
        const previous = unique.get(stateName);
        if (previous && previous.id !== state.id) throw new LocationServiceError('Ambiguous state name.');
        unique.set(stateName, state);
      });
      const result = sorted([...unique.values()]);
      if (!result.length) throw new LocationServiceError('No states are available for this country.');
      states.set(selected.iso2, result);
      return result;
    });
  }

  /** @param {unknown} country @param {unknown} state */
  async function getCities(country, state) {
    const selected = await countryRecord(country);
    const regions = await getStates(country);
    const region = regions.find((item) => item.name === state);
    if (!region) throw new LocationServiceError('Choose a state in the selected country.');
    const key = JSON.stringify([selected.iso2, region.name]);
    const cached = cities.get(key);
    if (cached) return cached;
    return request(`/countries/state/cities/q?country=${encodeURIComponent(selected.name)}&state=${encodeURIComponent(region.name)}`, (data) => {
      const result = Object.freeze([...new Set(list(data).map(name))].sort((a, b) => a.localeCompare(b, 'en')));
      if (!result.length) throw new LocationServiceError('No cities are available for this state.');
      cities.set(key, result);
      return result;
    });
  }

  return Object.freeze({
    getCountries,
    getStates,
    getCities,
    peekCountries: () => countries,
    /** @param {unknown} country */
    peekStates: (country) => states.get(String(country)),
    /** @param {unknown} country @param {unknown} state */
    peekCities: (country, state) => cities.get(JSON.stringify([country, state])),
  });
}

const locationService = createLocationService();
export default locationService;
