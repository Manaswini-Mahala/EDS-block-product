/* eslint-disable import/no-unresolved -- Query avoids the fixture's exact import-map override. */
import production from '../scripts/config/checkout.js?production';

export * from '../scripts/config/checkout.js?production';
export default production;

export const skuCommerceEnabled = true;
