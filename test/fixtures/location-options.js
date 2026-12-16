/* eslint-env node, es2021 */
import locationService from '../../scripts/services/location-service.js';

export function locationPayload(input) {
  const url = new URL(String(input));
  if (url.pathname.endsWith('/codes')) {
    return [
      { name: 'United States', code: 'US', dial_code: '+1' },
      { name: 'India', code: 'IN', dial_code: '+91' },
    ];
  }
  if (url.pathname.endsWith('/flag/images')) {
    return [
      {
        name: 'India',
        iso2: 'IN',
        iso3: 'IND',
        flag: 'https://upload.wikimedia.org/wikipedia/en/4/41/Flag_of_India.svg',
      },
      {
        name: 'United States',
        iso2: 'US',
        iso3: 'USA',
        flag: 'https://upload.wikimedia.org/wikipedia/en/a/a4/Flag_of_the_United_States.svg',
      },
    ];
  }
  const country = url.searchParams.get('country');
  if (url.pathname.endsWith('/states/q')) {
    return {
      name: country,
      iso2: country === 'India' ? 'IN' : 'US',
      states: country === 'India'
        ? [{ name: 'Maharashtra', state_code: 'MH' }, { name: 'Karnataka', state_code: 'KA' }]
        : [{ name: 'New York', state_code: 'NY' }, { name: 'California', state_code: 'CA' }],
    };
  }
  if (url.pathname.endsWith('/state/cities/q')) {
    return {
      Karnataka: ['Mysore', 'Bengaluru'],
      Maharashtra: ['Pune', 'Mumbai'],
      California: ['San Francisco', 'Los Angeles'],
      'New York': ['New York City', 'Buffalo'],
    }[url.searchParams.get('state')];
  }
  throw new Error(`Unexpected location request: ${url.pathname}`);
}

export function locationResponse(input) {
  return Response.json({ error: false, data: locationPayload(input) });
}

export async function seedLocationOptions() {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => locationResponse(input);
  try {
    await locationService.getCountries();
    await ['IN', 'US'].reduce(async (previous, country) => {
      await previous;
      const states = await locationService.getStates(country);
      await states.reduce(async (prior, state) => {
        await prior;
        await locationService.getCities(country, state.name);
      }, Promise.resolve());
    }, Promise.resolve());
  } finally { globalThis.fetch = original; }
}
