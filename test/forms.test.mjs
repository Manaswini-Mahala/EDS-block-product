/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { normalizeConfiguration } from '../scripts/forms/schema.js';
import normalizeFieldRuntime from '../scripts/forms/runtime.js';
import { initializeValues, validateValues, visibleFields } from '../scripts/forms/validation.js';
import {
  createConfigurationLoader, normalizeConfigurationDocuments, resolveConfigurationUrl,
} from '../scripts/forms/loader.js';

const field = (overrides = {}) => ({
  id: 'subject', label: 'Subject', type: 'text', required: true, order: 10, ...overrides,
});
const configuration = (fields = [field()], optionSets = {}) => ({ version: 1, fields, optionSets });

test('generic calendar inputs and runtime readonly are backward-compatible validated contracts', () => {
  const schema = normalizeConfiguration(configuration([field({
    type: 'date', autocomplete: 'bday', required: false,
  })]));
  assert.equal(schema.fields[0].type, 'date');
  assert.equal(initializeValues(schema).subject, '');
  assert.equal(normalizeFieldRuntime(schema, { subject: { readOnly: true } }).subject.readOnly, true);
  assert.throws(() => normalizeFieldRuntime(schema, { subject: { readOnly: 'true' } }));
  assert.throws(() => normalizeConfiguration(configuration([field({
    type: 'date', defaultValue: '2000-01-01',
  })])));
  const checkbox = normalizeConfiguration(configuration([field({ type: 'checkbox' })]));
  assert.throws(() => normalizeFieldRuntime(checkbox, { subject: { readOnly: true } }));
});

test('shared loading does not make shipping presentation a form-field schema', async () => {
  const shipping = JSON.parse(await readFile(new URL('./fixtures/shipping-da-presentation.json', import.meta.url)));
  assert.throws(() => normalizeConfigurationDocuments(shipping));
});

test('runtime options are bounded immutable overrides, not static schema changes or exemptions', () => {
  const schema = normalizeConfiguration(configuration([
    field({ type: 'select', optionsRef: 'topics' }),
  ], { topics: [{ value: 'help', label: 'Support' }] }));
  const input = { subject: { options: [], disabled: true, help: 'Choose a parent first.' } };
  const runtime = normalizeFieldRuntime(schema, input);
  input.subject.help = 'Changed';
  assert(Object.isFrozen(runtime.subject.options));
  assert.equal(runtime.subject.help, 'Choose a parent first.');
  assert.equal(schema.optionSets.topics.length, 1);
  assert.equal(validateValues(schema, { subject: '' }, runtime).valid, false);
  assert.equal(validateValues(schema, { subject: 'help' }, runtime).valid, false);
  assert.equal(validateValues(schema, { subject: 'help' }).valid, true);
  [{ missing: {} }, { subject: { disabled: 'yes' } },
    { subject: { help: 1 } }, { subject: { required: false } },
    { subject: { options: [{ value: 'x', label: 'One' }, { value: 'x', label: 'Two' }] } },
    { subject: { options: Array.from({ length: 201 }, (_, index) => ({ value: `${index}`, label: 'X' })) } }].forEach((invalid) => {
    assert.throws(() => normalizeFieldRuntime(schema, invalid));
  });
  assert.throws(() => normalizeFieldRuntime(normalizeConfiguration(configuration()), {
    subject: { options: [] },
  }));
  assert.throws(() => normalizeConfiguration(configuration([
    field({ type: 'select', optionsRef: 'topics' }),
  ], { topics: [] })));
});

test('forms normalize ordered detached immutable configuration and preserve supplied edits', () => {
  const raw = configuration([field({ order: 20, defaultValue: 'Support' }), field({
    id: 'copy', label: 'Send a copy', type: 'checkbox', required: false, order: 10,
  })]);
  const schema = normalizeConfiguration(raw);
  raw.fields[0].label = 'Changed';
  assert.deepEqual(schema.fields.map((entry) => entry.id), ['copy', 'subject']);
  assert.equal(schema.fields[1].label, 'Subject');
  assert(Object.isFrozen(schema.fields[0]));
  assert.deepEqual(initializeValues(schema), { copy: false, subject: 'Support' });
  assert.equal(initializeValues(schema, { subject: '' }).subject, '');
  assert.equal(initializeValues(schema, { subject: 'Edited' }).subject, 'Edited');
});

test('forms reject unsupported and malformed field configurations as a whole', () => {
  const invalid = [
    field({ type: 'unsupported' }), field({ id: 'constructor' }), field({ required: 'true' }),
    field({ order: '10' }), field({ order: -1 }), field({ order: 1.5 }), field({ span: 13 }),
    field({ minLength: 10, maxLength: 2 }), field({ maxLength: -1 }),
    field({ pattern: '.*' }), field({ validator: 'script' }),
    field({ validator: 'digits', validatorParams: { minDigits: 2, maxDigits: 1 } }),
    field({ validator: 'email', validatorParams: { arbitrary: 1 } }),
    field({ validator: 'email', validatorParams: null }), field({ span: null }),
    field({ validatorParams: {} }), field({ defaultValue: true }),
    field({ type: 'email', defaultValue: 'person@example.com' }),
    field({ autocomplete: 'name', defaultValue: 'Example Person' }),
    field({ type: 'checkbox', placeholder: 'Not supported' }),
    field({ autocomplete: 'unsafe-token' }), field({ visibleWhen: { field: 'missing', equals: true } }),
  ];
  invalid.forEach((entry) => assert.throws(() => normalizeConfiguration(configuration([entry]))));
  assert.throws(() => normalizeConfiguration(configuration([])));
  assert.throws(() => normalizeConfiguration({ ...configuration(), version: 2 }));
  assert.throws(() => normalizeConfiguration(configuration([field(), field()])));
  assert.throws(() => normalizeConfiguration(configuration([field(), field({ id: 'other' })])));
  assert.throws(() => normalizeConfiguration(configuration(Array(1))));
});

test('forms validate option references, sets and defaults', () => {
  const select = field({ type: 'select', optionsRef: 'topics', defaultValue: 'help' });
  const options = { topics: [{ value: 'help', label: 'Support' }] };
  const schema = normalizeConfiguration(configuration([select], options));
  assert(Object.isFrozen(schema.optionSets.topics[0]));
  assert.throws(() => normalizeConfiguration(configuration([select])));
  assert.throws(() => normalizeConfiguration(configuration([{ ...select, defaultValue: 'missing' }], options)));
  assert.throws(() => normalizeConfiguration(configuration([select], {
    topics: [{ value: 'help', label: 'One' }, { value: 'help', label: 'Two' }],
  })));
  assert.throws(() => normalizeConfiguration(configuration([select], { topics: [] })));
  assert.throws(() => normalizeConfiguration(configuration([select], JSON.parse('{"__proto__":[]}'))));
  assert.equal(normalizeConfiguration(configuration([select]), options).fields[0].type, 'select');
});

test('forms validate required, optional, email, length, digits, choices and checkboxes', () => {
  const schema = normalizeConfiguration(configuration([
    field({
      minLength: 3, maxLength: 8, requiredMessage: 'Subject needed', invalidMessage: '3 to 8 characters',
    }),
    field({ id: 'email', type: 'email', order: 20 }),
    field({
      id: 'telephone', type: 'tel', required: false, order: 30, validator: 'digits', validatorParams: { minDigits: 4, maxDigits: 6 },
    }),
    field({ id: 'accepted', type: 'checkbox', order: 40 }),
    field({
      id: 'topic', type: 'radio', optionsRef: 'topics', order: 50,
    }),
  ], { topics: [{ value: 'help', label: 'Support' }] }));
  assert.equal(validateValues(schema, {}).errors.subject, 'Subject needed');
  const bad = validateValues(schema, {
    subject: 'ab', email: 'bad', telephone: '123x', accepted: false, topic: 'unknown',
  });
  assert.equal(Object.keys(bad.errors).length, 5);
  assert.equal(bad.errors.subject, '3 to 8 characters');
  assert(validateValues(schema, {
    subject: 'Support', email: 'a@example.com', telephone: '', accepted: true, topic: 'help',
  }).valid);
  assert.throws(() => initializeValues(schema, { accepted: 'true' }));
  assert.throws(() => initializeValues(schema, { unknown: 'value' }));
});

test('forms exclude hidden values and errors, propagate hidden parents, and reject cycles', () => {
  const fields = [
    field({
      id: 'details', type: 'checkbox', required: false, order: 10,
    }),
    field({ id: 'note', order: 20, visibleWhen: { field: 'details', equals: true } }),
    field({ id: 'extra', order: 30, visibleWhen: { field: 'note', equals: 'more' } }),
  ];
  const schema = normalizeConfiguration(configuration(fields));
  const values = { details: false, note: 'more', extra: 'retained' };
  assert.deepEqual(visibleFields(schema, values).map((entry) => entry.id), ['details']);
  assert.deepEqual(validateValues(schema, values).values, { details: false });
  assert(validateValues(schema, values).valid);
  assert.equal(values.extra, 'retained');
  assert.equal(validateValues(schema, { details: true }).errors.note, 'Subject is required.');
  assert.throws(() => normalizeConfiguration(configuration([
    field({ id: 'one', visibleWhen: { field: 'two', equals: 'yes' } }),
    field({ id: 'two', order: 20, visibleWhen: { field: 'one', equals: 'yes' } }),
  ])));
  assert.throws(() => normalizeConfiguration(configuration([field({ visibleWhen: { field: 'subject', equals: true } })])));
});

const sheet = (data, columns = ['id', 'label', 'type', 'required', 'order']) => ({
  ':type': 'sheet', total: data.length, offset: 0, limit: data.length, columns, data,
});

test('JSON and sheet configurations preserve the inclusive 64-field limit', () => {
  const fields = Array.from({ length: 65 }, (_, index) => field({
    id: `field-${index}`, order: index + 1,
  }));
  const rows = fields.map((entry) => ({
    ...entry, required: 'true', order: String(entry.order),
  }));
  assert.equal(normalizeConfiguration(configuration(fields.slice(0, 64))).fields.length, 64);
  assert.equal(normalizeConfigurationDocuments(sheet(rows.slice(0, 64))).fields.length, 64);
  assert.throws(() => normalizeConfiguration(configuration(fields)));
  assert.throws(() => normalizeConfigurationDocuments(sheet(rows)));
});

test('static and runtime generic options preserve the inclusive 200-option limit', () => {
  const options = Array.from({ length: 201 }, (_, index) => ({
    value: `option-${index}`, label: `Option ${index}`,
  }));
  const fields = [field({ type: 'select', optionsRef: 'topics' })];
  const schema = normalizeConfiguration(configuration(fields, { topics: options.slice(0, 200) }));
  assert.equal(schema.optionSets.topics.length, 200);
  assert.equal(normalizeFieldRuntime(schema, {
    subject: { options: options.slice(0, 200) },
  }).subject.options.length, 200);
  assert.throws(() => normalizeConfiguration(configuration(fields, { topics: options })));
  assert.throws(() => normalizeFieldRuntime(schema, { subject: { options } }));
});

test('documented EDS sheet-shaped fixtures normalize to the local JSON contract (not DA verification)', () => {
  const row = {
    ...field(), required: 'true', order: '10', span: '6', visibleWhen: '', validator: 'digits', validatorParams: '{"minDigits":2,"maxDigits":4}',
  };
  const schema = normalizeConfigurationDocuments(sheet([row], Object.keys(row)));
  assert.equal(schema.fields[0].required, true);
  assert.equal(schema.fields[0].span, 6);
  assert.deepEqual(schema.fields[0].validatorParams, { minDigits: 2, maxDigits: 4 });
  const select = { ...field({ type: 'select', optionsRef: 'topics' }), required: 'false', order: '1' };
  const options = sheet([{
    setId: 'topics', value: 'help', label: 'Support', order: '10',
  }], ['setId', 'value', 'label', 'order']);
  assert.equal(normalizeConfigurationDocuments(sheet([select], Object.keys(select)), options).optionSets.topics[0].value, 'help');
});

test('sheet-shaped fixtures reject truncation, unsupported envelopes, columns and cell coercions', () => {
  const good = sheet([field()]);
  [
    { ...good, total: 2 }, { ...good, offset: 1 }, { ...good, limit: 0 },
    { ...good, ':type': 'multi-sheet' }, { ...good, columns: ['id', 'label'] },
    { ...good, columns: [...good.columns, 'execute'] },
    { ...good, columns: [...good.columns, 'id'] },
    sheet([field({ required: 'TRUE' })]), sheet([field({ order: '1e2' })]),
    sheet([field({ order: ' 1' })]), sheet([field({ order: '' })]),
    sheet([field({ extra: 'ignored?' })]),
  ].forEach((bad) => assert.throws(() => normalizeConfigurationDocuments(bad)));
  assert.throws(() => normalizeConfigurationDocuments(good, undefined, 2));
  const externalOptions = { version: 1, optionSets: {} };
  assert.throws(() => normalizeConfigurationDocuments(configuration(), externalOptions));
});

test('form configuration references reject unsafe schemes, origins, credentials and editor URLs', () => {
  const base = 'https://preview.example.test/forms/page';
  assert.equal(resolveConfigurationUrl('/data/form.json', base), 'https://preview.example.test/data/form.json');
  assert.equal(resolveConfigurationUrl('form.json', base), 'https://preview.example.test/forms/form.json');
  ['https://da.live/edit/org/site/form', 'https://live.example.test/form.json', '//preview.example.test/form.json',
    ['javascript', 'alert(1)'].join(':'), 'data:application/json,{}', '/form.json?sheet=x', '/form.json#x',
    '/form.html', '/form%2fother.json', '/form\\other.json', ' /form.json',
    'https://user:password@preview.example.test/form.json'].forEach((reference) => {
    assert.throws(() => resolveConfigurationUrl(reference, base));
  });
});

test('form loader is lazy, coalesces URL requests, caches immutable success and retries failure explicitly', async () => {
  let requests = 0;
  let failure = true;
  const load = createConfigurationLoader({
    baseUrl: 'https://forms.example.test/page',
    fetchImpl: async (url, options) => {
      requests += 1;
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'same-origin');
      if (failure) return new Response('Unavailable', { status: 503 });
      return Response.json(configuration());
    },
  });
  assert.equal(requests, 0);
  const first = load('/form.json');
  assert.equal(first, load('/form.json'));
  await assert.rejects(first);
  assert.equal(requests, 1);
  failure = false;
  const result = await load('/form.json');
  assert(Object.isFrozen(result));
  assert.equal(result, await load('/form.json'));
  assert.equal(requests, 2);
  assert.throws(() => load('https://elsewhere.test/form.json'));
  assert.equal(requests, 2);
});

test('form loader bounds request and body time, aborts, and ignores late completion after retry', async () => {
  let calls = 0;
  let aborted = false;
  let finish;
  const load = createConfigurationLoader({
    baseUrl: 'https://forms.example.test/',
    timeoutMs: 15,
    fetchImpl: async (url, { signal }) => {
      calls += 1;
      if (calls > 1) return Response.json(configuration([field({ label: 'Fresh' })]));
      signal.addEventListener('abort', () => { aborted = true; });
      return {
        ok: true, url: '', headers: new Headers(), text: () => new Promise((resolve) => { finish = resolve; }),
      };
    },
  });
  await assert.rejects(load('/slow.json'), /timed out/);
  assert(aborted);
  const fresh = await load('/slow.json');
  finish(JSON.stringify(configuration()));
  await Promise.resolve();
  assert.equal((await load('/slow.json')).fields[0].label, 'Fresh');
  assert.equal(fresh.fields[0].label, 'Fresh');
  const stalled = createConfigurationLoader({ baseUrl: 'https://forms.example.test/', timeoutMs: 10, fetchImpl: () => new Promise(() => {}) });
  await assert.rejects(stalled('/never.json'), /timed out/);
});

test('form loader rejects malformed, oversize and invalid JSON without caching failure', async () => {
  const bodies = ['{', JSON.stringify(configuration([field({ type: 'script' })])), ' '.repeat(262145)];
  await Promise.all(bodies.map(async (body) => {
    let calls = 0;
    const load = createConfigurationLoader({
      baseUrl: 'https://forms.example.test/',
      fetchImpl: async () => { calls += 1; return new Response(body); },
    });
    await assert.rejects(load('/invalid.json'));
    await assert.rejects(load('/invalid.json'));
    assert.equal(calls, 2);
  }));
});

test('both actual local preview fixtures use the same normalized schema and validation', async () => {
  const read = async (name) => JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
  const contact = normalizeConfigurationDocuments(await read('forms-contact.json'));
  const feedback = normalizeConfigurationDocuments(await read('forms-feedback.json'), await read('forms-options.json'));
  assert.equal(contact.fields[2].id, 'topic');
  assert.equal(contact.fields[2].span, 6);
  assert.equal(feedback.fields[0].defaultValue, 'Website');
  assert.deepEqual(Object.keys(validateValues(feedback, {}).errors), ['rating']);
});

test('URL-level coalescing also shares fields across different referenced option sets', async () => {
  const calls = [];
  const load = createConfigurationLoader({
    baseUrl: 'https://forms.example.test/',
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.endsWith('fields.json')) {
        return Response.json({ version: 1, fields: [field({ type: 'select', optionsRef: 'topics' })] });
      }
      const value = url.endsWith('first.json') ? 'first' : 'second';
      return Response.json({ version: 1, optionSets: { topics: [{ value, label: value }] } });
    },
  });
  const [first, second] = await Promise.all([
    load('/fields.json', { optionsRef: '/first.json' }),
    load('/fields.json', { optionsRef: '/second.json' }),
  ]);
  assert.equal(calls.length, 3);
  assert.equal(first.optionSets.topics[0].value, 'first');
  assert.equal(second.optionSets.topics[0].value, 'second');
  assert.equal(await load('https://forms.example.test/fields.json', { optionsRef: '/first.json' }), first);
});

test('bad external options never produce a partial form, and explicit retry can recover', async () => {
  let broken = true;
  const load = createConfigurationLoader({
    baseUrl: 'https://forms.example.test/',
    fetchImpl: async (url) => {
      if (url.endsWith('fields.json')) {
        return Response.json({ version: 1, fields: [field({ type: 'radio', optionsRef: 'topics' })] });
      }
      return Response.json({ version: 1, optionSets: { topics: broken ? [] : [{ value: 'help', label: 'Help' }] } });
    },
  });
  await assert.rejects(load('/fields.json', { optionsRef: '/options.json' }));
  broken = false;
  const schema = await load('/fields.json', { optionsRef: '/options.json' });
  assert.equal(schema.optionSets.topics[0].value, 'help');
});

test('sheet conversion preserves false defaults and rejects malformed structured cells and option order', () => {
  const checkbox = field({ type: 'checkbox', required: 'false', defaultValue: 'false' });
  const normalized = normalizeConfigurationDocuments(sheet([checkbox], Object.keys(checkbox)));
  assert.equal(normalized.fields[0].defaultValue, false);
  [
    field({ defaultValue: 'yes', type: 'checkbox' }),
    field({ validator: 'digits', validatorParams: '{bad' }),
    field({ visibleWhen: 'value === true' }),
  ].forEach((row) => {
    assert.throws(() => normalizeConfigurationDocuments(sheet([row], Object.keys(row))));
  });
  const select = field({ type: 'select', optionsRef: 'topics' });
  const rows = [
    {
      setId: 'topics', value: 'one', label: 'One', order: '1',
    },
    {
      setId: 'topics', value: 'two', label: 'Two', order: '1',
    },
  ];
  const options = sheet(rows, Object.keys(rows[0]));
  const fields = sheet([select], Object.keys(select));
  assert.throws(() => normalizeConfigurationDocuments(fields, options));
  assert.throws(() => normalizeConfiguration(configuration([
    select, field({ id: 'details', order: 20, visibleWhen: { field: 'subject', equals: 'missing' } }),
  ], { topics: [{ value: 'one', label: 'One' }] })));
});

test('actual DA Contact response without columns normalizes with verification-only options', async () => {
  const captured = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url), 'utf8'));
  const options = {
    version: 1,
    optionSets: {
      'dial-countries': [{ value: 'IN', label: 'India (+91)' }, { value: 'US', label: 'United States (+1)' }],
    },
  };
  assert.equal(Object.hasOwn(captured, 'columns'), false);
  const schema = normalizeConfigurationDocuments(captured, options);
  assert.deepEqual(schema.fields.map((entry) => entry.id), ['fullName', 'email', 'dialCountry', 'mobile']);
  assert.deepEqual(schema.fields.map((entry) => entry.order), [10, 20, 30, 40]);
  assert.deepEqual(schema.fields.map((entry) => entry.span), [6, 6, 4, 8]);
  assert(schema.fields.every((entry) => entry.required === true));
  assert.equal(Object.hasOwn(schema.fields[0], 'optionsRef'), false);
  assert.equal(Object.hasOwn(schema.fields[2], 'placeholder'), false);
  assert.equal(schema.fields[2].optionsRef, 'dial-countries');
  assert.equal(schema.fields[3].placeholder, 'Enter mobile number');
  assert.throws(() => normalizeConfigurationDocuments(captured), /Unknown option reference/);
  assert(validateValues(schema, {
    fullName: 'Test', email: 'preview@example.test', dialCountry: 'IN', mobile: '1234567890',
  }).valid);
  const load = createConfigurationLoader({
    baseUrl: 'https://main--eds-block-product--manaswini-mahala.aem.page/checkout',
    fetchImpl: async (url) => Response.json(url.endsWith('contact-fields.json') ? captured : options),
  });
  const loaded = await load('/data/forms/contact-fields.json', { optionsRef: '/test/temporary-options.json' });
  assert.deepEqual(loaded, schema);
});

test('provider snapshots share raw requests but isolate normalized configurations and conflicts', async () => {
  let requests = 0;
  const raw = configuration([field({ type: 'select', optionsRef: 'topics' })]);
  const load = createConfigurationLoader({
    baseUrl: 'https://example.com/',
    fetchImpl: async () => { requests += 1; return Response.json(raw); },
  });
  const providers = { topics: [{ value: 'one', label: 'One' }] };
  const first = load('/fields.json', { optionProviders: providers });
  const equivalent = load('/fields.json', { optionProviders: structuredClone(providers) });
  const other = load('/fields.json', {
    optionProviders: { topics: [{ value: 'two', label: 'Two' }] },
  });
  providers.topics[0].label = 'Changed after call';
  assert.equal(first, equivalent);
  const [schema, different] = await Promise.all([first, other]);
  assert.equal(requests, 1);
  assert.equal(schema.optionSets.topics[0].label, 'One');
  assert.notEqual(schema, different);
  assert.throws(() => load('/fields.json', { optionProviders: { topics: [] } }));
  const authored = { ...raw, optionSets: { topics: [{ value: 'one', label: 'One' }] } };
  assert.throws(() => normalizeConfigurationDocuments(authored, undefined, 1, {
    topics: [{ value: 'two', label: 'Two' }],
  }), /Conflicting/);
  assert.equal(normalizeConfigurationDocuments(authored, undefined, 1, {
    topics: [{ value: 'one', label: 'One' }],
  }).fields.length, 1);
  let broken = true;
  const retry = createConfigurationLoader({
    baseUrl: 'https://example.com/',
    fetchImpl: async () => Response.json(broken ? authored : raw),
  });
  const settings = { optionProviders: { topics: [{ value: 'two', label: 'Two' }] } };
  await assert.rejects(retry('/fields.json', settings), /Conflicting/);
  broken = false;
  assert.equal((await retry('/fields.json', settings)).optionSets.topics[0].value, 'two');
});

test('absent column metadata still rejects malformed rows, explicit metadata and incomplete sheets', () => {
  const { columns, ...withoutColumns } = sheet([field()]);
  assert.equal(normalizeConfigurationDocuments(withoutColumns).fields.length, 1);
  [
    { ...withoutColumns, columns: null },
    { ...withoutColumns, columns: 'id,label' },
    { ...withoutColumns, data: [field({ execute: 'unsafe' })] },
    { ...withoutColumns, data: [{ ...field(), required: 'TRUE' }] },
    { ...withoutColumns, data: [{ ...field(), order: '1e1' }] },
    { ...withoutColumns, data: [null] },
    { ...withoutColumns, total: 2 },
    { ...withoutColumns, data: [{ id: 'only-an-id' }] },
    { ...withoutColumns, data: [JSON.parse('{"id":"x","__proto__":{}}')] },
  ].forEach((bad) => assert.throws(() => normalizeConfigurationDocuments(bad)));
  const externalOptions = {
    ':type': 'sheet',
    total: 1,
    offset: 0,
    limit: 1,
    data: [{
      setId: 'topics', value: 'help', label: 'Support', order: '10',
    }],
  };
  const choice = { ...withoutColumns, data: [field({ type: 'select', optionsRef: 'topics' })] };
  assert.equal(normalizeConfigurationDocuments(choice, externalOptions).optionSets.topics[0].value, 'help');
});
