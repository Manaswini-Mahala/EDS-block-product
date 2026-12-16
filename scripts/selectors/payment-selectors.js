/* eslint-disable import/prefer-default-export */

/** @param {import('../models/currency').Money | null | undefined} first
 * @param {import('../models/currency').Money | null | undefined} second */
export function samePaymentMoney(first, second) {
  return !!first && !!second && first.currency === second.currency
    && first.fractionDigits === second.fractionDigits && first.minorUnits === second.minorUnits;
}
