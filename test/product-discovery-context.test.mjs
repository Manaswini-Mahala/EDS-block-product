/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import test from 'node:test';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const sourceUrl = new URL('../scripts/controllers/product-discovery-context.js', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');

async function fixture(brokenDiagnostics = false) {
  const { document } = parseHTML('<html><body><main><div class="section"></div><div class="section"></div></main></body></html>');
  const observers = [];
  const diagnostics = [];
  class Observer {
    constructor(callback) {
      this.callback = callback;
      this.disconnects = 0;
      observers.push(this);
    }

    observe(target) { this.target = target; }

    disconnect() { this.disconnects += 1; }
  }
  const pricing = {};
  const dependencies = {
    '../state/app-state.js': {},
    '../services/product-pricing-service.js': { getDiscoveryPricing: () => pricing },
    './product-detail-context.js': { default: () => ({}) },
    '../config/product-source.js': { default: () => ({ count: 0, value: '' }) },
    '../config/product-currency.js': { default: () => () => {}, parseHomepageCurrency: () => {} },
    '../utils/product-navigation.js': { cartSourceForPath: () => null },
  };
  const context = createContext({
    document,
    MutationObserver: Observer,
    console: {
      error: (...args) => {
        diagnostics.push(args);
        if (brokenDiagnostics) throw new Error('Broken sink');
      },
    },
  });
  const module = new SourceTextModule(source, { context, identifier: sourceUrl.href });
  await module.link((specifier) => {
    const exports = dependencies[specifier];
    assert(exports, `Unexpected dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function evaluate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }, { context });
  });
  await module.evaluate();
  function block(role, section = document.querySelector('.section')) {
    const host = document.createElement('div');
    host.className = `${role}-wrapper`;
    const element = document.createElement('div');
    host.append(element);
    section.append(host);
    return element;
  }
  return {
    document,
    block,
    observers,
    diagnostics,
    register: module.namespace.registerDiscovery,
    flush() { observers[0].callback([]); },
  };
}

test('observer regression: Discovery callback failures cannot prevent registration or later notifications', async () => {
  const setup = await fixture(true);
  let badOff;
  let notifications = 0;
  assert.doesNotThrow(() => {
    badOff = setup.register(setup.block('product-listing'), {
      role: 'listing', onContext() { throw new Error('PRIVATE customer value'); },
    });
  });
  const goodOff = setup.register(setup.block('advanced-search-filter'), {
    role: 'filter', onContext() { notifications += 1; },
  });
  assert.equal(notifications, 1);
  badOff();
  assert.equal(notifications, 2);
  goodOff();
  assert.equal(setup.observers.length, 1);
  assert.equal(setup.observers[0].disconnects, 1);
  assert(setup.diagnostics.length >= 2);
  assert(setup.diagnostics.flat().every((value) => typeof value === 'string'
    && !value.includes('PRIVATE')));
});

test('observer regression: Discovery disconnect failures cannot strand layout or the document observer', async () => {
  const setup = await fixture();
  const listing = setup.block('product-listing');
  const filter = setup.block('advanced-search-filter');
  const offListing = setup.register(listing, { role: 'listing' });
  const offFilter = setup.register(filter, {
    role: 'filter', sidebar: true, onDisconnect() { throw new Error('PRIVATE checkout'); },
  });
  assert(setup.document.querySelector('.product-discovery-pair'));
  offListing();
  assert.equal(setup.document.querySelector('.product-discovery-pair'), null);
  assert.doesNotThrow(offFilter);
  offFilter();
  assert.equal(setup.observers[0].disconnects, 1);
});

test('Discovery preserves groups, section movement, repeated registration and asynchronous cleanup isolation', async () => {
  const setup = await fixture();
  const listing = setup.block('product-listing');
  let disconnected = 0;
  const oldOff = setup.register(listing, {
    role: 'listing', group: 'first', onDisconnect() { disconnected += 1; },
  });
  const seen = [];
  const scopes = [];
  const offListing = setup.register(listing, {
    role: 'listing',
    group: 'second',
    onContext: async () => { throw new Error('PRIVATE asynchronous result'); },
    onDisconnect: async () => { throw new Error('PRIVATE cleanup'); },
  });
  oldOff();
  assert.equal(disconnected, 1);
  const filter = setup.block('advanced-search-filter');
  const offFilter = setup.register(filter, {
    role: 'filter',
    group: 'second',
    onContext: (snapshot) => {
      seen.push(snapshot.listing);
      scopes.push(snapshot.scopeId);
    },
  });
  assert.equal(seen.at(-1), listing);
  const pairedScope = scopes.at(-1);
  setup.document.querySelectorAll('.section')[1].append(listing.parentElement);
  setup.flush();
  assert.equal(seen.at(-1), null);
  assert.notEqual(scopes.at(-1), pairedScope);
  listing.parentElement.remove();
  setup.flush();
  offListing();
  offFilter();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(setup.observers[0].disconnects, 1);
  assert(setup.diagnostics.length > 0);
  assert(setup.diagnostics.flat().every((value) => !value.includes('PRIVATE')));
});
