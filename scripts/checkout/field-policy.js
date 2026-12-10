const sensitive = /password|passphrase|passcode|cvv|cvc|credit.?card|debit.?card|card.?number|government|passport|social.?security|\bssn\b|aadhaar|aadhar|tax.?id|bank.?account|routing.?number|payment.?pin|security.?code|medical|biometric|access.?token/i;

/** @param {readonly import('../models/forms').FormField[]} fields */
export default function assertFieldPurposes(fields) {
  fields.forEach((field) => {
    if (sensitive.test(`${field.id} ${field.label} ${field.help ?? ''}`)) {
      throw new TypeError('Sensitive or unrelated data collection is not permitted.');
    }
  });
}
