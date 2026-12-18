import { draftFieldTypes, draftLifetimeMs } from '../../config/checkout.js';
import createCheckoutDraftService from '../../services/checkout-draft-service.js';
import { initializeValues, isRecord } from '../../forms/validation.js';
import { formSchemaKey } from '../../forms/schema.js';
import {
  contactSchemaKey, prepareContactSchema, validateContactDetails, contactFullName,
} from '../../checkout/contact.js';
import {
  prepareAddressSchema, assertAddressGeography, applyAddressPatch, validateAddressDetails,
} from '../../checkout/address.js';

/** @typedef {import('../../models/product-discovery').ProductDiscoveryState} AppState */
/** @typedef {import('../../models/product-discovery').ProductSourceSelection} SourceSelection */
/** @typedef {import('../../models/product-discovery').ProductSource} ProductSource */
/** @typedef {import('../../models/forms').FormSchema} FormSchema */
/** @typedef {import('../../models/forms').FormValues} FormValues */
/** @typedef {import('../../models/checkout').CheckoutDraft} CheckoutDraft */
/** @typedef {import('../../models/checkout').CheckoutDraftBranch} DraftBranch */
/** @typedef {'contact' | 'deliveryAddress' | 'billingAddress'} DetailBranch */
/** @typedef {Pick<AppState, 'checkoutDetails' | 'checkoutDraft'>} DetailsState */
/** @typedef {{
 * branch: 'deliveryAddress' | 'billingAddress',
 * schema: FormSchema | null,
 * owners: Set<symbol>
 * }} AddressConfiguration */

/** @param {{
 * getState: () => AppState,
 * publishDetails: (changes: Partial<DetailsState>) => AppState,
 * resolveSourceSelection: () => SourceSelection
 * }} dependencies */
export default function createCheckoutDetailsCommands({
  getState, publishDetails: publish, resolveSourceSelection,
}) {
  const draftPersistence = createCheckoutDraftService();
  /** @type {ProductSource | null} */
  let draftSource = null;
  /** @type {CheckoutDraft | null} */
  let pendingDraft = null;
  /** @type {number | null} */
  let draftCreatedAt = null;
  /** @type {string | null} */
  let draftOrderId = null;
  let legacyContactName = '';
  /** @type {(ReturnType<typeof setTimeout> & { unref?: () => void }) | undefined} */
  let draftTimer;
  let draftSuppressed = false;
  let lastDraft = '';
  let draftClearPending = false;
  /** @type {Set<DetailBranch>} */
  const restoredBranches = new Set();
  /** @type {Set<DetailBranch | 'billingSameAsDelivery'>} */
  const editedBranches = new Set();
  /** @type {(branch: DetailBranch, schema: FormSchema | null) => void} */
  let restoreDraftBranch;
  /** @type {Set<symbol>} */
  const contactOwners = new Set();
  /** @type {FormSchema | null} */
  let contactSchema = null;
  /** @type {{ delivery: AddressConfiguration, billing: AddressConfiguration }} */
  const addressConfigurations = {
    delivery: { branch: 'deliveryAddress', schema: null, owners: new Set() },
    billing: { branch: 'billingAddress', schema: null, owners: new Set() },
  };

  /** @param {string} type */
  function addressConfiguration(type) {
    if (!Object.hasOwn(addressConfigurations, type)) throw new TypeError('Invalid Address type.');
    return addressConfigurations[/** @type {keyof typeof addressConfigurations} */ (type)];
  }

  /** @param {Partial<AppState['checkoutDraft']>} changes */
  function draftDiagnostic(changes) {
    return publish({
      checkoutDraft: Object.freeze({ ...getState().checkoutDraft, ...changes }),
    });
  }

  function expireDraft() {
    if (!draftSource || draftCreatedAt === null) return;
    if (Date.now() < draftCreatedAt + draftLifetimeMs) return;
    const result = draftPersistence.clear(draftSource);
    draftClearPending = result.status !== 'success';
    pendingDraft = null;
    legacyContactName = '';
    draftCreatedAt = null;
    draftOrderId = null;
    lastDraft = '';
    draftDiagnostic({ readStatus: 'expired', writeStatus: result.status, expiresAt: null });
  }

  function scheduleDraftExpiry() {
    clearTimeout(draftTimer);
    if (draftCreatedAt === null) return;
    draftTimer = setTimeout(
      expireDraft,
      Math.max(0, draftCreatedAt + draftLifetimeMs - Date.now()),
    );
    draftTimer.unref?.();
  }

  /** @param {DetailBranch} branch @param {FormSchema | null} schema */
  function draftBranch(branch, schema) {
    if (!schema) return pendingDraft?.[branch] ?? null;
    /** @type {Readonly<Record<string, string>>} */
    const allowed = draftFieldTypes[branch];
    const fields = schema.fields.filter((field) => allowed[field.id] === field.type);
    /** @type {{
     * fieldTypes: Record<string, import('../../models/forms').FieldType>,
     * values: Record<string, string | boolean>
     * }} */
    const result = {
      fieldTypes: Object.fromEntries(fields.map((field) => [field.id, field.type])),
      values: Object.fromEntries(fields.map((field) => [
        field.id, getState().checkoutDetails[branch][field.id],
      ])),
    };
    if (branch === 'contact' && legacyContactName) {
      result.fieldTypes.fullName = 'text';
      result.values.fullName = legacyContactName;
    }
    return result;
  }

  /** @param {string | null} [associatedOrderId] */
  function saveCustomerDraft(associatedOrderId) {
    if (!draftSource || draftSuppressed) return;
    expireDraft();
    if (associatedOrderId !== undefined && draftCreatedAt === null) return;
    const orderId = associatedOrderId === undefined ? draftOrderId : associatedOrderId;
    if (draftCreatedAt === null) draftCreatedAt = Date.now();
    const value = {
      version: /** @type {const} */ (3),
      source: draftSource,
      checkoutId: orderId,
      createdAt: draftCreatedAt,
      expiresAt: draftCreatedAt + draftLifetimeMs,
      contact: draftBranch('contact', contactSchema),
      deliveryAddress: draftBranch('deliveryAddress', addressConfigurations.delivery.schema),
      billingAddress: draftBranch('billingAddress', addressConfigurations.billing.schema),
      billingSameAsDelivery: getState().checkoutDetails.billingSameAsDelivery,
    };
    const serialized = JSON.stringify(value);
    if (serialized === lastDraft) { draftOrderId = orderId; return; }
    const result = draftPersistence.write(draftSource, value);
    if (result.status === 'success') {
      draftOrderId = orderId;
      lastDraft = serialized;
      draftClearPending = false;
    }
    scheduleDraftExpiry();
    draftDiagnostic({ writeStatus: result.status, expiresAt: value.expiresAt });
  }

  function initializeCheckoutDraft() {
    if (draftSource) { expireDraft(); return getState(); }
    const selection = resolveSourceSelection();
    if (!selection.explicit) throw new Error('Explicit source required for Checkout recovery.');
    draftSource = selection.source;
    const result = draftPersistence.read(draftSource);
    pendingDraft = result.data;
    legacyContactName = typeof pendingDraft?.contact?.values.fullName === 'string'
      ? pendingDraft.contact.values.fullName : '';
    draftCreatedAt = pendingDraft?.createdAt ?? null;
    draftOrderId = pendingDraft?.checkoutId ?? null;
    draftDiagnostic({ readStatus: result.status, expiresAt: pendingDraft?.expiresAt ?? null });
    restoreDraftBranch('contact', contactSchema);
    if (pendingDraft && !editedBranches.has('billingSameAsDelivery')) {
      publish({
        checkoutDetails: Object.freeze({
          ...getState().checkoutDetails, billingSameAsDelivery: pendingDraft.billingSameAsDelivery,
        }),
      });
    }
    restoreDraftBranch('deliveryAddress', addressConfigurations.delivery.schema);
    restoreDraftBranch('billingAddress', addressConfigurations.billing.schema);
    scheduleDraftExpiry();
    return getState();
  }

  function retryCheckoutDraft() {
    if (draftClearPending) {
      // Only a source-scoped clear attempt can set draftClearPending.
      const result = draftPersistence.clear(/** @type {ProductSource} */ (draftSource));
      draftClearPending = result.status !== 'success';
      return draftDiagnostic({ writeStatus: result.status });
    }
    if (draftCreatedAt === null && !editedBranches.size
      && ['storage-error', 'storage-unavailable'].includes(getState().checkoutDraft.readStatus)) {
      restoredBranches.clear();
      draftSource = null;
      return initializeCheckoutDraft();
    }
    if (draftCreatedAt !== null || editedBranches.size) saveCustomerDraft();
    return getState();
  }

  /** @param {string} orderId */
  function associateOrderDraft(orderId) {
    if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)) return false;
    if (!draftSource || draftCreatedAt === null) return false;
    expireDraft();
    if (draftCreatedAt === null) return false;
    if (draftOrderId === orderId) return true;
    saveCustomerDraft(orderId);
    return draftOrderId === orderId && getState().checkoutDraft.writeStatus === 'success';
  }

  /** @param {string} orderId */
  function getConfirmedDeliveryDetails(orderId) {
    if (!draftSource || draftOrderId !== orderId || draftCreatedAt === null) return null;
    expireDraft();
    if (draftCreatedAt === null) return null;
    const branch = addressConfigurations.delivery.schema
      ? draftBranch('deliveryAddress', addressConfigurations.delivery.schema)
      : pendingDraft?.deliveryAddress;
    return branch?.values ?? null;
  }

  /** @param {string} orderId */
  function getConfirmedContactDetails(orderId) {
    if (!draftSource || draftOrderId !== orderId || draftCreatedAt === null) return null;
    expireDraft();
    if (draftCreatedAt === null) return null;
    const branch = contactSchema ? draftBranch('contact', contactSchema) : pendingDraft?.contact;
    if (!branch?.values) return null;
    return Object.freeze({ fullName: contactFullName(branch.values) });
  }

  function getLegacyContactName() {
    return legacyContactName;
  }

  /** @param {FormSchema} source @param {symbol} owner */
  function initializeContactDetails(source, owner) {
    if (typeof owner !== 'symbol') throw new TypeError('A Contact instance token is required.');
    if (!resolveSourceSelection().explicit) {
      throw new TypeError('Contact requires an explicit catalogue source.');
    }
    const schema = prepareContactSchema(source);
    const same = contactSchema && contactSchemaKey(contactSchema) === contactSchemaKey(schema);
    if (!same && [...contactOwners].some((token) => token !== owner)) {
      throw new TypeError('Conflicting Contact configurations are active.');
    }
    const previous = getState().checkoutDetails.contact;
    if (typeof previous.fullName === 'string' && previous.fullName) {
      legacyContactName = previous.fullName;
    }
    const retained = Object.fromEntries(schema.fields.filter(
      (field) => Object.hasOwn(previous, field.id),
    ).map((field) => [field.id, previous[field.id]]));
    const values = initializeValues(schema, retained);
    contactSchema = schema;
    contactOwners.add(owner);
    const unchanged = Object.keys(previous).length === Object.keys(values).length
      && Object.keys(values).every((id) => values[id] === previous[id]);
    if (!unchanged) {
      publish({
        checkoutDetails: Object.freeze({ ...getState().checkoutDetails, contact: values }),
      });
    }
    restoreDraftBranch('contact', schema);
    return getState();
  }

  /** @param {symbol} owner */
  function releaseContactDetails(owner) {
    contactOwners.delete(owner);
  }

  function getContactSchema() {
    return contactSchema;
  }

  /** @param {FormValues} patch */
  function setContactDetails(patch) {
    if (!contactSchema) throw new Error('Initialize Contact configuration first.');
    if (!isRecord(patch)) throw new TypeError('Contact updates must be a value record.');
    if (Reflect.ownKeys(patch).some((id) => typeof id !== 'string'
      || !(/** @type {FormSchema} */ (contactSchema)).fields.some((field) => field.id === id))) {
      throw new TypeError('Unknown Contact field.');
    }
    const previous = getState().checkoutDetails.contact;
    const values = initializeValues(contactSchema, { ...previous, ...patch });
    if (Object.keys(values).every((id) => values[id] === previous[id])) return getState();
    if (!draftSuppressed) draftOrderId = null;
    publish({
      checkoutDetails: Object.freeze({ ...getState().checkoutDetails, contact: values }),
    });
    if (!draftSuppressed) { editedBranches.add('contact'); saveCustomerDraft(); }
    return getState();
  }

  function resetContactDetails() {
    if (!contactSchema) return getState();
    legacyContactName = '';
    return setContactDetails(initializeValues(contactSchema));
  }

  /** @param {FormSchema} source @param {symbol} owner @param {string} [type] */
  function initializeDeliveryAddressDetails(source, owner, type = 'delivery') {
    const configuration = addressConfiguration(type);
    const { branch, owners, schema: previousSchema } = configuration;
    if (typeof owner !== 'symbol') throw new TypeError('An Address instance token is required.');
    if (!resolveSourceSelection().explicit) {
      throw new TypeError('Address requires an explicit catalogue source.');
    }
    const schema = prepareAddressSchema(source);
    const same = previousSchema && formSchemaKey(previousSchema) === formSchemaKey(schema);
    if (!same && [...owners].some((token) => token !== owner)) {
      throw new TypeError('Conflicting Address configurations are active.');
    }
    const previous = getState().checkoutDetails[branch];
    const retained = Object.fromEntries(
      schema.fields.filter((field) => Object.hasOwn(previous, field.id))
        .map((field) => [field.id, previous[field.id]]),
    );
    const values = initializeValues(schema, retained);
    assertAddressGeography(values, false);
    configuration.schema = schema;
    owners.add(owner);
    const unchanged = Object.keys(previous).length === Object.keys(values).length
      && Object.keys(values).every((id) => values[id] === previous[id]);
    if (!unchanged) {
      publish({
        checkoutDetails: Object.freeze({ ...getState().checkoutDetails, [branch]: values }),
      });
    }
    restoreDraftBranch(branch, schema);
    return getState();
  }

  /** @param {symbol} owner @param {string} [type] */
  function releaseDeliveryAddressDetails(owner, type = 'delivery') {
    addressConfiguration(type).owners.delete(owner);
  }

  /** @param {string} [type] */
  function getDeliveryAddressSchema(type = 'delivery') {
    return addressConfiguration(type).schema;
  }

  /** @param {FormValues} patch @param {string} [type] */
  function setDeliveryAddressDetails(patch, type = 'delivery') {
    const { branch, schema } = addressConfiguration(type);
    if (!schema) throw new Error('Initialize Address configuration first.');
    const previous = getState().checkoutDetails[branch];
    const values = applyAddressPatch(schema, previous, patch, !draftSuppressed);
    if (Object.keys(values).every((id) => values[id] === previous[id])) return getState();
    if (!draftSuppressed) draftOrderId = null;
    publish({
      checkoutDetails: Object.freeze({ ...getState().checkoutDetails, [branch]: values }),
    });
    if (!draftSuppressed) { editedBranches.add(branch); saveCustomerDraft(); }
    return getState();
  }

  /** @param {string} [type] */
  function resetDeliveryAddressDetails(type = 'delivery') {
    const schema = getDeliveryAddressSchema(type);
    return schema ? setDeliveryAddressDetails(initializeValues(schema), type) : getState();
  }

  /** @param {boolean} value */
  function setBillingSameAsDelivery(value) {
    if (typeof value !== 'boolean') throw new TypeError('Billing preference must be boolean.');
    if (value === getState().checkoutDetails.billingSameAsDelivery) return getState();
    if (!draftSuppressed) draftOrderId = null;
    publish({
      checkoutDetails: Object.freeze({
        ...getState().checkoutDetails, billingSameAsDelivery: value,
      }),
    });
    if (!draftSuppressed) { editedBranches.add('billingSameAsDelivery'); saveCustomerDraft(); }
    return getState();
  }

  restoreDraftBranch = (branch, schema) => {
    if (!draftSource || !schema || restoredBranches.has(branch)) return;
    restoredBranches.add(branch);
    const saved = pendingDraft?.[branch];
    if (!saved || editedBranches.has(branch)) return;
    /** @type {Record<string, string | boolean>} */
    const values = {};
    let partial = false;
    Object.entries(saved.values).forEach(([id, value]) => {
      if (branch === 'contact' && id === 'fullName') return;
      const field = schema.fields.find((item) => item.id === id);
      if (!field || field.type !== saved.fieldTypes[id]) { partial = true; return; }
      const options = field.optionsRef ? schema.optionSets[field.optionsRef] : null;
      const dynamicGeography = branch !== 'contact' && ['country', 'state', 'city'].includes(id);
      values[id] = !dynamicGeography && options && value
        && !options.some((option) => option.value === value) ? '' : value;
      if (values[id] !== value) partial = true;
    });
    draftSuppressed = true;
    try {
      if (branch === 'contact') {
        setContactDetails(values);
        validateContactDetails(getState().checkoutDetails.contact, schema);
      } else {
        const type = branch === 'billingAddress' ? 'billing' : 'delivery';
        const {
          country, state: region, city, ...other
        } = values;
        setDeliveryAddressDetails(other, type);
        /** @type {const} */ (
          [['country', country], ['state', region], ['city', city]]
        ).forEach(([id, value]) => {
          if (value === undefined) return;
          try { setDeliveryAddressDetails({ [id]: value }, type); } catch { partial = true; }
        });
        validateAddressDetails(getState().checkoutDetails[branch], schema);
      }
    } finally { draftSuppressed = false; }
    if (partial) draftDiagnostic({ readStatus: 'partial' });
  };

  function clearCheckoutDetails() {
    if (!draftSource) return getState();
    draftOrderId = null;
    draftSuppressed = true;
    try {
      resetContactDetails(); resetDeliveryAddressDetails(); resetDeliveryAddressDetails('billing');
      setBillingSameAsDelivery(true);
    } finally { draftSuppressed = false; }
    clearTimeout(draftTimer);
    pendingDraft = null;
    legacyContactName = '';
    draftCreatedAt = null;
    draftOrderId = null;
    lastDraft = '';
    editedBranches.clear();
    const result = draftPersistence.clear(draftSource);
    draftClearPending = result.status !== 'success';
    return draftDiagnostic({ readStatus: 'empty', writeStatus: result.status, expiresAt: null });
  }

  return {
    initializeCheckoutDraft,
    retryCheckoutDraft,
    associateOrderDraft,
    getConfirmedDeliveryDetails,
    getConfirmedContactDetails,
    getLegacyContactName,
    initializeContactDetails,
    releaseContactDetails,
    getContactSchema,
    setContactDetails,
    resetContactDetails,
    initializeDeliveryAddressDetails,
    releaseDeliveryAddressDetails,
    getDeliveryAddressSchema,
    setDeliveryAddressDetails,
    resetDeliveryAddressDetails,
    setBillingSameAsDelivery,
    clearCheckoutDetails,
  };
}
