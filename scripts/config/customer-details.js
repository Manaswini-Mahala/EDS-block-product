export const customerIdentityLimits = Object.freeze({
  maximumNameLength: 100, maximumEmailLength: 254, maximumEmailLocalLength: 64,
});
export const nationalMobilePatterns = Object.freeze({
  IN: /^[6-9][0-9]{9}$/, US: /^[2-9][0-9]{2}[2-9][0-9]{6}$/,
});
export const postalCodePatterns = Object.freeze({
  IN: /^[1-9][0-9]{5}$/, US: /^[0-9]{5}(-[0-9]{4})?$/,
});
export const deliveryAddressLimits = Object.freeze({
  line1: 160, line2: 160, city: 80, region: 80, postalCode: 20, countryCode: 2,
});
