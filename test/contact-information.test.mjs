/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { initializeValues } from '../scripts/forms/validation.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import { prepareContactSchema, validateContactDetails } from '../scripts/checkout/contact.js';

const raw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
const normalized = normalizeConfigurationDocuments(raw, undefined, 1, dialCountryOptions);
const schema = prepareContactSchema(normalized);
const valid = {
  fullName: 'Zo\u00eb O\u2019Brien', email: 'person@example.test', dialCountry: 'IN', mobile: '9876543210',
};

test('Contact enforces mandatory fields without limiting additional supported fields', () => {
  ['fullName', 'email', 'dialCountry', 'mobile'].forEach((id) => {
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
        id: 'reply', label: 'Reply requested', type: 'checkbox', required: false, order: 50,
      },
      {
        id: 'instructions',
        label: 'Contact instructions',
        type: 'text',
        required: true,
        order: 60,
        minLength: 3,
        visibleWhen: { field: 'reply', equals: true },
      },
      {
        id: 'channel', label: 'Channel', type: 'text', required: false, order: 70, defaultValue: 'Email',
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
  ['Li', '\u674e', '\u0930\u093e\u092e', 'Anne-Marie', "O'Brien", 'Zo\u00eb'].forEach((fullName) => {
    assert(validateContactDetails({ ...valid, fullName }, schema).valid, fullName);
  });
  [{ fullName: '  ' }, { email: 'bad' }, { dialCountry: 'GB' },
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
      id, label: id, type: 'text', required: false, order: 50,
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
      order: 50,
    }],
  });
  assert.equal(extra.fields.at(-1).autocomplete, 'tel-national');
});
