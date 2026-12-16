import { countries } from './countries.js';

// Legacy schema providers and saved-ID mappings; active dropdowns use Location Service data.
export const states = Object.freeze([
  { id: 'IN-KA', countryId: 'IN', name: 'Karnataka' },
  { id: 'IN-MH', countryId: 'IN', name: 'Maharashtra' },
  { id: 'US-CA', countryId: 'US', name: 'California' },
  { id: 'US-NY', countryId: 'US', name: 'New York' },
].map((record) => Object.freeze(record)));

export const cities = Object.freeze([
  { id: 'IN-KA-BLR', stateId: 'IN-KA', name: 'Bengaluru' },
  { id: 'IN-KA-MYS', stateId: 'IN-KA', name: 'Mysuru' },
  { id: 'IN-MH-MUM', stateId: 'IN-MH', name: 'Mumbai' },
  { id: 'IN-MH-PNQ', stateId: 'IN-MH', name: 'Pune' },
  { id: 'US-CA-LAX', stateId: 'US-CA', name: 'Los Angeles' },
  { id: 'US-CA-SFO', stateId: 'US-CA', name: 'San Francisco' },
  { id: 'US-NY-NYC', stateId: 'US-NY', name: 'New York City' },
  { id: 'US-NY-BUF', stateId: 'US-NY', name: 'Buffalo' },
].map((record) => Object.freeze(record)));

/** @param {readonly {id: string, name: string}[]} records */
function options(records) {
  return Object.freeze(records.map((record) => Object.freeze({
    value: record.id, label: record.name,
  })));
}

export const addressOptionProviders = Object.freeze({
  countries: options(countries), states: options(states), cities: options(cities),
});

/** @param {unknown} countryId */
export function stateOptions(countryId) {
  return options(states.filter((record) => record.countryId === countryId));
}

/** @param {unknown} stateId */
export function cityOptions(stateId) {
  return options(cities.filter((record) => record.stateId === stateId));
}
