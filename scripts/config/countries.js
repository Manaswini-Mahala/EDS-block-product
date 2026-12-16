export const supportedCountryCodes = Object.freeze(['IN', 'US']);

export const countries = Object.freeze([
  Object.freeze({ id: 'IN', name: 'India', dialCode: '+91' }),
  Object.freeze({ id: 'US', name: 'United States', dialCode: '+1' }),
]);

export const dialCountryOptions = Object.freeze({
  'dial-countries': Object.freeze(countries.map((country) => Object.freeze({
    value: country.id, label: `${country.dialCode} (${country.name})`,
  }))),
});
