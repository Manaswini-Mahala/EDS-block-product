import { createConfigurationLoader } from '../forms/loader.js';
import { initializeValues } from '../forms/validation.js';
import { resolveConfigurationUrl } from '../utils/configuration-loader.js';
import { buildCommerceUrl, readCommerceRoute } from '../utils/product-navigation.js';
import readProductSource from '../config/product-source.js';
import { dialCountryOptions } from '../config/countries.js';
import { addressOptionProviders } from '../config/address-geography.js';
import loadShippingPresentation from '../config/shipping-presentation.js';
import { draftFieldTypes } from '../config/checkout.js';
import { validateContactDetails } from './contact.js';
import { validateAddressDetails, loadAddressLocations } from './address.js';

const MAX_CHECKOUT_DOCUMENT_BYTES = 262144;
const CHECKOUT_DOCUMENT_TIMEOUT_MS = 10000;

/** @param {Document} document @param {string | URL} url
 * @param {import('../models/product-discovery').ProductSource} source */
export function readCheckoutDefinition(document, url, source) {
  const route = readCommerceRoute(url, readProductSource(document));
  if (route.status !== 'selected' || route.step !== 'checkout' || route.source !== source) {
    throw new TypeError('Checkout source metadata does not match.');
  }
  const definitions = /** @type {Record<string, string>} */ ({});
  [['contact', 'contact-information', 'fields'], ['address', 'delivery-address', 'fields'],
    ['shipping', 'shipping-method', 'methods']].forEach(([role, name, reference]) => {
    const blocks = document.querySelectorAll(`main .${name}`);
    if (blocks.length !== 1) {
      throw new TypeError(`Checkout ${role} configuration must be unique (${blocks.length}).`);
    }
    const rows = /** @type {Map<string, Element>} */ (new Map());
    Array.from(blocks[0].children).forEach((row) => {
      const cells = Array.from(row.children);
      const key = cells[0]?.textContent?.trim().toLowerCase();
      if (typeof key !== 'string' || cells.length !== 2 || rows.has(key)
        || !['heading', 'description', 'schema version', reference,
          ...(role === 'address' ? ['address type'] : [])].includes(key)) {
        throw new TypeError('Invalid Checkout configuration rows.');
      }
      rows.set(key, cells[1]);
    });
    const links = rows.get(reference)?.querySelectorAll('a[href]');
    if (role === 'address' && rows.has('address type')
      && rows.get('address type')?.textContent?.trim() !== 'delivery') {
      throw new TypeError('Checkout requires a delivery Address configuration.');
    }
    if (!rows.get('heading')?.textContent?.trim() || !rows.has('description')
      || rows.get('schema version')?.textContent?.trim() !== '1' || links?.length !== 1) {
      throw new TypeError('Incomplete Checkout configuration.');
    }
    definitions[role] = resolveConfigurationUrl(links[0].getAttribute('href') ?? '', url);
  });
  return Object.freeze(definitions);
}

/** @param {import('../models/checkout').PaymentEntryState} state @param {number} [now] */
export function paymentDraftReady(state, now = Date.now(), billingRequired = false) {
  const app = state.getState();
  const draft = app.checkoutDraft;
  if (!draft || draft.expiresAt === null || draft.expiresAt <= now
    || !['idle', 'success'].includes(draft.writeStatus)
    || (draft.writeStatus !== 'success'
      && ['storage-error', 'storage-unavailable', 'invalid-data'].includes(draft.readStatus))) return false;
  /** @typedef {'contact'|'deliveryAddress'|'billingAddress'} DraftRole */
  /** @type {Array<readonly [DraftRole, import('../models/forms').FormSchema|null,
   * typeof validateContactDetails]>} */
  const branches = [['contact', state.getContactSchema(), validateContactDetails],
    ['deliveryAddress', state.getDeliveryAddressSchema(), validateAddressDetails]];
  if (billingRequired && !app.checkoutDetails.billingSameAsDelivery) {
    branches.push(['billingAddress', state.getDeliveryAddressSchema('billing'), validateAddressDetails]);
  }
  return branches.every(([branch, schema, validate]) => {
    if (!schema) return false;
    const values = app.checkoutDetails[branch];
    const allowed = /** @type {Readonly<Record<string, string>>} */ (draftFieldTypes[branch]);
    const saved = Object.fromEntries(schema.fields
      .filter((field) => allowed[field.id] === field.type)
      .map((field) => [field.id, values[field.id]]));
    return validate(initializeValues(schema, saved), schema).valid;
  });
}

/** @param {import('../models/checkout').PaymentEntryOptions} settings */
export default function createPaymentEntry({
  state, document, source,
  fetchImpl = (...args) => fetch(...args), loadFields,
  loadShipping = loadShippingPresentation,
}) {
  const owner = Symbol('Payment schemas');
  /** @type {Promise<void> | null} */
  let pending = null;
  /** @type {AbortController | undefined} */
  let controller;
  let generation = 0;
  let status = 'idle';
  /** @param {number} current */
  async function recover(current) {
    const requestController = new AbortController();
    controller = requestController;
    const timer = setTimeout(() => requestController.abort(), CHECKOUT_DOCUMENT_TIMEOUT_MS);
    const url = new URL(buildCommerceUrl('checkout', source), document.location.href);
    try {
      const response = await fetchImpl(url.href, {
        signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
      });
      if (!response.ok || (response.url && response.url !== url.href)
        || Number(response.headers.get('content-length')) > MAX_CHECKOUT_DOCUMENT_BYTES) throw new Error('Checkout unavailable.');
      const text = await response.text();
      if (new TextEncoder().encode(text).length > MAX_CHECKOUT_DOCUMENT_BYTES
        || controller.signal.aborted) {
        throw new Error('Checkout document unavailable.');
      }
      const parsed = new DOMParser().parseFromString(text, 'text/html');
      const settings = readCheckoutDefinition(parsed, url, source);
      const readFields = loadFields ?? createConfigurationLoader({ fetchImpl, baseUrl: url });
      const [contact, address] = await Promise.all([
        readFields(settings.contact, { optionProviders: dialCountryOptions }),
        readFields(settings.address, { optionProviders: addressOptionProviders }),
        loadShipping(settings.shipping),
      ]);
      if (current !== generation || controller.signal.aborted) throw new Error('Entry superseded.');
      state.initializeCheckoutDraft();
      state.initializeContactDetails(contact, owner);
      state.initializeDeliveryAddressDetails(address, owner);
      await loadAddressLocations(state.getState().checkoutDetails.deliveryAddress);
      if (current !== generation || requestController.signal.aborted) throw new Error('Entry superseded.');
      status = 'ready';
    } finally { clearTimeout(timer); }
  }
  return {
    getStatus: () => status,
    load() {
      if (pending) return pending;
      generation += 1;
      status = 'loading';
      pending = recover(generation).catch((error) => {
        status = 'error';
        throw error;
      }).finally(() => { pending = null; });
      return pending;
    },
    dispose() {
      generation += 1;
      controller?.abort();
      state.releaseContactDetails(owner);
      state.releaseDeliveryAddressDetails(owner);
      status = 'idle';
    },
  };
}
