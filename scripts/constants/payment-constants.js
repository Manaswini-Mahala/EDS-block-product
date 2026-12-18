export const FICTIONAL_CARD_DETAILS = Object.freeze({
  number: Object.freeze(['4242424242424242', 'Enter the approved fictional card number 4242 4242 4242 4242.']),
  name: Object.freeze(['TEST USER', 'Enter the approved fictional cardholder name TEST USER.']),
  expiry: Object.freeze(['12/30', 'Enter the approved fictional expiry date 12/30.']),
  cvv: Object.freeze(['123', 'Enter the approved fictional CVV 123.']),
});

export const FICTIONAL_CARD_INSTRUCTIONS = 'Use the approved fictional card: 4242 4242 4242 4242, TEST USER, 12/30 and 123.';
export const DEMO_UPI_ID_PATTERN = Object.freeze(/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9]{1,31}$/);
export const DEMO_UPI_ID_MAX_LENGTH = 97;
export const DEMO_UPI_ID_PLACEHOLDER = 'demo@poc';
export const DEMO_UPI_ID_ERROR = 'Enter a UPI ID in name@handle format, for example demo@poc.';
export const PAYMENT_UUID_V4_PATTERN = Object.freeze(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
export const MAX_UPI_QR_DATA_URL_LENGTH = 44000;
