export const skuCommerceEnabled = false;

export const shippingMethods = Object.freeze([
  Object.freeze({
    id: 'standard', name: 'Standard Delivery', estimate: '3-5 business days', priceMinor: 0,
  }),
  Object.freeze({
    id: 'express', name: 'Express Delivery', estimate: '1-2 business days', priceMinor: 999,
  }),
  Object.freeze({
    id: 'same-day', name: 'Same-Day Delivery', estimate: 'Same day', priceMinor: 1499,
  }),
]);

const addressFieldTypes = Object.freeze({
  addressLine1: 'text',
  addressLine2: 'text',
  country: 'select',
  state: 'select',
  city: 'select',
  postalCode: 'text',
});

export const draftFieldTypes = Object.freeze({
  contact: Object.freeze({
    firstName: 'text',
    lastName: 'text',
    fullName: 'text',
    email: 'email',
    dialCountry: 'select',
    mobile: 'tel',
  }),
  deliveryAddress: addressFieldTypes,
  billingAddress: addressFieldTypes,
});

export const draftLifetimeMs = 30 * 60 * 1000;

export default Object.freeze({
  canonicalCurrency: 'USD',
  taxBasisPoints: 1800,
  defaultShippingMethodId: 'standard',
  ruleRevision: 1,
  implementedSteps: Object.freeze(['cart', 'checkout', 'payment', 'order-confirmation']),
});
