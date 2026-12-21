/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { initializeValues } from '../scripts/forms/validation.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import {
  prepareContactSchema, validateContactDetails, contactFullName, customerContactValues,
} from '../scripts/checkout/contact.js';
import { seedLocationOptions } from './fixtures/location-options.js';

await seedLocationOptions();

const raw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
const normalized = normalizeConfigurationDocuments(raw, undefined, 1, dialCountryOptions);
const schema = prepareContactSchema(normalized);
const valid = {
  firstName: 'Zo\u00eb', lastName: 'O\u2019Brien', email: 'person@example.test', dialCountry: 'IN', mobile: '9876543210',
};

test('customer contact mapping preserves identity and uses supported profile mobile validation', () => {
  const customer = { fullName: ' Ada   Lovelace Byron ', email: 'ada@example.test' };
  assert.deepEqual(customerContactValues(customer, '+919876543210'), {
    firstName: 'Ada',
    lastName: 'Lovelace Byron',
    email: customer.email,
    dialCountry: 'IN',
    mobile: '9876543210',
  });
  assert.deepEqual(customerContactValues({ ...customer, fullName: 'Ada' }, null), {
    firstName: 'Ada', lastName: '', email: customer.email,
  });
  assert.equal(customerContactValues(customer, '+14155552671').dialCountry, 'US');
  assert.equal(customerContactValues(customer, 'invalid').mobile, undefined);
});

test('Contact enforces mandatory fields without limiting additional supported fields', () => {
  ['firstName', 'lastName', 'email', 'dialCountry', 'mobile'].forEach((id) => {
    const remaining = schema.fields.filter((field) => field.id !== id);
    assert.throws(() => prepareContactSchema({ ...schema, fields: remaining }));
    const patches = [
      { required: false }, { type: 'checkbox' },
      { visibleWhen: { field: 'extra', equals: true } },
    ];
    patches.forEach((patch) => {
      const fields = schema.fields.map((field) => {
        if (field.id !== id) return field;
        return { ...field, ...patch };
      });
      assert.throws(() => prepareContactSchema({ ...schema, fields }));
    });
  });
  const extended = prepareContactSchema({
    ...schema,
    fields: [...schema.fields,
      {
        id: 'reply', label: 'Reply requested', type: 'checkbox', required: false, order: 100,
      },
      {
        id: 'instructions',
        label: 'Contact instructions',
        type: 'text',
        required: true,
        order: 110,
        minLength: 3,
        visibleWhen: { field: 'reply', equals: true },
      },
      {
        id: 'channel', label: 'Channel', type: 'text', required: false, order: 120, defaultValue: 'Email',
      },
    ],
  });
  assert.equal(initializeValues(extended).reply, false);
  assert.equal(initializeValues(extended).channel, 'Email');
  assert(validateContactDetails({ ...valid, reply: false }, extended).valid);
  assert(!validateContactDetails({ ...valid, reply: true, instructions: 'x' }, extended).valid);
  assert.throws(() => prepareContactSchema({
    ...schema,
    fields: [...schema.fields,
      {
        id: 'passport', label: 'Passport', type: 'text', required: false, order: 50,
      },
    ],
  }));
});

test('Contact validates Unicode names, email, supported countries and national digit strings', () => {
  ['Li', '\u674e', '\u0930\u093e\u092e', 'Anne-Marie', "O'Brien", 'Zo\u00eb', 'Mary Jane', 'de la Cruz'].forEach((name) => {
    ['firstName', 'lastName'].forEach((id) => {
      assert(validateContactDetails({ ...valid, [id]: name }, schema).valid, name);
    });
  });
  [{ firstName: '  ' }, { lastName: '' }, { lastName: '123' }, { firstName: 'a'.repeat(201) },
    { email: 'bad' }, { dialCountry: 'GB' },
    { mobile: '5876543210' }, { mobile: '987 6543210' }, { mobile: '+919876543210' }].forEach((patch) => {
    assert(!validateContactDetails({ ...valid, ...patch }, schema).valid);
  });
  assert(validateContactDetails({ ...valid, dialCountry: 'US', mobile: '2125550123' }, schema).valid);
  assert(!validateContactDetails({ ...valid, dialCountry: 'US', mobile: '0125550123' }, schema).valid);
  assert.equal(validateContactDetails({ ...valid, mobile: '0123456789' }, schema).values.mobile, '0123456789');
});

test('Contact rejects duplicates and prohibited collection purposes without an optional-ID allowlist', () => {
  assert.throws(() => prepareContactSchema({
    ...schema, fields: [...schema.fields, schema.fields[0]],
  }));
  ['password', 'paymentPin', 'ssn', 'medicalHistory', 'bankAccount'].forEach((id) => {
    const field = {
      id, label: id, type: 'text', required: false, order: 100,
    };
    assert.throws(() => prepareContactSchema({ ...schema, fields: [...schema.fields, field] }));
  });
  const extra = prepareContactSchema({
    ...schema,
    fields: [...schema.fields, {
      id: 'alternativeContact',
      label: 'Alternative telephone',
      type: 'tel',
      required: false,
      order: 100,
    }],
  });

  test('legacy sheets adapt through the schema without splitting values and names compose for existing consumers', () => {
    assert.deepEqual(schema.fields.map((field) => field.id), ['firstName', 'lastName', 'email', 'dialCountry', 'mobile']);
    const initial = initializeValues(schema);
    assert.equal(initial.firstName, '');
    assert.equal(initial.lastName, '');
    assert.equal(schema.fields[0].autocomplete, 'given-name');
    assert.equal(schema.fields[1].autocomplete, 'family-name');
    assert.deepEqual(schema.fields.map((field) => field.span), [6, 6, 6, 2, 4]);
    assert.equal(contactFullName({ firstName: ' Mary Jane ', lastName: ' de la Cruz ' }), 'Mary Jane de la Cruz');
    assert.equal(contactFullName({ fullName: 'Unsplit Legacy', firstName: 'Mary', lastName: '' }), 'Unsplit Legacy');
    assert.deepEqual(prepareContactSchema(schema), schema);
    assert.throws(() => prepareContactSchema({
      ...normalized,
      fields: [...normalized.fields, {
        id: 'firstName', label: 'First Name', type: 'text', required: true, order: 100,
      }],
    }));
  });
  assert.equal(extra.fields.at(-1).autocomplete, 'tel-national');
});
