import { draftFieldTypes, draftLifetimeMs } from '../../config/checkout.js';
import createCheckoutDraftService from '../../services/checkout-draft-service.js';
import { productSources, isProductSource } from '../../config/product-sources.js';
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
  let ownerCustomerId = '';
  let accessManaged = false;
  let accessSuspended = false;
  let deliveryRevision = 0;
  let contactRevision = 0;
  /** @type {Set<string>} */
  const editedContactFields = new Set();
  /** @type {WeakSet<import('../../models/checkout').CheckoutContactTarget>} */
  const contactTargets = new WeakSet();
  /** @type {WeakSet<import('../../models/checkout').CheckoutAddressTarget>} */
  const deliveryTargets = new WeakSet();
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
    if (!draftSource || draftSuppressed || !ownerCustomerId || accessSuspended) return;
    expireDraft();
    if (associatedOrderId !== undefined && draftCreatedAt === null) return;
    const orderId = associatedOrderId === undefined ? draftOrderId : associatedOrderId;
    if (draftCreatedAt === null) draftCreatedAt = Date.now();
    const value = {
      version: /** @type {const} */ (4),
      ownerCustomerId,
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

  /** @param {string} [customerId] */
  function initializeCheckoutDraft(customerId) {
    if (customerId !== undefined) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(customerId)) {
        throw new TypeError('Verified Checkout customer required.');
      }
      if (ownerCustomerId && ownerCustomerId !== customerId) {
        throw new TypeError('Clear Checkout details before changing customer.');
      }
      ownerCustomerId = customerId;
      accessManaged = true;
      accessSuspended = false;
    }
    if (!ownerCustomerId || accessSuspended) return getState();
    if (draftSource) { expireDraft(); return getState(); }
    const selection = resolveSourceSelection();
    if (!selection.explicit) throw new Error('Explicit source required for Checkout recovery.');
    draftSource = selection.source;
    const result = draftPersistence.read(draftSource, ownerCustomerId);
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
    if (accessSuspended || !ownerCustomerId || !draftSource
      || draftCreatedAt === null) return false;
    expireDraft();
    if (draftCreatedAt === null) return false;
    if (draftOrderId === orderId) return true;
    saveCustomerDraft(orderId);
    return draftOrderId === orderId && getState().checkoutDraft.writeStatus === 'success';
  }

  /** @param {string} orderId */
  function getConfirmedDeliveryDetails(orderId) {
    if (accessSuspended || !ownerCustomerId || !draftSource
      || draftOrderId !== orderId || draftCreatedAt === null) return null;
    expireDraft();
    if (draftCreatedAt === null) return null;
    const branch = addressConfigurations.delivery.schema
      ? draftBranch('deliveryAddress', addressConfigurations.delivery.schema)
      : pendingDraft?.deliveryAddress;
    return branch?.values ?? null;
  }

  /** @param {string} orderId */
  function getConfirmedContactDetails(orderId) {
    if (accessSuspended || !ownerCustomerId || !draftSource
      || draftOrderId !== orderId || draftCreatedAt === null) return null;
    expireDraft();
    if (draftCreatedAt === null) return null;
    const branch = contactSchema ? draftBranch('contact', contactSchema) : pendingDraft?.contact;
    if (!branch?.values) return null;
    return Object.freeze({ fullName: contactFullName(branch.values) });
  }

  function getLegacyContactName() {
    return accessSuspended ? '' : legacyContactName;
  }

  function requireAccess() {
    if (accessManaged && accessSuspended && !draftSuppressed) {
      throw new Error('Checkout session verification required.');
    }
  }

  /** @param {FormSchema} source @param {symbol} owner */
  function initializeContactDetails(source, owner) {
    requireAccess();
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
    requireAccess();
    if (!contactSchema) throw new Error('Initialize Contact configuration first.');
    if (!isRecord(patch)) throw new TypeError('Contact updates must be a value record.');
    if (Reflect.ownKeys(patch).some((id) => typeof id !== 'string'
      || !(/** @type {FormSchema} */ (contactSchema)).fields.some((field) => field.id === id))) {
      throw new TypeError('Unknown Contact field.');
    }
    const previous = getState().checkoutDetails.contact;
    const values = initializeValues(contactSchema, { ...previous, ...patch });
    if (!draftSuppressed) Object.keys(patch).forEach((id) => editedContactFields.add(id));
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

  /** @returns {import('../../models/checkout').CheckoutContactTarget} */
  function captureContactTarget() {
    const schema = contactSchema;
    const customer = ownerCustomerId;
    const source = draftSource;
    const revision = contactRevision;
    const target = Object.freeze({
      isCurrent: () => !!customer && !!source && !!schema && !accessSuspended
        && ownerCustomerId === customer && draftSource === source && contactSchema === schema
        && contactRevision === revision && contactOwners.size > 0,
    });
    contactTargets.add(target);
    return target;
  }

  /** @param {FormValues} patch
   * @param {import('../../models/checkout').CheckoutContactTarget} target
   * @returns {'applied' | 'preserved' | 'retired'} */
  function populateContactDetails(patch, target) {
    if (!contactTargets.has(target)) throw new TypeError('Capture a Contact target first.');
    if (!target.isCurrent()) return 'retired';
    requireAccess();
    if (!contactSchema || !isRecord(patch)
      || Object.keys(patch).some((id) => !contactSchema?.fields.some((field) => field.id === id))) {
      throw new TypeError('Invalid Contact prefill.');
    }
    if (!restoredBranches.has('contact')
      || ['storage-error', 'storage-unavailable', 'invalid-data'].includes(
        getState().checkoutDraft.readStatus,
      )) return 'preserved';
    const previous = getState().checkoutDetails.contact;
    const available = (/** @type {string} */ id) => !editedContactFields.has(id)
      && !Object.hasOwn(pendingDraft?.contact?.values ?? {}, id) && !previous[id];
    const phoneAvailable = ['dialCountry', 'mobile'].every(available);
    const candidate = Object.fromEntries(Object.entries(patch).filter(([id, value]) => value
      && available(id) && (!['dialCountry', 'mobile'].includes(id) || phoneAvailable)));
    const { errors } = validateContactDetails({ ...previous, ...candidate }, contactSchema);
    const valid = Object.fromEntries(Object.entries(candidate).filter(([id]) => !errors[id]
      && (!['dialCountry', 'mobile'].includes(id) || (!errors.dialCountry && !errors.mobile))));
    if (!Object.keys(valid).length) return 'preserved';
    const values = initializeValues(contactSchema, { ...previous, ...valid });
    publish({ checkoutDetails: Object.freeze({ ...getState().checkoutDetails, contact: values }) });
    return 'applied';
  }

  /** @param {FormSchema} source @param {symbol} owner @param {string} [type] */
  function initializeDeliveryAddressDetails(source, owner, type = 'delivery') {
    requireAccess();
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
    requireAccess();
    const { branch, schema } = addressConfiguration(type);
    if (!schema) throw new Error('Initialize Address configuration first.');
    const previous = getState().checkoutDetails[branch];
    const values = applyAddressPatch(schema, previous, patch, !draftSuppressed);
    if (!draftSuppressed) {
      editedBranches.add(branch);
      if (type === 'delivery') deliveryRevision += 1;
    }
    if (Object.keys(values).every((id) => values[id] === previous[id])) return getState();
    if (!draftSuppressed) draftOrderId = null;
    publish({
      checkoutDetails: Object.freeze({ ...getState().checkoutDetails, [branch]: values }),
    });
    if (!draftSuppressed) { editedBranches.add(branch); saveCustomerDraft(); }
    return getState();
  }

  /** @returns {import('../../models/checkout').CheckoutAddressTarget} */
  function captureDeliveryAddressTarget() {
    const { schema } = addressConfigurations.delivery;
    const revision = deliveryRevision;
    const customer = ownerCustomerId;
    const source = draftSource;
    const isCurrent = () => !!customer && !!source && !accessSuspended
      && ownerCustomerId === customer && draftSource === source && deliveryRevision === revision
      && addressConfigurations.delivery.schema === schema
      && addressConfigurations.delivery.owners.size > 0;
    const canPopulateDefault = isCurrent() && restoredBranches.has('deliveryAddress')
      && !pendingDraft?.deliveryAddress && !editedBranches.has('deliveryAddress')
      && ['addressLine1', 'addressLine2', 'country', 'state', 'city', 'postalCode'].every(
        (id) => !getState().checkoutDetails.deliveryAddress[id],
      ) && !['storage-error', 'storage-unavailable', 'invalid-data'].includes(
      getState().checkoutDraft.readStatus,
    );
    const target = Object.freeze({ canPopulateDefault, isCurrent });
    deliveryTargets.add(target);
    return target;
  }

  /** @param {FormValues} replacement
   * @param {import('../../models/checkout').CheckoutAddressTarget} target
   * @param {boolean} [defaultOnly] @returns {'applied' | 'preserved' | 'retired'} */
  function replaceDeliveryAddressDetails(replacement, target, defaultOnly = false) {
    requireAccess();
    if (!deliveryTargets.has(target)) throw new TypeError('Capture an Address target first.');
    if (!target.isCurrent()) return 'retired';
    if (defaultOnly && !target.canPopulateDefault) return 'preserved';
    const { schema } = addressConfigurations.delivery;
    if (!schema || !isRecord(replacement)) throw new TypeError('Invalid Address replacement.');
    if (Reflect.ownKeys(replacement).some((id) => typeof id !== 'string'
      || !schema.fields.some((field) => field.id === id))
      || ['addressLine1', 'country', 'state', 'city', 'postalCode'].some(
        (id) => !Object.hasOwn(replacement, id),
      )) {
      throw new TypeError('Address replacement requires the complete delivery fields.');
    }
    const previous = getState().checkoutDetails.deliveryAddress;
    const values = initializeValues(schema, { ...previous, ...replacement });
    assertAddressGeography(values);
    const result = validateAddressDetails(values, schema);
    if (Object.keys(result.errors).some((id) => Object.hasOwn(replacement, id))) {
      throw new TypeError('Address replacement contains invalid delivery fields.');
    }
    deliveryRevision += 1;
    editedBranches.add('deliveryAddress');
    if (Object.keys(values).every((id) => values[id] === previous[id])) return 'applied';
    draftOrderId = null;
    publish({
      checkoutDetails: Object.freeze({ ...getState().checkoutDetails, deliveryAddress: values }),
    });
    saveCustomerDraft();
    return 'applied';
  }

  /** @param {string} [type] */
  function resetDeliveryAddressDetails(type = 'delivery') {
    const schema = getDeliveryAddressSchema(type);
    return schema ? setDeliveryAddressDetails(initializeValues(schema), type) : getState();
  }

  /** @param {boolean} value */
  function setBillingSameAsDelivery(value) {
    requireAccess();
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
    deliveryRevision += 1;
    contactRevision += 1;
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
    editedContactFields.clear();
    const result = draftPersistence.clear(draftSource);
    draftClearPending = result.status !== 'success';
    return draftDiagnostic({ readStatus: 'empty', writeStatus: result.status, expiresAt: null });
  }

  function suspendCheckoutDraft() {
    deliveryRevision += 1;
    contactRevision += 1;
    accessManaged = true;
    accessSuspended = true;
  }

  function clearCustomerCheckoutData() {
    deliveryRevision += 1;
    contactRevision += 1;
    editedContactFields.clear();
    clearTimeout(draftTimer);
    pendingDraft = null;
    draftCreatedAt = null;
    draftOrderId = null;
    draftSource = null;
    legacyContactName = '';
    lastDraft = '';
    ownerCustomerId = '';
    accessManaged = true;
    accessSuspended = true;
    restoredBranches.clear();
    editedBranches.clear();
    let status = 'success';
    Object.keys(productSources).forEach((source) => {
      if (!isProductSource(source)) return;
      const result = draftPersistence.clear(source);
      if (result.status !== 'success') status = result.status;
    });
    draftClearPending = false;
    return publish({
      checkoutDetails: Object.freeze({
        contact: Object.freeze({}),
        deliveryAddress: Object.freeze({}),
        billingAddress: Object.freeze({}),
        billingSameAsDelivery: true,
      }),
      checkoutDraft: Object.freeze({ readStatus: 'empty', writeStatus: status, expiresAt: null }),
    });
  }

  return {
    initializeCheckoutDraft,
    suspendCheckoutDraft,
    clearCustomerCheckoutData,
    retryCheckoutDraft,
    associateOrderDraft,
    getConfirmedDeliveryDetails,
    getConfirmedContactDetails,
    getLegacyContactName,
    initializeContactDetails,
    releaseContactDetails,
    getContactSchema,
    setContactDetails,
    captureContactTarget,
    populateContactDetails,
    resetContactDetails,
    initializeDeliveryAddressDetails,
    releaseDeliveryAddressDetails,
    getDeliveryAddressSchema,
    setDeliveryAddressDetails,
    captureDeliveryAddressTarget,
    replaceDeliveryAddressDetails,
    resetDeliveryAddressDetails,
    setBillingSameAsDelivery,
    clearCheckoutDetails,
  };
}
