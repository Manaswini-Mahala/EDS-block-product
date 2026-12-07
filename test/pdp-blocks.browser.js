/* eslint-disable no-restricted-syntax, no-await-in-loop */
const parameters = new URLSearchParams(window.location.search);

function assert(condition, message = 'Assertion failed') {
  if (!condition) throw new Error(message);
}

async function waitFor(condition) {
  const deadline = performance.now() + 5000;
  return new Promise((resolve, reject) => {
    function check() {
      if (condition()) resolve();
      else if (performance.now() > deadline) reject(new Error('Timed out waiting for PDP fixture'));
      else setTimeout(check, 0);
    }
    check();
  });
}

function sample(source, overrides = {}) {
  return {
    id: source === 'local' ? 'P001' : '1',
    name: 'Pro Laptop',
    brand: 'Example',
    category: 'Laptop',
    description: 'A catalogue description.',
    image: '/icons/search.svg',
    price: 10,
    availability: true,
    ...overrides,
  };
}

async function setup(options = {}) {
  const fixtureUrl = window.location.href;
  const source = options.source || 'local';
  const id = options.productId || (source === 'local' ? 'P001' : '1');
  window.history.replaceState(null, '', options.route || `/product?productId=${id}&source=${source}`);
  function metadata(name, values) {
    values.forEach((value) => {
      const key = document.createElement('meta');
      key.name = 'custom-meta-key';
      key.content = name;
      const meta = document.createElement('meta');
      meta.name = 'custom-meta-value';
      meta.content = value;
      document.head.append(key, meta);
    });
  }
  metadata('product-source', options.metadataValues || [source]);
  metadata('default-currency', [options.currency || 'USD']);
  const storage = {
    values: new Map(options.savedCommerce || []),
    reads: [],
    writes: [],
    failure: options.storageFailure || '',
  };
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      if (storage.failure === 'access') throw new Error('Storage unavailable');
      return {
        getItem(key) {
          storage.reads.push(key);
          if (storage.failure === 'read') throw new Error('Read denied');
          return storage.values.get(key) ?? null;
        },
        setItem(key, value) {
          storage.writes.push([key, value]);
          if (storage.failure === 'write') throw new Error('Quota exceeded');
          storage.values.set(key, value);
        },
        removeItem(key) { storage.values.delete(key); },
      };
    },
  });
  const localUrl = new URL('../data/products.json', import.meta.url).href;
  const enrichmentUrl = new URL('../data/product-enrichment.json', import.meta.url).href;
  const apiUrl = 'https://dummyjson.com/products?limit=0&skip=0';
  const control = {
    calls: 0,
    enrichmentCalls: 0,
    rateCalls: 0,
    requests: [],
    unexpected: [],
    mode: options.mode || 'success',
    rateMode: options.rateMode || 'success',
    active: 0,
    publications: 0,
    observes: 0,
    disconnects: 0,
  };
  const records = options.products || [sample(source)];
  const apiRecords = records.map((product) => ({
    id: Number(product.id),
    title: product.name,
    brand: product.brand,
    category: product.category,
    description: product.description,
    price: product.price,
    stock: product.stock ?? ({ true: 5, false: 0 })[product.availability],
    rating: product.rating,
    reviewCount: product.reviewCount,
    originalPrice: product.originalPrice,
    specificationHighlights: product.specificationHighlights,
    reviews: product.reviews,
    discountPercentage: product.discountPercentage,
    sku: product.sku,
    warrantyInformation: product.warrantyInformation,
    shippingInformation: product.shippingInformation,
    returnPolicy: product.returnPolicy,
    minimumOrderQuantity: product.minimumOrderQuantity,
    thumbnail: product.image?.trim() ? new URL(product.image, localUrl).href : undefined,
    images: product.images?.map((url) => new URL(url, localUrl).href),
  }));
  if (!options.live) {
    window.fetch = async (input) => {
      const url = new URL(input, window.location.href);
      if (url.href === enrichmentUrl && source === 'dummyjson') {
        control.enrichmentCalls += 1;
        assert(control.enrichmentCalls === 1, 'Only one enrichment read per fixture');
        return {
          ok: true, json: async () => ({ local: {}, dummyjson: options.enrichment || {} }),
        };
      }
      if (url.hostname === 'api.frankfurter.dev') {
        control.rateCalls += 1;
        if (control.rateMode === 'error') throw new Error('Private rate failure detail');
        if (control.rateMode === 'pending') {
          await new Promise((resolve) => { control.finishRates = resolve; });
        }
        if (control.rateMode === 'error') throw new Error('Private rate failure detail');
        return {
          ok: true,
          json: async () => ['INR', 'EUR', 'GBP'].map((quote, index) => ({
            date: new Date().toISOString().slice(0, 10),
            base: 'USD',
            quote,
            rate: [90, 0.9, 0.75][index],
          })),
        };
      }
      control.calls += 1;
      control.requests.push(url.href);
      if (url.href !== (source === 'local' ? localUrl : apiUrl)) {
        control.unexpected.push(url.href);
        throw new Error(`Unexpected product endpoint: ${url.href}`);
      }
      if (control.mode === 'error') throw new Error('Private product failure detail');
      if (control.mode === 'pending') {
        await new Promise((resolve) => { control.finish = resolve; });
      }
      if (control.mode === 'error') throw new Error('Private product failure detail');
      return {
        ok: true,
        json: async () => structuredClone(source === 'dummyjson' ? {
          products: apiRecords, total: apiRecords.length, skip: 0, limit: apiRecords.length,
        } : records),
      };
    };
  }
  const NativeObserver = window.MutationObserver;
  window.MutationObserver = class extends NativeObserver {
    observe(...args) { control.observes += 1; super.observe(...args); }

    disconnect() { control.disconnects += 1; super.disconnect(); }
  };
  const store = await import('../scripts/state/app-state.js');
  const owner = await import('../scripts/utils/product-discovery-context.js');
  const context = owner.getProductDetailContext();
  if (options.live) window.history.replaceState(null, '', fixtureUrl);
  const { subscribe } = context;
  context.subscribe = (listener) => {
    control.active += 1;
    const off = subscribe((snapshot) => {
      control.publications += 1;
      control.lastSnapshot = snapshot;
      listener(snapshot);
    });
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      control.active -= 1;
      off();
    };
  };
  const { default: decorateGallery } = await import('../blocks/product-image-gallery/product-image-gallery.js');
  const { default: decorateInformation } = await import('../blocks/product-information/product-information.js');
  const { default: decorateActions } = await import('../blocks/product-actions/product-actions.js');
  const { default: decorateTabs } = await import('../blocks/product-tabs/product-tabs.js');
  const { default: decorateRelated } = await import('../blocks/related-products/related-products.js');
  const decorators = {
    'product-image-gallery': decorateGallery,
    'product-information': decorateInformation,
    'product-actions': decorateActions,
    'product-tabs': decorateTabs,
    'related-products': decorateRelated,
  };
  const fixtureRoot = document.getElementById('fixture');
  function mount(name, authored = false) {
    const block = document.createElement('div');
    block.className = name;
    if (authored) {
      const row = document.createElement('div');
      const cell = document.createElement('div');
      const heading = document.createElement('h2');
      heading.textContent = 'Authored introduction';
      const link = document.createElement('a');
      link.href = '#authored';
      const strong = document.createElement('strong');
      strong.textContent = 'Preserved rich content';
      link.append(strong);
      cell.append(heading, link);
      row.append(cell);
      block.append(row);
    }
    if (options.layout) {
      const wrapper = document.createElement('div');
      wrapper.className = `${name}-wrapper`;
      wrapper.append(block);
      fixtureRoot.classList.add(`${name}-container`);
      fixtureRoot.append(wrapper);
    } else {
      fixtureRoot.append(block);
    }
    decorators[name](block);
    return block;
  }
  const names = options.blocks || ['product-image-gallery', 'product-information'];
  const blocks = names.map((name) => mount(name, options.authored));
  return {
    blocks,
    gallery: blocks.find((block) => block.className === 'product-image-gallery'),
    information: blocks.find((block) => block.className === 'product-information'),
    actions: blocks.find((block) => block.className === 'product-actions'),
    tabs: blocks.find((block) => block.className === 'product-tabs'),
    related: blocks.find((block) => block.className === 'related-products'),
    storage,
    store,
    owner,
    control,
    mount,
    redecorate: (block) => decorators[block.className](block),
  };
}

async function ready(fixture) {
  await waitFor(() => fixture.blocks.every((block) => block.dataset.productStatus === 'ready'));
}

async function priced(fixture) {
  await ready(fixture);
  await waitFor(() => ['ready', 'error'].includes(fixture.owner.getDiscoveryPricing().getSnapshot().status));
}

const priceText = (fixture) => fixture.information.querySelector('.product-information-price').textContent;
const selectedImage = (fixture) => fixture.gallery.querySelector('.product-image-gallery-main-image');
const thumbnails = (fixture) => [...fixture.gallery.querySelectorAll('.product-image-gallery-thumbnail')];

function actionControls(block) {
  const find = (name) => block.querySelector(`.product-actions-${name}`);
  return Object.fromEntries(['input', 'increase', 'decrease', 'quantity', 'add', 'wishlist',
    'content', 'feedback', 'error', 'cart', 'capacity'].map((name) => [name, find(name)]));
}

function enterQuantity(controls, win, value) {
  controls.input.value = String(value);
  controls.input.dispatchEvent(new win.Event('input', { bubbles: true }));
}

if (parameters.has('fixture')) {
  window.setupPDP = setup;
} else if (parameters.has('preview')) {
  document.body.classList.add('pdp-preview');
  document.querySelector('main > h1').remove();
  document.getElementById('test-results').remove();
  const source = parameters.get('source') || 'dummyjson';
  const fixture = await setup({
    source,
    live: true,
    layout: true,
    productId: parameters.get('productId'),
    blocks: ['product-image-gallery', 'product-information', 'product-actions',
      'product-tabs', 'related-products'],
  });
  window.previewPDP = fixture;
}

async function run() {
  const results = {
    passed: 0, failed: 0, failures: [], skipped: [],
  };
  async function test(name, options, check) {
    if (parameters.get('only') === 'product-image-gallery'
      && !name.startsWith('Gallery:') && !name.startsWith('API: normalized multiple images')
      && !name.startsWith('Native Enter/Space') && !name.includes('image failure')
      && !name.includes('image array') && !name.includes('shared owner')
      && !name.includes('removal preserves') && !name.includes('Late catalogue')) return;
    if (parameters.get('only') === 'layout' && !name.includes('Composition:')) return;
    if (parameters.get('only') === 'product-actions'
      && !name.includes('Actions') && !name.includes('stock ownership')) return;
    if (parameters.get('only') === 'product-information'
      && !name.startsWith('Information:') && !name.includes('Scoped')
      && !name.includes('shared owner') && !name.includes('removal preserves')
      && !name.includes('Late catalogue') && !name.includes('retry')
      && !name.includes('pricing') && !name.includes('optional')
      && !name.includes('independent product-information')) return;
    if (parameters.get('only') === 'scoped-fixes'
      && !name.includes('Scoped') && !name.startsWith('API: normalized multiple images')
      && !name.startsWith('Native Enter/Space')) return;
    if (parameters.get('only') === 'product-tabs') {
      if (!name.includes('Details')) return;
      const source = parameters.get('source');
      if (source && source !== (options.source || 'local')) return;
    }
    if (parameters.get('only') === 'related-products') {
      if (!name.includes('Related')) return;
      const source = parameters.get('source');
      if (source && source !== (options.source || 'local')) return;
    }
    const frame = document.createElement('iframe');
    frame.title = 'Isolated PDP fixture';
    frame.hidden = !options.visible;
    frame.style.cssText = 'width:100%;height:850px;border:0';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    frame.src = '/test/pdp-blocks.html?fixture';
    document.body.append(frame);
    const result = document.createElement('li');
    try {
      await loaded;
      const fixture = await frame.contentWindow.setupPDP(options);
      await check(fixture, frame.contentWindow);
      assert(fixture.control.unexpected.length === 0, 'No unexpected catalogue endpoint');
      assert(fixture.control.enrichmentCalls === (
        options.source === 'dummyjson' && fixture.control.calls > 0 ? 1 : 0
      ), 'Only DummyJSON reads enrichment, once per fixture');
      results.passed += 1;
      result.textContent = `PASS: ${name}`;
    } catch (error) {
      results.failed += 1;
      results.failures.push(`${name}: ${error.stack || error.message}`);
      result.textContent = `FAIL: ${name}: ${error.message}`;
    } finally {
      frame.remove();
      document.getElementById('test-results').append(result);
    }
  }

  for (const source of ['local', 'dummyjson']) {
    const id = source === 'local' ? 'P001' : '1';
    const product = sample(source);
    const merchandising = {
      badge: 'Supplied badge',
      subtitle: 'Supplied subtitle',
      highlights: ['Supplied feature one', 'Supplied feature two', 'Supplied feature three',
        'Supplied feature four'],
      specifications: {
        Fifth: 'Fifth value',
        First: 'First value',
        Second: 'Second value',
        Third: 'Third value',
        Fourth: 'Fourth value',
        Blank: ' ',
      },
      specificationHighlightKeys: ['Second', 'First', 'Blank', 'Third', 'Fourth', 'Fifth'],
    };
    const informationOptions = (fields = {}, provider = {}) => ({
      source,
      blocks: ['product-information'],
      products: [sample(source, { ...fields, ...provider })],
      enrichment: { [id]: fields },
    });
    const structured = [
      {
        key: 'processor', icon: 'cpu', label: 'Custom processor', value: 'Authored CPU',
      },
      {
        key: 'ram', icon: 'memory', label: 'Custom memory', value: 'Authored RAM',
      },
      {
        key: 'storage', icon: 'hard-drive', label: 'Custom storage', value: 'Authored SSD',
      },
      {
        key: 'display',
        icon: 'monitor',
        label: 'Custom display',
        value: 'A longer authored display value that wraps across several lines',
      },
    ];
    await test(`Information: ${source} structured cells and three checked features match JSON`, {
      ...informationOptions({
        specificationHighlights: structured,
        specificationHighlightKeys: ['Other'],
        specifications: { Other: 'Legacy value' },
        highlights: ['First authored feature', 'Second authored feature', 'Third authored feature'],
        pdpContentProvenance: { kind: 'demonstration' },
      }),
      visible: true,
      layout: true,
    }, async (fixture, win) => {
      await priced(fixture);
      const rows = [...fixture.information.querySelectorAll('.product-information-summary')];
      assert(rows.length === 4);
      rows.forEach((row, index) => {
        assert(row.dataset.specificationKey === structured[index].key);
        assert(row.querySelector('dt').textContent === structured[index].label);
        assert(row.querySelector('dd').textContent === structured[index].value);
        assert(row.querySelector('svg').dataset.icon === structured[index].icon);
      });
      const features = fixture.information.querySelector('.product-information-features');
      assert(features.children.length === 3);
      assert([...features.children].map((row) => row.textContent).join('|')
        === 'First authored feature|Second authored feature|Third authored feature');
      assert([...features.querySelectorAll('svg')].every((icon) => (
        icon.getAttribute('aria-hidden') === 'true' && icon.getAttribute('focusable') === 'false'
        && win.getComputedStyle(icon).color === 'rgb(21, 128, 61)'
      )));
      assert(!fixture.information.querySelector('.product-information-demonstration').hidden);
      assert(fixture.information.textContent.includes('manufacturer specifications'));
      assert(!fixture.information.querySelector('.product-information-availability'));
      for (const width of [320, 360, 768, 900, 1100, 1280, 1440]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        assert(win.document.documentElement.scrollWidth <= win.innerWidth, `${width}px overflow`);
        const bounds = rows.map((row) => row.getBoundingClientRect());
        if (fixture.information.getBoundingClientRect().width >= 320) {
          assert(bounds.every((box) => Math.abs(box.top - bounds[0].top) < 1));
          assert(bounds.every((box) => Math.abs(box.width - bounds[0].width) < 1));
          const labels = rows.map((row) => row.querySelector('dt').getBoundingClientRect());
          assert(labels.every((box) => Math.abs(box.top - labels[0].top) < 1));
          assert(rows.slice(1).every((row) => win.getComputedStyle(row).borderLeftWidth === '1px'));
        }
        rows.forEach((row) => {
          const icon = row.querySelector('svg').getBoundingClientRect();
          const value = row.querySelector('dd span').getBoundingClientRect();
          const label = row.querySelector('dt').getBoundingClientRect();
          assert(icon.bottom <= value.top + 1 && value.bottom <= label.top + 1);
        });
      }
    });
    await test(`Information: ${source} long structured text wraps without markup or overflow`, {
      ...informationOptions({
        specificationHighlights: structured.map((entry) => ({
          ...entry,
          label: 'An unusually long authored specification label with several words',
          value: '<img src=x onerror=alert(1)> ALongUnbrokenAuthoredHardwareConfigurationValue',
        })),
      }),
      visible: true,
      layout: true,
    }, async (fixture, win) => {
      await priced(fixture);
      const rows = [...fixture.information.querySelectorAll('.product-information-summary')];
      assert(rows.length === 4 && !fixture.information.querySelector('.product-information-summary img'));
      for (const width of [320, 360, 768, 900, 1100, 1280, 1440]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        assert(win.document.documentElement.scrollWidth <= width);
        rows.forEach((row) => {
          const value = row.querySelector('dd').getBoundingClientRect();
          const label = row.querySelector('dt').getBoundingClientRect();
          assert(value.bottom <= label.top + 1);
          assert(row.scrollWidth <= row.clientWidth);
        });
      }
    });
    await test(
      `Information: ${source} explicit empty structured highlights do not invent cells`,
      informationOptions({
        specificationHighlights: [],
        specificationHighlightKeys: ['Legacy'],
        specifications: { Legacy: 'Supplied legacy value' },
        highlights: [],
      }),
      async (fixture) => {
        await priced(fixture);
        const summaries = fixture.information.querySelector('.product-information-summaries');
        assert(summaries.hidden && !summaries.children.length);
        assert(fixture.information.querySelector('.product-information-features').hidden);
      },
    );
    await test(
      `Information: ${source} additional structured icon identifiers are decorative`,
      informationOptions({
        specificationHighlights: [
          {
            key: 'form', icon: 'laptop', label: 'Form', value: 'Supplied form',
          },
          {
            key: 'battery', icon: 'battery', label: 'Battery', value: 'Supplied battery',
          },
          {
            key: 'protection', icon: 'shield-check', label: 'Protection', value: 'Supplied protection',
          },
        ],
      }),
      async (fixture) => {
        await priced(fixture);
        const icons = [...fixture.information.querySelectorAll('.product-information-summary svg')];
        assert(icons.map((icon) => icon.dataset.icon).join(',') === 'laptop,battery,shield-check');
        assert(icons.every((icon) => icon.getAttribute('aria-hidden') === 'true'
          && icon.querySelector('path').getAttribute('d')));
      },
    );
    await test(
      `Information: ${source} decorative hardware icons and exact configured values`,
      informationOptions({
        specifications: {
          processor: 'Supplied CPU',
          ram: 'Supplied RAM',
          storage: 'Supplied storage',
          display: 'Supplied display',
          Other: 'Not selected',
        },
        specificationHighlightKeys: ['ram', 'processor', 'display', 'storage', 'Other'],
        highlights: ['Supplied wording <strong>unchanged</strong>', 'Second supplied feature'],
      }),
      async (fixture) => {
        await priced(fixture);
        const rows = [...fixture.information.querySelectorAll('.product-information-summary')];
        assert(rows.map((row) => row.dataset.specificationKey).join(',')
          === 'ram,processor,display,storage');
        assert(rows.map((row) => row.querySelector('dd').textContent).join(',')
          === 'Supplied RAM,Supplied CPU,Supplied display,Supplied storage');
        assert(rows.map((row) => row.querySelector('svg').dataset.icon).join(',')
          === 'memory,processor,display,storage');
        const icons = [...fixture.information.querySelectorAll('.product-information-summary svg, '
          + '.product-information-features svg')];
        assert(icons.every((icon) => icon.namespaceURI === 'http://www.w3.org/2000/svg'
          && icon.getAttribute('aria-hidden') === 'true'
          && icon.getAttribute('focusable') === 'false'
          && icon.querySelector('path').getAttribute('d')));
        const features = fixture.information.querySelector('.product-information-features');
        assert(features.firstElementChild.textContent === 'Supplied wording <strong>unchanged</strong>');
        assert(!features.querySelector('strong'));
        assert([...features.querySelectorAll('svg')].every((icon) => icon.dataset.icon === 'check'));
        const summaries = fixture.information.querySelector('.product-information-summaries');
        assert(summaries.nextElementSibling === features);
        assert(summaries.previousElementSibling.className === 'product-information-discount');
      },
    );
    await test(
      `Information: ${source} unknown and convertible specification icons`,
      informationOptions({
        specifications: {
          constructor: 'Supplied unknown key',
          'form factor': 'Supplied form',
          hinge: 'Supplied hinge',
          Blank: ' ',
        },
        specificationHighlightKeys: ['constructor', 'form factor', 'Blank', 'hinge', 'Missing'],
      }),
      async (fixture) => {
        await priced(fixture);
        const rows = [...fixture.information.querySelectorAll('.product-information-summary')];
        assert(rows.map((row) => row.dataset.specificationKey).join(',')
          === 'constructor,form factor,hinge');
        assert(rows.map((row) => row.querySelector('svg').dataset.icon).join(',')
          === 'information,convertible,hinge');
      },
    );
    await test(
      `Information: ${source} supplied identity, zero rating/count and limited highlights`,
      informationOptions(merchandising, { rating: 0, reviewCount: 0, originalPrice: 20 }),
      async (fixture) => {
        await priced(fixture);
        const find = (name) => fixture.information.querySelector(`.product-information-${name}`);
        assert(find('badge').textContent === merchandising.badge && !find('badge').hidden);
        assert(find('subtitle').textContent === merchandising.subtitle && !find('subtitle').hidden);
        assert(find('rating').textContent === 'Rating 0 out of 5' && !find('rating').hidden);
        assert(find('review-count').textContent === 'Review count: 0');
        assert(!find('review-count').hidden && find('demonstration').hidden);
        assert(!find('comparison').hidden && find('original-price').textContent === '$20.00');
        assert(find('original-price').tagName === 'DEL' && find('savings').textContent === 'Save $10.00');
        assert([...find('summaries').querySelectorAll('dt')].map((node) => node.textContent)
          .join(',') === 'Second,First,Third,Fourth');
        assert(find('features').children.length === 3);
        assert(find('features').lastElementChild.textContent === 'Supplied feature three');
        assert(fixture.owner.getProductDetailContext().getSnapshot().product
          === fixture.store.getState().products[0]);
      },
    );
    await test(`Information: ${source} review action without Tabs stays on page with feedback`, {
      ...informationOptions(), visible: true,
    }, async (fixture, win) => {
      await priced(fixture);
      const affordance = fixture.information.querySelector('.product-information-write-review');
      const explanation = win.document.getElementById(affordance.getAttribute('aria-describedby'));
      assert(affordance.textContent === 'Write a Review' && affordance.getClientRects().length);
      assert(affordance.tagName === 'BUTTON' && !affordance.disabled);
      assert(!affordance.hasAttribute('href'));
      assert(explanation.textContent === '');
      const before = win.location.href;
      const state = fixture.store.getState();
      affordance.focus();
      assert(win.document.activeElement === affordance);
      affordance.click();
      if (typeof window.pressPDPKey === 'function') await window.pressPDPKey('Enter');
      else results.skipped.push(`${source}: Information native review key requires pressPDPKey.`);
      assert(win.location.href === before && fixture.store.getState() === state);
      assert(!fixture.information.querySelector('form'));
      assert(explanation.textContent === 'Review form is not available on this page.');
    });
    await test(
      `Information: ${source} absent merchandising stays omitted without invented facts`,
      informationOptions({}, { discountPercentage: 15 }),
      async (fixture) => {
        await priced(fixture);
        for (const name of ['badge', 'subtitle', 'rating', 'review-count', 'comparison',
          'summaries', 'features', 'demonstration']) {
          assert(fixture.information.querySelector(`.product-information-${name}`).hidden, name);
        }
        assert(fixture.information.querySelector('.product-information-original-price')
          .textContent === '', 'Discount percentage must not reconstruct an original price');
      },
    );
    await test(
      `Information: ${source} demonstration claims are disclosed, never genuine comparisons`,
      informationOptions({
        ...merchandising, pdpContentProvenance: { kind: 'demonstration', source: 'Test fixture' },
      }, { reviewCount: 3, originalPrice: 20 }),
      async (fixture) => {
        await priced(fixture);
        const disclosure = fixture.information.querySelector('.product-information-demonstration');
        assert(!disclosure.hidden && disclosure.textContent.includes('not verified product claims'));
        const count = fixture.information.querySelector('.product-information-review-count');
        assert(count.textContent === 'Demonstration review count: 3');
        assert(count.getAttribute('aria-describedby') === disclosure.id);
        assert(fixture.information.querySelector('.product-information-comparison').hidden);
      },
    );
    for (const scenario of ['equal', 'zero', 'pending', 'failure', 'fallback', 'unavailable']) {
      await test(`Information: ${source} ${scenario} original-price comparison`, {
        ...informationOptions({}, {
          price: scenario === 'zero' ? 0 : 10,
          ...(scenario === 'unavailable' ? { price: undefined } : {}),
          originalPrice: scenario === 'equal' ? 10 : 20,
          ...(scenario === 'failure' ? { price: Number.MAX_VALUE, originalPrice: Number.MAX_VALUE } : {}),
          ...(scenario === 'unavailable' && source === 'local'
            ? { price: Number.MAX_VALUE, originalPrice: Number.MAX_VALUE } : {}),
        }),
        currency: ['pending', 'fallback'].includes(scenario) ? 'EUR' : 'USD',
        rateMode: { pending: 'pending', fallback: 'error' }[scenario] || 'success',
      }, async (fixture) => {
        await ready(fixture);
        const comparison = fixture.information.querySelector('.product-information-comparison');
        if (scenario === 'pending') {
          await waitFor(() => fixture.control.finishRates);
          assert(comparison.hidden);
          fixture.control.finishRates();
        }
        await priced(fixture);
        assert(comparison.hidden === ['equal', 'pending', 'failure', 'unavailable'].includes(scenario));
        if (scenario === 'zero') {
          assert(priceText(fixture) === '$0.00');
          assert(fixture.information.querySelector('.product-information-savings')
            .textContent === 'Save $20.00');
        }
        if (scenario === 'fallback') {
          assert(!fixture.information.querySelector('.product-information-price-notice').hidden);
          assert(fixture.information.querySelector('.product-information-original-price')
            .textContent === '$20.00');
        }
      });
    }
    await test(`Information: ${source} currency transitions, stable nodes and instance lifecycle`, {
      ...informationOptions(merchandising, { originalPrice: 20 }), visible: true,
    }, async (fixture, win) => {
      await priced(fixture);
      const first = fixture.information;
      const second = fixture.mount('product-information');
      const original = first.querySelector('.product-information-original-price');
      const review = first.querySelector('.product-information-write-review');
      assert(review.getAttribute('aria-describedby')
        !== second.querySelector('.product-information-write-review').getAttribute('aria-describedby'));
      const nodes = [...first.querySelectorAll('article *')];
      const mutations = [];
      const observer = new win.MutationObserver((changes) => mutations.push(...changes));
      observer.observe(first.querySelector('article'), {
        subtree: true, childList: true, characterData: true, attributes: true,
      });
      review.focus();
      fixture.store.addToCart(id, 1);
      await new Promise((resolve) => { win.setTimeout(resolve, 0); });
      assert(!mutations.length, 'Unchanged shared updates must not mutate Information nodes');
      observer.disconnect();
      fixture.store.setCurrency('EUR');
      const pricing = fixture.owner.getDiscoveryPricing();
      await waitFor(() => pricing.getSnapshot().status === 'ready'
        && pricing.getSnapshot().targetCurrency === 'EUR');
      assert(first.querySelector('.product-information-comparison').hidden);
      assert(original.textContent === '' && win.document.activeElement === review);
      fixture.store.setCurrency('USD');
      await waitFor(() => original.textContent === '$20.00');
      assert(nodes.every((node) => first.contains(node)) && win.document.activeElement === review);
      fixture.redecorate(first);
      fixture.redecorate(first);
      assert(first.querySelectorAll('article').length === 1 && fixture.control.active === 2);
      first.remove();
      await waitFor(() => fixture.control.active === 1);
      const markup = first.innerHTML;
      fixture.store.setCurrency('GBP');
      await waitFor(() => pricing.getSnapshot().status === 'ready'
        && pricing.getSnapshot().targetCurrency === 'GBP');
      assert(first.innerHTML === markup);
      win.document.getElementById('fixture').append(first);
      fixture.redecorate(first);
      assert(fixture.control.active === 2 && first.querySelector('.product-information-comparison').hidden);
      assert(fixture.control.calls === 1);
    });
    await test(`Information: ${source} supplied long text is safe and responsive`, {
      ...informationOptions({
        ...merchandising,
        badge: 'b'.repeat(160),
        subtitle: '<img src=x onerror=alert(1)>',
        specifications: { ...merchandising.specifications, Second: 's'.repeat(240) },
        highlights: ['f'.repeat(240)],
      }),
      visible: true,
      layout: true,
    }, async (fixture, win) => {
      await priced(fixture);
      assert(!fixture.information.querySelector('img'));
      assert(fixture.information.querySelector('.product-information-subtitle').textContent
        === '<img src=x onerror=alert(1)>');
      const summaries = fixture.information.querySelector('.product-information-summaries');
      for (const width of [320, 360, 768, 900, 1100, 1280, 1440]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        assert(win.document.documentElement.scrollWidth <= win.innerWidth, `${width}px overflow`);
        const columns = win.getComputedStyle(summaries).gridTemplateColumns.split(' ').length;
        const columnWidth = fixture.information.getBoundingClientRect().width;
        const expectedColumns = columnWidth >= 320 ? 4 : 2;
        assert(columns === (columnWidth < 220 ? 1 : expectedColumns));
      }
    });
    await test(
      `Information: ${source} rounded-zero savings are not advertised`,
      informationOptions({}, { price: 10, originalPrice: 10.001 }),
      async (fixture) => {
        await priced(fixture);
        assert(fixture.information.querySelector('.product-information-comparison').hidden);
      },
    );
    await test(
      `Information: ${source} retry listeners stop on removal and bind once on reconnect`,
      informationOptions(),
      async (fixture, win) => {
        await priced(fixture);
        const context = fixture.owner.getProductDetailContext();
        const retry = fixture.information.querySelector('.product-information-retry');
        const originalRetry = context.retry;
        let attempts = 0;
        context.retry = () => { attempts += 1; return originalRetry(); };
        for (const cycle of [1, 2]) {
          fixture.information.remove();
          await waitFor(() => fixture.control.active === 0);
          retry.click();
          assert(attempts === cycle - 1);
          win.document.getElementById('fixture').append(fixture.information);
          retry.click();
          assert(attempts === cycle - 1, 'Reattached controls need explicit redecoration');
          fixture.redecorate(fixture.information);
          fixture.redecorate(fixture.information);
          retry.click();
          assert(attempts === cycle && fixture.control.active === 1);
        }
        assert(fixture.control.calls === 1);
      },
    );
    const names = ['product-image-gallery', 'product-information', 'product-actions',
      'product-tabs', 'related-products'];
    const compositions = [
      ['complete', names],
      ['without Details', names.filter((name) => name !== 'product-tabs')],
      ['without Related', names.filter((name) => name !== 'related-products')],
      ...names.slice(0, 3).map((missing) => [
        `without ${missing}`, names.filter((name) => name !== missing),
      ]),
      ...names.map((name) => [`independent ${name}`, [name]]),
    ];
    for (const [label, blocks] of compositions) {
      await test(`${source}: Composition: ${label}`, {
        source,
        blocks,
        layout: true,
        visible: true,
        products: [product, ...[2, 3, 4].map((index) => sample(source, {
          id: source === 'local' ? `P00${index}` : String(index),
          name: `Related fixture ${index}`,
        }))],
      }, async (fixture, win) => {
        await priced(fixture);
        const root = win.document.getElementById('fixture');
        const introduction = win.document.createElement('div');
        introduction.className = 'default-content-wrapper';
        introduction.textContent = 'Authored introduction';
        root.prepend(introduction);
        const snapshot = fixture.owner.getProductDetailContext().getSnapshot();
        assert(snapshot.product === fixture.store.getState().products[0]);
        const originalNodes = fixture.blocks.map((block) => block.querySelector('[class$="-content"]'));
        const bounds = (node) => node.getBoundingClientRect();
        for (const width of [320, 768, 900, 1099, 1100, 1280, 1440]) {
          win.frameElement.style.width = `${width}px`;
          await waitFor(() => win.innerWidth === width);
          await win.document.fonts.ready;
          assert(
            win.document.documentElement.scrollWidth <= win.innerWidth,
            `${width}px: no page overflow`,
          );
          assert([...root.children].slice(1).every((wrapper, index) => (
            wrapper.firstElementChild === fixture.blocks[index]
          )), 'Authored block order stays unchanged');
          fixture.blocks.forEach((block, index) => {
            const box = bounds(block);
            assert(box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= width + 1);
            assert(box.top >= bounds(introduction).bottom - 1);
            assert(block.querySelector('[class$="-content"]') === originalNodes[index]);
          });
          const composed = fixture.gallery && fixture.information && fixture.actions;
          if (!composed || width < 900) {
            fixture.blocks.forEach((block, index) => {
              if (index) assert(bounds(block).top >= bounds(fixture.blocks[index - 1]).bottom - 1);
            });
          } else {
            const gallery = bounds(fixture.gallery);
            const information = bounds(fixture.information);
            const actions = bounds(fixture.actions);
            assert(gallery.right < information.left
              && Math.abs(gallery.top - information.top) <= 1);
            if (width < 1100) {
              assert(Math.abs(information.left - actions.left) <= 1);
              assert(actions.top >= information.bottom && actions.top - information.bottom <= 32);
            } else {
              assert(information.right < actions.left && Math.abs(actions.top - gallery.top) <= 1);
              assert(gallery.width > information.width && information.width > actions.width);
            }
            const bottom = Math.max(gallery.bottom, information.bottom, actions.bottom);
            [fixture.tabs, fixture.related].filter(Boolean).forEach((block) => {
              assert(bounds(block).top >= bottom);
            });
            if (fixture.tabs && fixture.related && width >= 1100) {
              const details = bounds(fixture.tabs);
              const related = bounds(fixture.related);
              assert(details.right < related.left && Math.abs(details.top - related.top) <= 1);
              assert(details.width > related.width);
              assert(Math.abs(details.left - gallery.left) <= 1);
              assert(Math.abs(related.right - actions.right) <= 1);
            } else {
              [fixture.tabs, fixture.related].filter(Boolean).forEach((block) => {
                assert(Math.abs(bounds(block).left - gallery.left) <= 1);
                assert(Math.abs(bounds(block).right
                  - Math.max(information.right, actions.right)) <= 1);
              });
              if (fixture.tabs && fixture.related) {
                assert(bounds(fixture.related).top >= bounds(fixture.tabs).bottom);
              }
            }
          }
          const controls = [...root.querySelectorAll('button, input, a')]
            .filter((node) => node.getClientRects().length && !node.disabled);
          controls.forEach((control) => {
            assert(bounds(control).left >= 0 && bounds(control).right <= width + 1);
          });
          controls.forEach((first, index) => controls.slice(index + 1).forEach((second) => {
            if (first.contains(second) || second.contains(first)) return;
            const firstBox = bounds(first);
            const secondBox = bounds(second);
            assert(Math.min(firstBox.right, secondBox.right)
              - Math.max(firstBox.left, secondBox.left) <= 1
              || Math.min(firstBox.bottom, secondBox.bottom)
              - Math.max(firstBox.top, secondBox.top) <= 1, `${width}px: controls do not overlap`);
          }));
          if (fixture.related) assert(fixture.related.querySelectorAll('li').length === 3);
          if (fixture.actions) {
            const { input } = actionControls(fixture.actions);
            input.focus();
            assert(win.document.activeElement === input);
            assert(win.getComputedStyle(input).outlineStyle === 'solid');
            assert(parseFloat(win.getComputedStyle(input).outlineWidth) >= 3);
          }
        }
        if (fixture.actions) {
          const controls = actionControls(fixture.actions);
          enterQuantity(controls, win, '2');
          controls.add.click();
          assert(fixture.store.getState().cart[0].quantity === 2);
          controls.wishlist.click();
          assert(fixture.store.getState().wishlistIds.includes(id));
          assert(controls.input.value === '2');
        }
        assert(fixture.control.calls === 1);
        assert(fixture.owner.getProductDetailContext().getSnapshot().product === snapshot.product);
      });
    }
    for (const populated of [false, true]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Scoped single image and ${populated ? 'populated' : 'empty'} metadata visibility`, {
        source,
        visible: true,
        products: [sample(source, populated ? {} : { brand: undefined, category: undefined })],
      }, async (fixture, win) => {
        await priced(fixture);
        const navigation = fixture.gallery.querySelector('.product-image-gallery-navigation');
        const strip = fixture.gallery.querySelector('.product-image-gallery-thumbnails');
        const metadata = fixture.information.querySelector('.product-information-metadata');
        for (const width of [320, 768, 1280]) {
          win.frameElement.style.width = `${width}px`;
          // eslint-disable-next-line no-await-in-loop
          await waitFor(() => win.innerWidth === width);
          for (const control of [navigation, strip]) {
            assert(control.hidden && win.getComputedStyle(control).display === 'none');
            assert(control.getClientRects().length === 0);
          }
          assert(metadata.hidden === !populated);
          assert(win.getComputedStyle(metadata).display === (populated ? 'flex' : 'none'));
          assert(Boolean(metadata.getClientRects().length) === populated);
          const root = win.document.documentElement;
          assert(root.scrollWidth <= root.clientWidth);
        }
      });
    }
    for (const rateMode of ['success', 'error']) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Scoped price and notice mutations with ${rateMode} rates`, {
        source,
        visible: true,
        currency: 'EUR',
        rateMode: 'pending',
        blocks: ['product-information', 'product-actions'],
      }, async (fixture, win) => {
        await ready(fixture);
        await waitFor(() => fixture.control.finishRates);
        const price = fixture.information.querySelector('.product-information-price');
        const notice = fixture.information.querySelector('.product-information-price-notice');
        const content = fixture.information.querySelector('article');
        const input = fixture.actions.querySelector('input');
        const records = [];
        const observer = new win.MutationObserver((mutations) => records.push(...mutations));
        [price, notice].forEach((node) => observer.observe(node, {
          childList: true, characterData: true, subtree: true,
        }));
        function drain() {
          records.push(...observer.takeRecords());
          return records.splice(0);
        }
        function commerceStable(selected) {
          const priceNode = price.firstChild;
          const noticeNode = notice.firstChild;
          input.focus();
          fixture.store.setWishlistSelected(id, selected);
          fixture.store.addToCart(id, 1);
          assert(drain().length === 0, 'Unchanged price and notice must not mutate');
          assert(price.firstChild === priceNode && notice.firstChild === noticeNode);
          assert(fixture.information.querySelector('article') === content);
          assert(win.document.activeElement === input);
        }
        try {
          assert(price.textContent === 'Loading price...');
          commerceStable(true);
          fixture.control.rateMode = rateMode;
          fixture.control.finishRates();
          await priced(fixture);
          assert(drain().some((mutation) => mutation.target === price));
          assert(price.textContent === fixture.owner.getDiscoveryPricing().formatPrice(id, 'en'));
          assert(notice.textContent === (rateMode === 'error'
            ? 'Prices shown in USD instead of EUR.' : ''));
          const noticeNode = notice.firstChild;
          commerceStable(false);
          fixture.store.setCurrency('USD');
          await priced(fixture);
          const changes = drain();
          assert(changes.some((mutation) => mutation.target === price));
          if (rateMode === 'error') {
            assert(changes.some((mutation) => mutation.target === notice));
            assert(notice.firstChild !== noticeNode);
          }
          assert(notice.hidden && notice.textContent === '');
          assert(price.textContent === fixture.owner.getDiscoveryPricing().formatPrice(id, 'en'));
          commerceStable(true);
          assert(fixture.control.calls === 1);
        } finally {
          observer.disconnect();
        }
      });
    }
    for (const name of ['product-image-gallery', 'product-information', 'product-actions']) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: ${name} alone`, { source, blocks: [name], authored: true }, async (fixture) => {
        await priced(fixture);
        assert(fixture.blocks[0].querySelector('a strong').textContent === 'Preserved rich content');
        assert(fixture.control.calls === 1);
        assert(fixture.control.active === 1);
        if (fixture.gallery) {
          assert(selectedImage(fixture).alt === product.name);
          assert(thumbnails(fixture).length === 0);
          assert(fixture.gallery.querySelector('.product-image-gallery-navigation').hidden);
        } else if (fixture.information) {
          assert(fixture.information.querySelector('h3').textContent === product.name);
          assert(priceText(fixture) === fixture.owner.getDiscoveryPricing().formatPrice(id, 'en'));
          assert(fixture.information.querySelector('dd').textContent === product.brand);
        } else {
          const block = fixture.blocks[0];
          assert(block.querySelector('.product-actions-input').value === '1');
          assert(block.querySelector('.product-actions-cart').textContent === 'In cart: 0');
          assert(block.querySelector('.product-actions-wishlist').getAttribute('aria-pressed') === 'false');
        }
      });
    }
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: shared owner, request, references, redecoration`, { source }, async (fixture) => {
      await priced(fixture);
      const snapshot = fixture.owner.getProductDetailContext().getSnapshot();
      assert(snapshot.product === fixture.store.getState().products[0]);
      assert(snapshot.appState === fixture.store.getState());
      assert(snapshot.pricing === fixture.owner.getDiscoveryPricing().getSnapshot());
      assert(Object.isFrozen(snapshot.product));
      fixture.blocks.forEach(fixture.redecorate);
      assert(fixture.control.calls === 1);
      assert(fixture.control.active === 2);
      assert(fixture.control.observes === 1, 'One removal observer per document');
      assert(fixture.information.querySelectorAll('article').length === 1);
      assert(fixture.gallery.querySelectorAll('figure').length === 1);
    });
    for (const [label, route, status, requests] of [
      ['missing', '/product', 'missing-id', 0],
      ['invalid', `/product?productId=${id}`, 'invalid-id', 0],
      ['not found', `/product?productId=unknown&source=${source}`, 'not-found', 1],
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: ${label} route`, { source, route }, async (fixture) => {
        const matches = (block) => block.dataset.productStatus === status;
        await waitFor(() => fixture.blocks.every(matches));
        fixture.blocks.forEach((block) => {
          assert(block.querySelector('[role="status"]').textContent.length > 0);
          assert(block.querySelector('[class$="-content"]').hidden);
          assert(block.querySelector('button').hidden);
        });
        assert(fixture.control.calls === requests);
      });
    }
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: loading and retry`, { source, mode: 'error' }, async (fixture) => {
      await waitFor(() => fixture.blocks.every((block) => block.dataset.productStatus === 'loading-error'));
      assert(!fixture.gallery.textContent.includes('Private'));
      assert(!fixture.information.textContent.includes('Private'));
      fixture.control.mode = 'pending';
      fixture.gallery.querySelector('.product-image-gallery-retry').click();
      fixture.information.querySelector('.product-information-retry').click();
      await waitFor(() => fixture.control.finish);
      fixture.blocks.forEach((block) => {
        assert(block.dataset.productStatus === 'loading');
        assert(block.getAttribute('aria-busy') === 'true');
      });
      fixture.control.finish();
      await priced(fixture);
      assert(fixture.control.calls === 2, 'One request per explicit retry, shared by blocks');
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: missing optional data`, {
      source, products: [{ id, name: '<img src=x onerror="alert(1)">' }],
    }, async (fixture) => {
      await priced(fixture);
      assert(fixture.gallery.textContent.includes('Image unavailable'));
      assert(!selectedImage(fixture));
      assert(priceText(fixture) === 'Price unavailable');
      assert(fixture.information.querySelector('.product-information-metadata').hidden);
      assert(fixture.information.querySelector('.product-information-description').hidden);
      assert(fixture.information.querySelector('.product-information-discount').hidden);
      assert(!fixture.information.querySelector('.product-information-availability'));
      assert(!fixture.information.querySelector('img'));
      assert(fixture.information.querySelector('.product-information-name').textContent.startsWith('<img'));
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: currency loading, formatting, canonical product`, {
      source, currency: 'INR', rateMode: 'pending',
    }, async (fixture) => {
      await ready(fixture);
      await waitFor(() => fixture.control.finishRates);
      assert(priceText(fixture) === 'Loading price...');
      fixture.control.finishRates();
      await priced(fixture);
      assert(priceText(fixture) === fixture.owner.getDiscoveryPricing().formatPrice(id, 'en'));
      assert(fixture.owner.getDiscoveryPricing().getSnapshot().amounts[id].currency === 'INR');
      assert(fixture.store.getState().products[0].price === 10);
      assert(fixture.store.getState().products[0].sourceCurrency === 'USD');
      assert(fixture.control.calls === 1);
      assert(fixture.control.rateCalls === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: truthful USD fallback`, { source, currency: 'EUR', rateMode: 'error' }, async (fixture) => {
      await priced(fixture);
      assert(priceText(fixture) === fixture.owner.getDiscoveryPricing().formatPrice(id, 'en'));
      assert(fixture.information.querySelector('.product-information-price-notice').textContent
            === 'Prices shown in USD instead of EUR.');
      assert(fixture.store.getState().selectedCurrency === 'EUR');
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: pricing failure independent of product readiness`, {
      source, products: [sample(source, { price: Number.MAX_VALUE })],
    }, async (fixture) => {
      await priced(fixture);
      assert(fixture.owner.getDiscoveryPricing().getSnapshot().status === 'error');
      assert(priceText(fixture) === 'Price unavailable');
      assert(fixture.information.dataset.productStatus === 'ready');
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: image failure without catalogue retry`, {
      source, products: [sample(source, { image: '/test/missing-product.png' })],
    }, async (fixture) => {
      await ready(fixture);
      await waitFor(() => fixture.gallery.textContent.includes('Image unavailable'));
      assert(selectedImage(fixture).hidden);
      assert(fixture.control.calls === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: source mismatch blocks requests and retry`, {
      source, metadataValues: [source === 'local' ? 'dummyjson' : 'local'],
    }, async (fixture) => {
      assert(fixture.blocks.every((block) => block.dataset.productStatus === 'loading-error'));
      fixture.blocks.forEach((block) => block.querySelector('button').click());
      await Promise.resolve();
      assert(fixture.control.calls === 0);
      assert(fixture.store.getState().status === 'idle');
    });
  }

  await test('Information: API sample review arrays are not genuine review counts', {
    source: 'dummyjson',
    blocks: ['product-information'],
    products: [sample('dummyjson', {
      rating: 2.56,
      reviews: [{ rating: 3, comment: 'Sample review' }, { rating: 4, comment: 'Another sample' }],
    })],
  }, async (fixture) => {
    await priced(fixture);
    const product = fixture.store.getState().products[0];
    assert(product.reviews.length === 2 && product.reviews.every((review) => review.demonstration));
    assert(product.reviewCount === undefined);
    assert(fixture.information.querySelector('.product-information-review-count').hidden);
    assert(fixture.information.querySelector('.product-information-rating').textContent
      === 'Rating 2.56 out of 5');
  });

  await test('API: normalized multiple images, keyboard, stable focus and independent instances', {
    source: 'dummyjson',
    visible: true,
    products: [sample('dummyjson', {
      images: ['/icons/search.svg', '/icons/search.svg?image=2', '/icons/search.svg?image=3'],
      stock: 7,
      discountPercentage: 15,
    })],
  }, async (fixture, win) => {
    await priced(fixture);
    const buttons = thumbnails(fixture);
    assert(buttons.length === 3, 'Deduplicate normalized primary image');
    const thumbStyle = win.getComputedStyle(buttons[0]);
    assert(thumbStyle.borderTopWidth === '2px' && thumbStyle.paddingTop === '4px');
    assert(buttons[0].getBoundingClientRect().width === 72);
    const arrow = fixture.gallery.querySelector('.product-image-gallery-next');
    assert(arrow.getBoundingClientRect().width === 44);
    assert(win.getComputedStyle(arrow).paddingTop === '0px');
    for (const width of [320, 768, 1280]) {
      win.frameElement.style.width = `${width}px`;
      // eslint-disable-next-line no-await-in-loop
      await waitFor(() => win.innerWidth === width);
      for (const name of ['navigation', 'thumbnails']) {
        const control = fixture.gallery.querySelector(`.product-image-gallery-${name}`);
        assert(!control.hidden && win.getComputedStyle(control).display === 'flex');
        assert(control.getClientRects().length > 0);
      }
      const strip = fixture.gallery.querySelector('.product-image-gallery-thumbnails');
      assert(win.getComputedStyle(strip).flexDirection === (width >= 900 ? 'column' : 'row'));
      const root = win.document.documentElement;
      assert(root.scrollWidth <= root.clientWidth);
    }
    buttons[0].focus();
    buttons[0].dispatchEvent(new win.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    assert(win.document.activeElement === buttons[2]);
    assert(buttons[2].getAttribute('aria-pressed') === 'true');
    assert(selectedImage(fixture).src.endsWith('?image=3'));
    const image = selectedImage(fixture);
    const second = fixture.mount('product-image-gallery');
    assert(second.querySelector('.product-image-gallery-main-image').src.endsWith('/icons/search.svg'));
    fixture.store.setCurrency('GBP');
    await waitFor(() => fixture.owner.getDiscoveryPricing().getSnapshot().targetCurrency === 'GBP'
          && fixture.owner.getDiscoveryPricing().getSnapshot().status === 'ready');
    assert(selectedImage(fixture) === image, 'Do not rebuild media on pricing updates');
    assert(win.document.activeElement === buttons[2], 'Do not lose focus on shared updates');
    assert(fixture.store.getState().products[0].stock === 7);
    assert(!fixture.information.querySelector('.product-information-availability'));
    assert(fixture.information.textContent.includes('15% discount'));
    const previous = fixture.gallery.querySelector('.product-image-gallery-previous');
    const next = fixture.gallery.querySelector('.product-image-gallery-next');
    function checkSelection(index, focused) {
      buttons.forEach((button, position) => {
        assert(button.getAttribute('aria-pressed') === String(position === index));
      });
      const expected = new URL(fixture.store.getState().products[0].images[index]);
      assert(selectedImage(fixture).src === expected.href);
      assert(previous.disabled === (index === 0));
      assert(next.disabled === (index === buttons.length - 1));
      if (focused) assert(win.document.activeElement === focused);
    }
    function key(name, index) {
      win.document.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', {
        key: name, bubbles: true, cancelable: true,
      }));
      checkSelection(index, buttons[index]);
    }
    key('ArrowLeft', 1);
    key('ArrowRight', 2);
    key('ArrowRight', 2);
    key('Home', 0);
    key('ArrowLeft', 0);
    key('End', 2);
    previous.click();
    checkSelection(1, buttons[2]);
    next.click();
    checkSelection(2, buttons[2]);
    next.click();
    checkSelection(2, buttons[2]);
    buttons[0].focus();
    buttons[0].click();
    checkSelection(0, buttons[0]);
    previous.click();
    checkSelection(0, buttons[0]);
    next.focus();
    next.dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 1 }));
    checkSelection(1, next);
    next.dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 1 }));
    checkSelection(2);
    assert(win.document.activeElement !== buttons[2], 'Mouse boundary clicks must not move focus to a thumbnail');
    assert(fixture.control.calls === 1);
  });

  if (typeof window.pressPDPKey === 'function') {
    await test('Native Enter/Space activation and boundary focus restoration', {
      source: 'dummyjson',
      visible: true,
      products: [sample('dummyjson', {
        images: ['/icons/search.svg', '/icons/search.svg?image=2', '/icons/search.svg?image=3'],
      })],
    }, async (fixture, win) => {
      await priced(fixture);
      const buttons = thumbnails(fixture);
      const previous = fixture.gallery.querySelector('.product-image-gallery-previous');
      const next = fixture.gallery.querySelector('.product-image-gallery-next');
      async function activate(control, key, index, focused) {
        control.focus();
        await window.pressPDPKey(key);
        assert(buttons[index].getAttribute('aria-pressed') === 'true');
        assert(selectedImage(fixture).src === fixture.store.getState().products[0].images[index]);
        assert(win.document.activeElement === focused);
        assert(previous.disabled === (index === 0));
        assert(next.disabled === (index === 2));
      }
      for (const key of ['Enter', 'Space']) {
        buttons[0].click();
        // eslint-disable-next-line no-await-in-loop
        await activate(next, key, 1, next);
        // eslint-disable-next-line no-await-in-loop
        await activate(next, key, 2, buttons[2]);
        // eslint-disable-next-line no-await-in-loop
        await activate(previous, key, 1, previous);
        // eslint-disable-next-line no-await-in-loop
        await activate(previous, key, 0, buttons[0]);
        // eslint-disable-next-line no-await-in-loop
        await activate(buttons[2], key, 2, buttons[2]);
        // eslint-disable-next-line no-await-in-loop
        await activate(buttons[0], key, 0, buttons[0]);
      }
      const focusStyle = win.getComputedStyle(buttons[0]);
      assert(focusStyle.outlineStyle === 'solid' && parseFloat(focusStyle.outlineWidth) >= 3);
      assert(fixture.control.calls === 1);
    });
  } else {
    results.skipped.push('Native Enter/Space activation requires the Playwright pressPDPKey binding.');
    const skipped = document.createElement('li');
    skipped.textContent = `SKIP: ${results.skipped[0]}`;
    document.getElementById('test-results').append(skipped);
  }

  await test('API: image array fallback without thumbnail and unavailable stock', {
    source: 'dummyjson',
    products: [sample('dummyjson', {
      image: '', images: ['/icons/search.svg?array=1'], stock: 0,
    })],
  }, async (fixture) => {
    await priced(fixture);
    assert(selectedImage(fixture).src.endsWith('?array=1'));
    assert(thumbnails(fixture).length === 0);
    assert(!fixture.information.querySelector('.product-information-availability'));
  });

  for (const source of ['local', 'dummyjson']) {
    const images = ['/icons/search.svg', ...Array.from({ length: 7 }, (unused, index) => (
      `/icons/search.svg?gallery=${index + 1}`
    ))];
    await test(`Gallery: ${source} selection, dots and responsive rail`, {
      source,
      visible: true,
      blocks: ['product-image-gallery'],
      products: [sample(source, { images })],
    }, async (fixture, win) => {
      await ready(fixture);
      const buttons = thumbnails(fixture);
      const dots = [...fixture.gallery.querySelectorAll('.product-image-gallery-dot')];
      const previous = fixture.gallery.querySelector('.product-image-gallery-previous');
      const next = fixture.gallery.querySelector('.product-image-gallery-next');
      const expand = fixture.gallery.querySelector('.product-image-gallery-expand');
      const strip = fixture.gallery.querySelector('.product-image-gallery-thumbnails');
      const stage = fixture.gallery.querySelector('.product-image-gallery-stage');
      assert(buttons.length === 8 && dots.length === 8);
      function selection(index) {
        buttons.forEach((button, position) => {
          assert(button.getAttribute('aria-pressed') === String(position === index));
          assert(dots[position].getAttribute('aria-pressed') === String(position === index));
        });
        assert(selectedImage(fixture).src === new URL(images[index], win.location.href).href);
        assert(previous.disabled === (index === 0));
        assert(next.disabled === (index === 7));
        assert(fixture.gallery.querySelector('.product-image-gallery-counter').textContent
          === `Image ${index + 1} of 8`);
      }
      selection(0);
      buttons[2].click();
      selection(2);
      dots[7].click();
      selection(7);
      previous.click();
      selection(6);
      next.click();
      selection(7);
      buttons[7].focus();
      for (const [key, index] of [['ArrowUp', 6], ['ArrowDown', 7], ['Home', 0], ['End', 7]]) {
        win.document.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', {
          key, bubbles: true, cancelable: true,
        }));
        selection(index);
        assert(win.document.activeElement === buttons[index]);
      }
      await waitFor(() => !expand.disabled);
      const selected = selectedImage(fixture);
      fixture.store.setCurrency('GBP');
      await waitFor(() => fixture.owner.getDiscoveryPricing().getSnapshot().status === 'ready');
      assert(selectedImage(fixture) === selected && win.document.activeElement === buttons[7]);
      for (const width of [320, 360, 768, 900, 1100, 1280, 1440, 900, 768, 320]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        const stageBox = stage.getBoundingClientRect();
        const stripBox = strip.getBoundingClientRect();
        assert(win.getComputedStyle(strip).flexDirection === (width >= 900 ? 'column' : 'row'));
        if (width >= 900) {
          assert(stripBox.right <= stageBox.left && Math.abs(stripBox.top - stageBox.top) <= 1);
          assert(Math.abs(stripBox.height - stageBox.height) <= 1);
        } else assert(stripBox.top >= stageBox.bottom);
        assert(Math.abs(stageBox.width / stageBox.height - 4 / 3) < 0.01);
        for (const control of [previous, next, expand]) {
          const box = control.getBoundingClientRect();
          assert(box.left >= stageBox.left && box.right <= stageBox.right + 1
            && box.top >= stageBox.top && box.bottom <= stageBox.bottom + 1);
          assert(box.width >= 44 && box.height >= 44);
        }
        const root = win.document.documentElement;
        assert(root.scrollWidth <= root.clientWidth);
      }
      assert(fixture.control.calls === 1);
    });

    await test(`Gallery: ${source} native viewer focus, Close and Escape`, {
      source,
      visible: true,
      authored: true,
      blocks: ['product-image-gallery'],
      products: [sample(source, { images })],
    }, async (fixture, win) => {
      await ready(fixture);
      const expand = fixture.gallery.querySelector('.product-image-gallery-expand');
      await waitFor(() => !expand.disabled);
      const dialog = fixture.gallery.querySelector('dialog');
      const close = dialog.querySelector('.product-image-gallery-close');
      const background = fixture.gallery.querySelector('a');
      const heading = win.document.getElementById(dialog.getAttribute('aria-labelledby'));
      const root = win.document.documentElement;
      root.style.overflow = 'auto';
      for (const action of ['close', 'escape', 'close']) {
        expand.focus();
        expand.click();
        assert(dialog.open && dialog.matches(':modal'));
        assert(heading.textContent === 'Enlarged image of Pro Laptop');
        assert(close.getAttribute('aria-label') === 'Close enlarged image');
        assert(win.document.activeElement === close && root.style.overflow === 'hidden');
        background.focus();
        assert(
          win.document.activeElement === close,
          'Native modal inertness blocks background focus',
        );
        const image = dialog.querySelector('img');
        await waitFor(() => !image.hidden);
        const selected = selectedImage(fixture);
        assert(image.src === selected.src && image.alt === selected.alt);
        if (typeof window.pressPDPKey === 'function') {
          for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
            await window.pressPDPKey(key);
            assert(
              dialog.contains(win.document.activeElement)
              || win.document.activeElement === win.document.body,
              'Native Tab must not reach background controls',
            );
          }
          close.focus();
          if (action === 'escape') await window.pressPDPKey('Escape');
          else await window.pressPDPKey('Enter');
        } else {
          results.skipped.push(`${source}: Gallery native viewer keys require pressPDPKey.`);
          if (action === 'escape') dialog.dispatchEvent(new win.Event('cancel', { cancelable: true }));
          else close.click();
        }
        assert(!dialog.open && root.style.overflow === 'auto');
        assert(win.document.activeElement === expand);
        image.hidden = true;
        image.dispatchEvent(new win.Event('load'));
        assert(image.hidden, 'Closed viewer image listeners must be aborted');
      }
      assert(!fixture.gallery.querySelector('[class*="360"]'));
      assert(fixture.control.calls === 1);
    });

    await test(`Gallery: ${source} viewer removal, redecoration and independent instances`, {
      source,
      visible: true,
      blocks: ['product-image-gallery'],
      products: [sample(source, { images })],
    }, async (fixture, win) => {
      await ready(fixture);
      const first = fixture.gallery;
      const second = fixture.mount('product-image-gallery');
      const firstExpand = first.querySelector('.product-image-gallery-expand');
      const secondExpand = second.querySelector('.product-image-gallery-expand');
      await waitFor(() => !firstExpand.disabled && !secondExpand.disabled);
      const dialog = first.querySelector('dialog');
      assert(dialog.id !== second.querySelector('dialog').id);
      first.querySelectorAll('.product-image-gallery-dot')[2].click();
      await waitFor(() => !firstExpand.disabled);
      firstExpand.click();
      secondExpand.click();
      assert(dialog.open && !second.querySelector('dialog').open, 'Do not stack modals');
      assert(second.querySelector('.product-image-gallery-dot').getAttribute('aria-pressed') === 'true');
      fixture.redecorate(first);
      assert(!dialog.open && win.document.activeElement === firstExpand);
      assert(first.querySelectorAll('.product-image-gallery-dot')[2].getAttribute('aria-pressed') === 'true');
      firstExpand.click();
      const viewerImage = dialog.querySelector('img');
      first.remove();
      await waitFor(() => fixture.control.active === 1);
      assert(!dialog.open && win.document.documentElement.style.overflow === '');
      viewerImage.hidden = true;
      viewerImage.dispatchEvent(new win.Event('load'));
      assert(viewerImage.hidden);
      firstExpand.click();
      assert(!dialog.open, 'Detached controls must not retain listeners');
      const markup = first.innerHTML;
      fixture.store.setCurrency('GBP');
      await waitFor(() => fixture.owner.getDiscoveryPricing().getSnapshot().status === 'ready');
      assert(first.innerHTML === markup);
      win.document.getElementById('fixture').append(first);
      fixture.redecorate(first);
      fixture.redecorate(first);
      assert(fixture.control.active === 2);
      await waitFor(() => !firstExpand.disabled);
      firstExpand.click();
      assert(dialog.open);
      dialog.querySelector('button').click();
      secondExpand.click();
      assert(second.querySelector('dialog').open && !dialog.open);
      second.remove();
      await waitFor(() => fixture.control.active === 1);
      assert(win.document.documentElement.style.overflow === '');
      assert(fixture.control.calls === 1);
    });

    for (const scenario of ['single', 'missing', 'broken']) {
      await test(`Gallery: ${source} ${scenario} image controls and fallback`, {
        source,
        visible: true,
        blocks: ['product-image-gallery'],
        products: [sample(source, {
          image: { single: '/icons/search.svg', missing: '', broken: '/test/missing-product.png' }[scenario],
        })],
      }, async (fixture) => {
        await ready(fixture);
        const expand = fixture.gallery.querySelector('.product-image-gallery-expand');
        if (scenario === 'single') await waitFor(() => !expand.disabled);
        else await waitFor(() => fixture.gallery.textContent.includes('Image unavailable'));
        for (const name of ['navigation', 'thumbnails', 'dots']) {
          const control = fixture.gallery.querySelector(`.product-image-gallery-${name}`);
          assert(!control || control.hidden);
        }
        assert(!expand || expand.disabled === (scenario !== 'single'));
        if (scenario === 'missing') assert(!selectedImage(fixture));
        if (scenario === 'broken') assert(selectedImage(fixture).hidden);
        assert(fixture.control.calls === 1);
      });
    }
  }

  async function checkRemoval(fixture, win, removeGalleryFirst) {
    await priced(fixture);
    await waitFor(() => !selectedImage(fixture).hidden);
    const removed = removeGalleryFirst ? fixture.gallery : fixture.information;
    const survivor = removeGalleryFirst ? fixture.information : fixture.gallery;
    assert(fixture.control.active === 2);
    const context = fixture.owner.getProductDetailContext();
    removed.remove();
    await waitFor(() => fixture.control.active === 1);
    assert(fixture.control.disconnects === 0);
    const removedMarkup = removed.innerHTML;
    const publicationsBefore = fixture.control.publications;
    const pricingBefore = context.getSnapshot().pricing;
    fixture.store.setCurrency('GBP');
    const pricing = fixture.owner.getDiscoveryPricing();
    await waitFor(() => pricing.getSnapshot().status === 'ready'
      && pricing.getSnapshot().targetCurrency === 'GBP');
    assert(fixture.control.publications > publicationsBefore, 'The survivor must still receive updates');
    assert(fixture.control.lastSnapshot.pricing === pricing.getSnapshot(), 'Ready pricing must be pushed');
    assert(fixture.control.lastSnapshot.pricing !== pricingBefore);
    assert(removed.innerHTML === removedMarkup, 'Removed consumer must not render');
    assert(survivor.dataset.productStatus === 'ready');
    if (removeGalleryFirst) {
      assert(priceText(fixture) === fixture.owner.getDiscoveryPricing().formatPrice('P001', 'en'));
    }
    const reconnected = removed;
    win.document.getElementById('fixture').append(reconnected);
    fixture.redecorate(reconnected);
    assert(fixture.control.active === 2);
    fixture.redecorate(reconnected);
    fixture.redecorate(reconnected);
    assert(fixture.control.active === 2, 'Repeated decoration must not add subscriptions');
    reconnected.remove();
    await waitFor(() => fixture.control.active === 1);
    survivor.remove();
    await waitFor(() => fixture.control.active === 0);
    assert(fixture.control.disconnects === 1);
    const { revision } = fixture.owner.getDiscoveryPricing().getSnapshot();
    const { publications } = fixture.control;
    const markup = fixture.blocks.map((block) => block.innerHTML);
    fixture.store.setCurrency('EUR');
    await Promise.resolve();
    assert(fixture.control.publications === publications, 'No updates to removed consumers');
    assert(fixture.owner.getDiscoveryPricing().getSnapshot().revision === revision, 'Pricing unsubscribed from State');
    assert(fixture.blocks.every((block, index) => block.innerHTML === markup[index]));
    win.document.getElementById('fixture').append(...fixture.blocks);
    fixture.blocks.forEach(fixture.redecorate);
    await priced(fixture);
    assert(fixture.control.active === 2);
    assert(fixture.control.observes === 2);
    assert(fixture.control.calls === 1);
    fixture.blocks.forEach(fixture.redecorate);
    assert(fixture.control.active === 2);
  }

  await test(
    'Gallery removal preserves Information updates and final cleanup',
    {},
    (fixture, win) => checkRemoval(fixture, win, true),
  );
  await test(
    'Information removal preserves Gallery updates and final cleanup',
    {},
    (fixture, win) => checkRemoval(fixture, win, false),
  );

  await test('Late catalogue completion does not render removed blocks', { mode: 'pending' }, async (fixture) => {
    await waitFor(() => fixture.control.finish);
    fixture.blocks.forEach((block) => block.remove());
    await waitFor(() => fixture.control.active === 0);
    fixture.control.finish();
    await waitFor(() => fixture.store.getState().status === 'ready');
    assert(fixture.blocks.every((block) => block.dataset.productStatus === 'loading'));
  });

  for (const source of ['local', 'dummyjson']) {
    const id = source === 'local' ? 'P001' : '1';
    const options = { source, blocks: ['product-actions'] };
    for (const [label, fields, expected] of [
      ['known', { stock: 3 }, 'In stock (3 available)'],
      ['unavailable', { stock: 0, availability: false }, 'Out of stock'],
      ['unknown', { availability: undefined }, 'Availability not provided.'],
    ]) {
      await test(`${source}: Actions exclusive stock ownership for ${label}`, {
        ...options,
        blocks: ['product-information', 'product-actions'],
        products: [sample(source, fields)],
      }, async (fixture) => {
        await priced(fixture);
        const availability = fixture.actions.querySelector('.product-actions-availability');
        const expectedText = label === 'known' && source === 'local' ? 'In stock' : expected;
        assert(availability.textContent === expectedText);
        assert(availability.getAttribute('role') === 'status');
        assert(!fixture.information.querySelector('.product-information-availability'));
        assert(!fixture.information.textContent.includes(expectedText));
        assert(availability.previousElementSibling.className === 'product-actions-quantity');
        assert(fixture.actions.querySelector('input').getAttribute('aria-describedby')
          .includes(availability.id));
        const controls = actionControls(fixture.actions);
        if (label === 'known') {
          fixture.store.addToCart(id, source === 'local' ? Number.MAX_SAFE_INTEGER : 3);
          assert(availability.textContent === expectedText && controls.add.disabled);
          assert(controls.capacity.textContent === 'No more can be added to your cart.');
          fixture.store.removeFromCart(id);
          assert(!controls.add.disabled && availability.textContent === expectedText);
        } else assert(controls.add.disabled === (label === 'unavailable'));
        assert(!controls.wishlist.disabled);
      });
    }
    await test(`${source}: Actions supplied policies, safe wording, precedence and stable nodes`, {
      ...options,
      products: [sample(source, {
        delivery: { text: 'Supplied delivery <img src=x>' },
        warranty: 'Supplied warranty',
        returnPolicy: 'Supplied return policy',
        shippingInformation: 'Supplied delivery <img src=x>',
        warrantyInformation: 'Supplied warranty',
        pdpContentProvenance: { kind: 'demonstration' },
      })],
      enrichment: {
        [id]: {
          delivery: { text: 'Losing authored delivery' },
          warranty: 'Losing authored warranty',
          returnPolicy: 'Losing authored return policy',
          pdpContentProvenance: { kind: 'demonstration' },
        },
      },
    }, async (fixture) => {
      await priced(fixture);
      const policies = fixture.actions.querySelector('.product-actions-policies');
      const values = [...policies.querySelectorAll('dd')];
      const icons = [...policies.querySelectorAll('.product-actions-policy-icon')];
      assert(icons.map((icon) => icon.dataset.icon).join(',') === 'truck,shield,return');
      assert(icons.every((icon) => icon.getAttribute('aria-hidden') === 'true'
        && icon.getAttribute('focusable') === 'false'));
      const labels = [...policies.querySelectorAll('dt')];
      assert(labels.map((label) => label.textContent).join(',') === 'Delivery,Warranty,Return policy');
      assert(labels.every((label) => fixture.actions.ownerDocument.defaultView
        .getComputedStyle(label).clipPath === 'inset(50%)'));
      assert(values.map((node) => node.textContent).join('|')
        === 'Supplied delivery <img src=x>|Supplied warranty|Supplied return policy');
      assert(!policies.hidden && !policies.querySelector('img'));
      const notice = fixture.actions.querySelector('.product-actions-policy-notice');
      assert(!notice.hidden && notice.textContent.includes('Demonstration provider'));
      assert(notice.textContent.includes('not a verified store promise'));
      fixture.store.addToCart(id, 1);
      fixture.store.setWishlistSelected(id, true);
      fixture.store.setCurrency('GBP');
      await priced(fixture);
      assert(values.every((node) => policies.contains(node)));
      assert(fixture.control.calls === 1);
    });
    await test(`${source}: Actions missing policy rows remain omitted`, options, async (fixture) => {
      await priced(fixture);
      const policies = fixture.actions.querySelector('.product-actions-policies');
      assert(policies.hidden && !policies.children.length);
      assert(fixture.actions.querySelector('.product-actions-policy-notice').hidden);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Actions quantity drafts, additions and merging`, options, async (fixture, win) => {
      await ready(fixture);
      const controls = actionControls(fixture.actions);
      assert(controls.decrease.disabled);
      controls.increase.click();
      assert(controls.input.value === '2');
      controls.decrease.click();
      assert(controls.input.value === '1');
      enterQuantity(controls, win, 2);
      assert(fixture.store.getState().cart.length === 0, 'Draft must not mutate State');
      assert(fixture.storage.writes.length === 0);
      controls.add.click();
      assert(fixture.store.getState().cart[0].productId === id);
      assert(fixture.store.getState().cart[0].quantity === 2);
      assert(controls.feedback.getAttribute('role') === 'status');
      assert(controls.feedback.textContent.includes('Added 2 to cart. In cart: 2.'));
      assert(controls.error.textContent === '');
      controls.add.click();
      assert(fixture.store.getState().cart[0].quantity === 4);
      assert(controls.cart.textContent === 'In cart: 4');
      assert(controls.feedback.textContent.includes('In cart: 4.'));
      assert(fixture.storage.writes.length === 2);
      assert(fixture.control.calls === 1);
    });

    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Actions reject invalid quantity without commerce changes`, options, async (fixture, win) => {
      await ready(fixture);
      const controls = actionControls(fixture.actions);
      for (const value of ['', 0, -1, 1.5, 'abc', '1e309', Number.MAX_SAFE_INTEGER + 1]) {
        enterQuantity(controls, win, value);
        assert(controls.add.disabled, `Reject ${value}`);
        assert(controls.input.getAttribute('aria-invalid') === 'true');
        assert(controls.error.getAttribute('role') === 'alert');
        assert(controls.error.textContent === 'Enter a positive whole-number quantity.');
        assert(controls.input.getAttribute('aria-describedby').includes(controls.error.id));
        controls.content.requestSubmit();
        assert(fixture.store.getState().cart.length === 0);
        assert(fixture.storage.writes.length === 0);
      }
      enterQuantity(controls, win, 1);
      assert(!controls.add.disabled);
      assert(controls.error.textContent === '');
      assert(controls.input.getAttribute('aria-invalid') === 'false');
    });

    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Actions wishlist works for unavailable products`, {
      ...options, products: [sample(source, { availability: false, stock: 0 })],
    }, async (fixture) => {
      await ready(fixture);
      const controls = actionControls(fixture.actions);
      assert(controls.add.disabled && controls.quantity.disabled);
      assert(!controls.wishlist.disabled);
      assert(controls.capacity.textContent === 'Out of stock.');
      controls.content.requestSubmit();
      assert(fixture.store.getState().cart.length === 0);
      controls.wishlist.click();
      assert(fixture.store.getState().wishlistIds.includes(id));
      assert(controls.wishlist.getAttribute('aria-pressed') === 'true');
      assert(controls.wishlist.textContent === 'Remove from wishlist');
      assert(controls.feedback.textContent.includes('Added to wishlist.'));
      controls.wishlist.click();
      assert(!fixture.store.getState().wishlistIds.includes(id));
      assert(controls.wishlist.getAttribute('aria-pressed') === 'false');
      assert(controls.feedback.textContent.includes('Removed from wishlist.'));
    });

    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Actions allow unknown stock and missing price`, {
      ...options, products: [sample(source, { availability: undefined, price: undefined })],
    }, async (fixture, win) => {
      await ready(fixture);
      const controls = actionControls(fixture.actions);
      assert(controls.capacity.textContent === 'Stock quantity not provided.');
      assert(!controls.quantity.disabled && !controls.add.disabled);
      enterQuantity(controls, win, Number.MAX_SAFE_INTEGER);
      controls.add.click();
      assert(fixture.store.getState().cart[0].quantity === Number.MAX_SAFE_INTEGER);
      assert(controls.add.disabled);
      assert(!controls.wishlist.disabled);
      assert(fixture.store.getState().products[0].price === undefined);
    });

    const other = source === 'local' ? 'dummyjson' : 'local';
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Actions hydrate and write only the locked source`, {
      ...options,
      products: [source === 'local' ? { id: '1', name: 'Local' } : sample(source)],
      productId: '1',
      savedCommerce: ['local', 'dummyjson'].map((savedSource) => [
        `product-discovery.commerce.v1.${savedSource}`,
        JSON.stringify({
          version: 1,
          source: savedSource,
          cart: [{ productId: '1', quantity: savedSource === source ? 1 : 3 }],
          wishlistIds: ['1'],
        }),
      ]),
    }, async (fixture) => {
      await ready(fixture);
      const controls = actionControls(fixture.actions);
      const otherKey = `product-discovery.commerce.v1.${other}`;
      const before = fixture.storage.values.get(otherKey);
      assert(controls.cart.textContent === 'In cart: 1');
      assert(controls.wishlist.getAttribute('aria-pressed') === 'true');
      controls.add.click();
      controls.wishlist.click();
      assert(fixture.storage.values.get(otherKey) === before);
      assert(fixture.storage.writes.every(([key]) => key === `product-discovery.commerce.v1.${source}`));
      const payload = JSON.parse(fixture.storage.values.get(`product-discovery.commerce.v1.${source}`));
      assert(payload.cart[0].productId === '1' && payload.cart[0].quantity === 2);
      assert(payload.wishlistIds.length === 0);
      assert(Object.keys(payload.cart[0]).join(',') === 'productId,quantity');
    });

    for (const [route, status] of [
      ['/product', 'missing-id'], [`/product?productId=${id}`, 'invalid-id'],
      [`/product?productId=unknown&source=${source}`, 'not-found'],
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Actions disabled for ${status}`, { ...options, route }, async (fixture) => {
        await waitFor(() => fixture.actions.dataset.productStatus === status);
        const controls = actionControls(fixture.actions);
        assert(controls.content.hidden);
        assert(controls.add.disabled && controls.wishlist.disabled && controls.quantity.disabled);
        controls.content.requestSubmit();
        controls.wishlist.click();
        assert(fixture.storage.writes.length === 0);
        assert(fixture.actions.querySelector('.product-actions-status').getAttribute('role') === 'status');
      });
    }

    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Actions loading, loading error and delegated retry`, {
      ...options, mode: 'pending',
    }, async (fixture) => {
      await waitFor(() => fixture.control.finish);
      const controls = actionControls(fixture.actions);
      assert(fixture.actions.dataset.productStatus === 'loading');
      assert(fixture.actions.getAttribute('aria-busy') === 'true');
      assert(controls.add.disabled && controls.wishlist.disabled);
      controls.content.requestSubmit();
      fixture.control.mode = 'error';
      fixture.control.finish();
      await waitFor(() => fixture.actions.dataset.productStatus === 'loading-error');
      assert(controls.content.hidden && controls.add.disabled);
      assert(!fixture.actions.textContent.includes('Private'));
      fixture.control.mode = 'success';
      fixture.actions.querySelector('.product-actions-retry').click();
      await ready(fixture);
      assert(!controls.add.disabled && !controls.wishlist.disabled);
      assert(fixture.control.calls === 2);
    });

    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Actions reject a mismatched source without loading`, {
      ...options, metadataValues: [other],
    }, async (fixture) => {
      const controls = actionControls(fixture.actions);
      assert(fixture.actions.dataset.productStatus === 'loading-error');
      assert(controls.add.disabled && controls.wishlist.disabled);
      fixture.actions.querySelector('.product-actions-retry').click();
      assert(fixture.control.calls === 0);
      assert(fixture.storage.writes.length === 0);
    });

    for (const removeFirst of [0, 1]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Actions synchronization and removal order ${removeFirst}`, {
        source, blocks: ['product-actions', 'product-actions'], authored: true,
      }, async (fixture, win) => {
        await ready(fixture);
        const [first, second] = fixture.blocks.map(actionControls);
        assert(first.error.id !== second.error.id && first.capacity.id !== second.capacity.id);
        enterQuantity(first, win, 2);
        enterQuantity(second, win, 3);
        first.add.click();
        first.wishlist.click();
        assert(second.cart.textContent === 'In cart: 2');
        assert(second.wishlist.getAttribute('aria-pressed') === 'true');
        assert(first.input.value === '2' && second.input.value === '3');
        fixture.blocks.forEach(fixture.redecorate);
        assert(fixture.control.active === 2);
        assert(fixture.blocks.every((block) => block.querySelectorAll('form').length === 1));
        const removed = fixture.blocks[removeFirst];
        const survivor = fixture.blocks[1 - removeFirst];
        removed.remove();
        await waitFor(() => fixture.control.active === 1);
        const markup = removed.innerHTML;
        fixture.store.setCartQuantity(id, 1);
        fixture.store.setWishlistSelected(id, false);
        assert(removed.innerHTML === markup);
        assert(actionControls(survivor).cart.textContent === 'In cart: 1');
        assert(actionControls(survivor).wishlist.getAttribute('aria-pressed') === 'false');
        win.document.getElementById('fixture').append(removed);
        fixture.redecorate(removed);
        assert(fixture.control.active === 2);
        assert(actionControls(removed).cart.textContent === 'In cart: 1');
        assert(first.input.value === '2' && second.input.value === '3');
        assert(removed.querySelector('a strong').textContent === 'Preserved rich content');
        fixture.blocks.forEach((block) => block.remove());
        await waitFor(() => fixture.control.active === 0);
        assert(fixture.control.disconnects === 1);
        const disconnected = fixture.blocks.map((block) => block.innerHTML);
        fixture.store.clearCart();
        assert(fixture.blocks.every((block, index) => block.innerHTML === disconnected[index]));
        win.document.getElementById('fixture').append(...fixture.blocks);
        fixture.blocks.forEach(fixture.redecorate);
        assert(fixture.control.active === 2 && fixture.control.observes === 2);
        assert(first.cart.textContent === 'In cart: 0' && second.cart.textContent === 'In cart: 0');
        assert(fixture.control.calls === 1);
      });
    }
  }

  await test('Actions known stock includes existing cart quantity and never clamps drafts', {
    source: 'dummyjson', blocks: ['product-actions'], products: [sample('dummyjson', { stock: 3 })],
  }, async (fixture, win) => {
    await ready(fixture);
    const controls = actionControls(fixture.actions);
    enterQuantity(controls, win, 2);
    controls.add.click();
    assert(controls.input.value === '2', 'Keep instance draft');
    assert(controls.input.max === '1' && controls.add.disabled);
    assert(controls.capacity.textContent === '1 more available to add.');
    controls.content.requestSubmit();
    assert(fixture.store.getState().cart[0].quantity === 2);
    assert(controls.error.textContent.includes('1 more'));
    enterQuantity(controls, win, 1);
    controls.add.click();
    assert(fixture.store.getState().cart[0].quantity === 3);
    assert(controls.quantity.disabled && controls.add.disabled);
    assert(!controls.wishlist.disabled);
    fixture.store.removeFromCart('1');
    assert(!controls.add.disabled && controls.input.max === '3');
    enterQuantity(controls, win, 4);
    controls.content.requestSubmit();
    assert(fixture.store.getState().cart.length === 0);
    assert(controls.error.textContent.includes('3 more'));
    assert(fixture.storage.writes.length === 3);
  });

  for (const storageFailure of ['access', 'read', 'write']) {
    // eslint-disable-next-line no-await-in-loop
    await test(`Actions in-memory success survives ${storageFailure} storage failure`, {
      blocks: ['product-actions'], storageFailure,
    }, async (fixture) => {
      await ready(fixture);
      const controls = actionControls(fixture.actions);
      controls.add.click();
      assert(fixture.store.getState().cart[0].quantity === 1);
      assert(controls.feedback.textContent.includes('Added 1 to cart.'));
      assert(!controls.feedback.textContent.includes('storage-error'));
      if (storageFailure !== 'read') assert(controls.feedback.textContent.includes('session only'));
      assert(controls.error.textContent === '');
      controls.wishlist.click();
      assert(controls.feedback.textContent.includes('Added to wishlist.'));
      assert(fixture.store.getState().error === null);
    });
  }

  await test('Actions share the existing Gallery/Information context without rebuilding their content', {
    blocks: ['product-image-gallery', 'product-information', 'product-actions'],
  }, async (fixture) => {
    await priced(fixture);
    const image = selectedImage(fixture);
    const title = fixture.information.querySelector('.product-information-name');
    const controls = actionControls(fixture.actions);
    controls.add.click();
    controls.wishlist.click();
    assert(selectedImage(fixture) === image && fixture.information.contains(title));
    assert(fixture.control.active === 3 && fixture.control.calls === 1);
    assert(fixture.control.observes === 1);
  });

  await test('Actions responsive controls and accessible labels fit mobile/tablet/desktop', {
    blocks: ['product-actions'], visible: true,
  }, async (fixture, win) => {
    await ready(fixture);
    const controls = actionControls(fixture.actions);
    assert(controls.input.getAttribute('aria-label') === 'Quantity');
    assert(controls.increase.getAttribute('aria-label') === 'Increase quantity');
    assert(controls.decrease.getAttribute('aria-label') === 'Decrease quantity');
    assert(controls.wishlist.textContent === 'Add to wishlist');
    for (const button of [controls.add, controls.wishlist]) {
      const style = win.getComputedStyle(button);
      assert(style.fontSize === '14px' && style.fontWeight === '600');
      assert(style.paddingTop === '8px' && style.paddingRight === '16px');
      assert(style.borderTopWidth === '1px' && style.borderRadius === '6px');
      assert(style.gap === '8px' && button.getBoundingClientRect().height >= 48);
    }
    for (const width of [320, 768, 1280]) {
      win.frameElement.style.width = `${width}px`;
      // eslint-disable-next-line no-await-in-loop
      await waitFor(() => win.innerWidth === width);
      assert(win.document.documentElement.scrollWidth <= win.document.documentElement.clientWidth);
      for (const control of [controls.input, controls.increase, controls.decrease,
        controls.add, controls.wishlist]) {
        const box = control.getBoundingClientRect();
        assert(box.width + 0.1 >= 44 && box.height + 0.1 >= 44);
        assert(box.left >= 0 && box.right <= width);
      }
    }
  });

  if (typeof window.pressPDPKey === 'function') {
    await test('Actions native Enter/Space, numeric arrows and boundary focus', {
      source: 'dummyjson',
      visible: true,
      blocks: ['product-actions'],
      products: [sample('dummyjson', { stock: 3 })],
    }, async (fixture, win) => {
      await ready(fixture);
      const controls = actionControls(fixture.actions);
      controls.increase.focus();
      await window.pressPDPKey('Enter');
      assert(controls.input.value === '2');
      await window.pressPDPKey('Space');
      assert(controls.input.value === '3' && win.document.activeElement === controls.input);
      await window.pressPDPKey('ArrowDown');
      assert(controls.input.value === '2');
      controls.decrease.focus();
      await window.pressPDPKey('Space');
      assert(controls.input.value === '1' && win.document.activeElement === controls.input);
      await window.pressPDPKey('ArrowUp');
      await window.pressPDPKey('Enter');
      assert(fixture.store.getState().cart[0].quantity === 2);
      controls.decrease.focus();
      await window.pressPDPKey('Enter');
      controls.add.focus();
      await window.pressPDPKey('Space');
      assert(fixture.store.getState().cart[0].quantity === 3);
      assert(win.document.activeElement === controls.wishlist);
      await window.pressPDPKey('Enter');
      assert(controls.wishlist.getAttribute('aria-pressed') === 'true');
      await window.pressPDPKey('Space');
      assert(controls.wishlist.getAttribute('aria-pressed') === 'false');
      const focus = win.getComputedStyle(controls.wishlist);
      assert(focus.outlineStyle === 'solid' && parseFloat(focus.outlineWidth) >= 3);
    });
  } else {
    results.skipped.push('Actions native keyboard test requires the Playwright pressPDPKey binding.');
  }

  for (const source of ['local', 'dummyjson']) {
    const product = sample(source, source === 'local' ? {
      specifications: { 'Custom / Material': 'Aluminium', 'Memory layout': '16GB' },
    } : {
      sku: 'SKU-1',
      warrantyInformation: '1 year',
      shippingInformation: '3 days',
      returnPolicy: '30 days',
      minimumOrderQuantity: 2,
    });
    const expected = source === 'local'
      ? [['Custom / Material', 'Aluminium'], ['Memory layout', '16GB']]
      : [['SKU', 'SKU-1'], ['Warranty', '1 year'], ['Shipping', '3 days'],
        ['Return policy', '30 days'], ['Minimum order quantity', '2']];
    const options = { source, products: [product], blocks: ['product-tabs'] };
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details normalized content, semantics and introduction`, {
      ...options, authored: true,
    }, async (fixture) => {
      await ready(fixture);
      const block = fixture.tabs;
      const content = block.querySelector('section');
      const heading = block.querySelector('.product-tabs-heading');
      assert(heading.tagName === 'H3' && heading.textContent === 'Product Details');
      assert(content.getAttribute('aria-labelledby') === heading.id);
      assert(block.querySelector('a strong').textContent === 'Preserved rich content');
      const pairs = [...block.querySelectorAll('dl > div')].map((pair) => [
        pair.querySelector('dt').textContent, pair.querySelector('dd').textContent,
      ]);
      assert(JSON.stringify(pairs) === JSON.stringify(expected));
      assert(block.querySelectorAll('[role="tab"]').length === 5);
      assert(block.querySelectorAll('[role="tabpanel"]').length === 5);
      assert(block.querySelector('[role="tab"]').getAttribute('aria-selected') === 'true');
      assert(block.textContent.includes(product.description));
      assert(fixture.control.calls === 1 && fixture.control.active === 1);
      assert(Object.isFrozen(fixture.store.getState().products[0].specifications));
    });
    for (const [label, route, status, requests] of [
      ['missing', '/product', 'missing-id', 0],
      ['invalid', '/product?productId=', 'invalid-id', 0],
      ['not found', `/product?productId=unknown&source=${source}`, 'not-found', 1],
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Details ${label} route`, { ...options, route }, async (fixture) => {
        await waitFor(() => fixture.tabs.dataset.productStatus === status);
        assert(fixture.tabs.querySelector('section').hidden);
        assert(fixture.tabs.querySelector('[role="status"]').textContent.length > 0);
        assert(fixture.tabs.querySelector('button').hidden);
        assert(fixture.control.calls === requests);
      });
    }
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details loading, error and shared explicit retry`, {
      ...options, mode: 'pending', blocks: ['product-tabs', 'product-information'],
    }, async (fixture) => {
      await waitFor(() => fixture.control.finish);
      assert(fixture.tabs.getAttribute('aria-busy') === 'true');
      assert(fixture.tabs.querySelector('section').hidden);
      fixture.control.mode = 'error';
      fixture.control.finish();
      await waitFor(() => fixture.tabs.dataset.productStatus === 'loading-error');
      assert(!fixture.tabs.textContent.includes('Private'));
      assert(!fixture.tabs.querySelector('button').hidden);
      fixture.control.mode = 'success';
      fixture.tabs.querySelector('button').click();
      fixture.information.querySelector('button').click();
      await ready(fixture);
      assert(!fixture.tabs.querySelector('dl').hidden);
      assert(fixture.control.calls === 2);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details out-of-stock information stays readable`, {
      ...options, products: [{ ...product, stock: 0, availability: false }],
    }, async (fixture) => {
      await ready(fixture);
      assert(!fixture.tabs.querySelector('section').hidden);
      assert(fixture.tabs.querySelectorAll('dd').length === expected.length);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details stable across cart, wishlist, persistence and pricing`, {
      ...options,
      blocks: ['product-tabs', 'product-image-gallery', 'product-information', 'product-actions'],
      currency: 'EUR',
      rateMode: 'pending',
      storageFailure: 'write',
    }, async (fixture) => {
      await ready(fixture);
      await waitFor(() => fixture.control.finishRates);
      const section = fixture.tabs.querySelector('section');
      const heading = fixture.tabs.querySelector('.product-tabs-heading');
      const pairs = [...fixture.tabs.querySelectorAll('dl > div')];
      const sameContent = () => {
        assert(fixture.tabs.querySelector('section') === section);
        assert(fixture.tabs.querySelector('.product-tabs-heading') === heading);
        assert([...fixture.tabs.querySelectorAll('dl > div')].every((pair, index) => pair === pairs[index]));
      };
      fixture.store.addToCart(product.id, 1);
      assert(fixture.store.getState().commercePersistence.writeStatus === 'storage-error');
      sameContent();
      fixture.storage.failure = '';
      fixture.store.setWishlistSelected(product.id, true);
      assert(fixture.store.getState().commercePersistence.writeStatus === 'success');
      sameContent();
      fixture.control.finishRates();
      await priced(fixture);
      sameContent();
      fixture.store.setCurrency('USD');
      await priced(fixture);
      sameContent();
      assert(fixture.control.active === 4 && fixture.control.calls === 1);
      assert(fixture.control.observes === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details removal, reconnect, unique IDs and listener cleanup`, {
      ...options, blocks: ['product-tabs', 'product-tabs'],
    }, async (fixture) => {
      await ready(fixture);
      const [first, second] = fixture.blocks;
      assert(first.querySelector('h2').id !== second.querySelector('h2').id);
      const pairs = [...first.querySelectorAll('dl > div')];
      const context = fixture.owner.getProductDetailContext();
      const { retry } = context;
      let attempts = 0;
      context.retry = () => { attempts += 1; return retry(); };
      const button = first.querySelector('button');
      const root = first.parentElement;
      for (const block of [first, second, first]) {
        block.remove();
        // eslint-disable-next-line no-await-in-loop
        await waitFor(() => fixture.control.active === 1);
        root.append(block);
        block.querySelector('button').click();
        assert(attempts === 0, 'Detached listener remains aborted until explicit redecoration');
        fixture.redecorate(block);
        fixture.redecorate(block);
        assert(fixture.control.active === 2);
      }
      button.click();
      assert(attempts === 1, 'Exactly one retry listener after repeated reconnection');
      assert([...first.querySelectorAll('dl > div')].every((pair, index) => pair === pairs[index]));
      first.remove();
      second.remove();
      await waitFor(() => fixture.control.active === 0);
      assert(fixture.control.disconnects >= 1);
      fixture.blocks[0].ownerDocument.getElementById('fixture').append(first);
      fixture.redecorate(first);
      assert(fixture.control.active === 1 && fixture.control.calls === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details late catalogue completion after removal`, {
      ...options, mode: 'pending',
    }, async (fixture, win) => {
      await waitFor(() => fixture.control.finish);
      fixture.tabs.remove();
      await waitFor(() => fixture.control.active === 0);
      fixture.control.finish();
      await waitFor(() => fixture.store.getState().status === 'ready');
      assert(fixture.tabs.dataset.productStatus === 'loading');
      win.document.getElementById('fixture').append(fixture.tabs);
      fixture.redecorate(fixture.tabs);
      await ready(fixture);
      assert(fixture.control.calls === 1 && fixture.control.active === 1);
    });
    for (const key of ['Enter', 'Space']) {
      if (typeof window.pressPDPKey === 'function') {
        // eslint-disable-next-line no-await-in-loop
        await test(`${source}: Details native ${key} retry and visible focus`, {
          ...options, mode: 'error', authored: true, visible: true,
        }, async (fixture, win) => {
          await waitFor(() => fixture.tabs.dataset.productStatus === 'loading-error');
          fixture.tabs.querySelector('a').focus();
          await window.pressPDPKey('Tab');
          const button = fixture.tabs.querySelector('button');
          assert(win.document.activeElement === button, 'Introduction precedes retry in keyboard order');
          const focus = win.getComputedStyle(button);
          assert(focus.outlineStyle === 'solid' && parseFloat(focus.outlineWidth) >= 3);
          const box = button.getBoundingClientRect();
          assert(box.height + 0.1 >= 44 && box.width + 0.1 >= 44);
          fixture.control.mode = 'success';
          await window.pressPDPKey(key);
          await ready(fixture);
          assert(fixture.control.calls === 2);
        });
      } else {
        results.skipped.push(`${source}: Details native ${key} retry requires pressPDPKey.`);
      }
    }
  }

  for (const specifications of [undefined, null, {}, { ' ': 'Value', Empty: '', Whitespace: ' \n ' }]) {
    // eslint-disable-next-line no-await-in-loop
    await test('Local Details missing/empty/blank specifications', {
      blocks: ['product-tabs'], products: [sample('local', { specifications })],
    }, async (fixture) => {
      await ready(fixture);
      assert(fixture.tabs.querySelector('dl').hidden);
      assert(fixture.tabs.textContent.includes('Demo data'));
      assert(fixture.tabs.querySelector('.product-tabs-demo-specifications').textContent
        .includes('not a specification for this product'));
      assert(fixture.tabs.querySelectorAll('[role="tab"]').length === 5);
      assert(fixture.tabs.querySelector('h2').textContent === 'Product Details');
    });
  }
  for (const product of [sample('dummyjson'), sample('dummyjson', {
    sku: ' ',
    warrantyInformation: '',
    shippingInformation: ' \n ',
    returnPolicy: '',
    minimumOrderQuantity: 0,
  })]) {
    // eslint-disable-next-line no-await-in-loop
    await test('DummyJSON Details missing/blank mapped specifications', {
      source: 'dummyjson', blocks: ['product-tabs'], products: [product],
    }, async (fixture) => {
      await ready(fixture);
      assert(fixture.tabs.textContent.includes('Demo data'));
      assert(fixture.tabs.querySelector('.product-tabs-demo-specifications').textContent
        .includes('not a specification for this product'));
    });
  }
  for (const source of ['local', 'dummyjson']) {
    const text = '<img src=x onerror="window.unsafeProductText=true">';
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details HTML-like text is inert`, {
      source,
      blocks: ['product-tabs'],
      products: [sample(source, source === 'local'
        ? {
          specifications: {
            [text]: text, ' ': 'Omitted', Empty: ' ', Zero: '0',
          },
        }
        : { sku: text, warrantyInformation: text })],
    }, async (fixture, win) => {
      await ready(fixture);
      assert(fixture.tabs.querySelector('dd').textContent === text);
      assert(fixture.tabs.querySelectorAll('img, script').length === 0);
      assert(!win.unsafeProductText);
      if (source === 'local') {
        assert(fixture.tabs.querySelector('dt').textContent === text);
        assert(fixture.tabs.querySelectorAll('dd').length === 2);
      }
    });
    const label = 'LongSpecificationLabel'.repeat(25);
    const value = 'LongSpecificationValue'.repeat(80);
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Details long content, responsive layout and 2x zoom`, {
      source,
      visible: true,
      blocks: ['product-tabs'],
      products: [sample(source, source === 'local'
        ? { specifications: { [label]: value } } : { sku: value, warrantyInformation: value })],
    }, async (fixture, win) => {
      await ready(fixture);
      fixture.tabs.querySelectorAll('[role="tab"]')[1].click();
      for (const width of [320, 768, 1280]) {
        win.frameElement.style.width = `${width}px`;
        // eslint-disable-next-line no-await-in-loop
        await waitFor(() => win.innerWidth === width);
        const root = win.document.documentElement;
        assert(root.scrollWidth <= root.clientWidth, `${width}px page overflow`);
        for (const node of [...fixture.tabs.querySelectorAll('h2, dt, dd')]
          .filter((entry) => entry.getClientRects().length)) {
          const box = node.getBoundingClientRect();
          assert(box.width > 0 && box.left >= 0 && box.right <= width);
          assert(node.scrollWidth <= node.clientWidth + 1);
        }
        root.style.zoom = '2';
        assert(root.scrollWidth <= root.clientWidth, `${width}px 2x zoom overflow`);
        root.style.zoom = '';
      }
    });
  }

  for (const source of ['local', 'dummyjson']) {
    const productId = source === 'local' ? 'P001' : '1';
    await test(`${source}: Details five panels, manual keys, local review integration and isolation`, {
      source,
      visible: true,
      blocks: ['product-information', 'product-tabs', 'product-tabs'],
      products: [sample(source, { rating: 4, reviewCount: 9 })],
    }, async (fixture, win) => {
      await ready(fixture);
      const [first, second] = fixture.blocks.filter((node) => node.className === 'product-tabs');
      const tabs = [...first.querySelectorAll('[role="tab"]')];
      assert(tabs.map((tab) => tab.textContent).join(',') === 'Overview,Specifications,Reviews,Q&A,Support');
      tabs.forEach((tab) => {
        const panel = win.document.getElementById(tab.getAttribute('aria-controls'));
        assert(panel.getAttribute('aria-labelledby') === tab.id);
        assert(panel.getAttribute('role') === 'tabpanel');
      });
      tabs[0].focus();
      tabs[0].dispatchEvent(new win.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      assert(win.document.activeElement === tabs[4]);
      assert(tabs[0].getAttribute('aria-selected') === 'true' && tabs[4].tabIndex === 0);
      tabs[4].click();
      assert(tabs[4].getAttribute('aria-selected') === 'true');
      assert(first.querySelector('[role="tabpanel"]:not([hidden])').textContent.includes('Example support information'));
      fixture.information.querySelector('.product-information-write-review').click();
      assert(tabs[2].getAttribute('aria-selected') === 'true');
      assert(second.querySelector('[role="tab"]').getAttribute('aria-selected') === 'true');
      const form = first.querySelector('form');
      assert(win.document.activeElement === form.firstElementChild);
      form.requestSubmit();
      assert(form.querySelector('[aria-invalid="true"]') === form.elements.name);
      form.elements.name.value = '<b>Local author</b>';
      form.elements.rating.value = '6';
      form.elements.text.value = '<img src=x onerror=alert(1)>';
      form.requestSubmit();
      assert(form.querySelector('[aria-invalid="true"]') === form.elements.rating);
      form.elements.rating.value = '5';
      form.requestSubmit();
      assert(form.elements.text.value === '');
      for (const block of [first, second]) {
        assert(block.querySelectorAll('[data-local-review]').length === 1);
        assert(!block.querySelector('[data-local-review] img, [data-local-review] b'));
        assert(block.textContent.includes('Demonstration reviews'));
      }
      const key = `product-discovery.reviews.v1.${source}.${encodeURIComponent(productId)}`;
      const payload = JSON.parse(fixture.storage.values.get(key));
      assert(payload.productId === productId && payload.reviews[0].rating === 5);
      assert(fixture.store.getState().products[0].rating === 4);
      assert(fixture.store.getState().products[0].reviewCount === 9);
      fixture.redecorate(first);
      assert(first.querySelectorAll('[data-local-review]').length === 1);
      const third = fixture.mount('product-tabs');
      assert(third.querySelectorAll('[data-local-review]').length === 1);
      assert(!fixture.storage.values.has(`product-discovery.reviews.v1.${source}.other`));
      for (const keyName of ['ArrowLeft', 'Home', 'ArrowRight']) {
        const focused = win.document.activeElement.closest('[role="tab"]') || tabs[2];
        focused.dispatchEvent(new win.KeyboardEvent('keydown', { key: keyName, bubbles: true }));
      }
    });
    for (const failure of ['read', 'write', 'access', 'malformed']) {
      await test(`${source}: Details review storage ${failure} preserves draft`, {
        source,
        blocks: ['product-tabs'],
        storageFailure: failure === 'malformed' ? '' : failure,
        savedCommerce: failure === 'malformed'
          ? [[`product-discovery.reviews.v1.${source}.${productId}`, '{bad']] : [],
      }, async (fixture) => {
        await ready(fixture);
        const form = fixture.tabs.querySelector('form');
        form.elements.name.value = 'Name';
        form.elements.rating.value = '3';
        form.elements.text.value = 'Draft';
        form.requestSubmit();
        assert(form.elements.text.value === 'Draft');
        assert(form.textContent.includes('could not be saved'));
        assert(!fixture.tabs.querySelector('[data-local-review]'));
      });
    }
    await test(`${source}: Details bounded scroll and reset across responsive widths`, {
      source,
      visible: true,
      blocks: ['product-information', 'product-tabs'],
      products: [sample(source, { description: 'Long overview paragraph. '.repeat(1000) })],
    }, async (fixture, win) => {
      await ready(fixture);
      const viewport = fixture.tabs.querySelector('.product-tabs-viewport');
      const tabs = fixture.tabs.querySelectorAll('[role="tab"]');
      for (const width of [320, 360, 768, 900, 1100, 1280, 1440]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        tabs[0].click();
        assert(viewport.scrollHeight > viewport.clientHeight);
        assert(viewport.clientHeight <= win.innerHeight * 0.6 + 1);
        viewport.scrollTop = 300;
        const { top } = tabs[0].getBoundingClientRect();
        assert(viewport.scrollTop > 0);
        assert(tabs[0].getBoundingClientRect().top === top);
        tabs[2].click();
        assert(viewport.scrollTop === 0);
        assert(win.document.documentElement.scrollWidth <= width);
        fixture.information.querySelector('.product-information-write-review').click();
        const form = fixture.tabs.querySelector('form');
        const box = form.firstElementChild.getBoundingClientRect();
        const region = viewport.getBoundingClientRect();
        assert(box.top >= region.top - 1 && box.bottom <= region.bottom + 1);
      }
    });
    await test(`${source}: Details supplied reviews questions support remain distinct`, {
      source,
      blocks: ['product-tabs'],
      products: [sample(source, source === 'local' ? {
        category: 'Furniture',
        reviews: [{ rating: 2, comment: '<b>Supplied</b>' }],
        qAndA: [{ question: 'Supplied question', answer: 'Supplied answer' }],
        support: { text: 'Supplied support', links: [{ label: 'Help', url: 'https://example.com/help' }] },
      } : { category: 'Furniture', reviews: [{ rating: 2, comment: '<b>Supplied</b>', reviewerName: 'API author' }] })],
      enrichment: source === 'dummyjson' ? {
        1: {
          qAndA: [{ question: 'Supplied question', answer: 'Supplied answer' }],
          support: { text: 'Supplied support', links: [{ label: 'Help', url: 'https://example.com/help' }] },
        },
      } : {},
    }, async (fixture) => {
      await ready(fixture);
      assert(fixture.tabs.textContent.includes(source === 'local'
        ? 'Supplied review' : 'Demonstration reviews - supplied sample'));
      assert(fixture.tabs.textContent.includes('<b>Supplied</b>') && !fixture.tabs.querySelector('b'));
      assert(fixture.tabs.textContent.includes('Supplied question'));
      assert(fixture.tabs.textContent.includes('Supplied answer'));
      assert(fixture.tabs.querySelector('a').href === 'https://example.com/help');
    });
  }

  for (const source of ['local', 'dummyjson']) {
    const ids = source === 'local' ? ['P001', 'sku &/+ related', 'P003', 'P004', 'P005', 'P006']
      : ['1', '2', '3', '4', '5', '6'];
    const products = ids.map((id, index) => sample(source, {
      id, name: `Related model ${index}`, category: index === 4 ? 'Phone' : ' LAPTOP ',
    }));
    products[1] = {
      ...products[1], brand: '', description: '', availability: false, stock: 0,
    };
    products[2] = { ...products[2], image: '/missing-related-image.svg' };
    products[3] = {
      ...products[3], image: undefined, availability: undefined, price: 0,
    };
    const options = { source, products, blocks: ['related-products'] };
    const cards = (fixture) => [...fixture.related.querySelectorAll('.related-products-card')];
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related normalized cards, exact links, optional fields and availability`, {
      ...options, visible: true,
    }, async (fixture, win) => {
      await priced(fixture);
      const rows = cards(fixture);
      assert(rows.length === 3);
      assert(rows.every((row, index) => row.dataset.productId === ids[index + 1]));
      assert(fixture.related.querySelector('h2').textContent === 'Related Products');
      assert(fixture.related.querySelector('section').getAttribute('aria-labelledby')
        === fixture.related.querySelector('h2').id);
      assert(rows.every((row) => row.tagName === 'LI' && row.parentElement.tagName === 'UL'));
      for (const [index, row] of rows.entries()) {
        const url = new win.URL(row.querySelector('a').href);
        assert(url.pathname === '/product');
        assert(url.searchParams.get('productId') === ids[index + 1]);
        assert(url.searchParams.get('source') === source && [...url.searchParams].length === 2);
        assert(row.querySelector('.related-products-price').textContent
          === fixture.owner.getDiscoveryPricing().formatPrice(ids[index + 1], 'en'));
      }
      assert(!rows[0].querySelector('.related-products-brand, .related-products-description'));
      assert(rows[0].querySelector('.related-products-availability').textContent === 'Out of stock');
      assert(rows[1].querySelector('.related-products-brand').textContent === products[2].brand);
      assert(!rows[2].querySelector('.related-products-availability'));
      assert(!fixture.related.querySelector('input, select, nav'));
      await waitFor(() => rows[0].querySelector('img').complete
        && rows[0].querySelector('.related-products-image-fallback').hidden);
      assert(rows[0].querySelector('img').naturalWidth > 0);
      assert(rows[0].querySelector('img').alt === products[1].name);
      assert(win.getComputedStyle(rows[0].querySelector('.related-products-image-fallback'))
        .display === 'none');
      await waitFor(() => rows[1].querySelector('img').hidden);
      assert(!rows[1].querySelector('.related-products-image-fallback').hidden);
      assert(!rows[2].querySelector('img'));
      assert(!rows[2].querySelector('.related-products-image-fallback').hidden);
      assert(fixture.control.calls === 1 && fixture.control.active === 1);
      assert(Object.isFrozen(fixture.store.getState().products));
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related authored heading and rich introduction are preserved`, {
      ...options, authored: true,
    }, async (fixture) => {
      await ready(fixture);
      assert(fixture.related.querySelector('h2').textContent === 'Authored introduction');
      assert(fixture.related.querySelector('a strong').textContent === 'Preserved rich content');
      assert(fixture.related.querySelectorAll('.related-products-heading').length === 0);
      assert(cards(fixture).every((row) => row.querySelector('h3')));
    });
    for (const [label, route, status, requests] of [
      ['missing', '/product', 'missing-id', 0],
      ['invalid', '/product?id=1', 'invalid-id', 0],
      ['not found', `/product?productId=unknown&source=${source}`, 'not-found', 1],
      ['wrong source', `/product?productId=${ids[0]}&source=${source === 'local' ? 'dummyjson' : 'local'}`,
        'loading-error', 0],
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Related ${label} status`, { ...options, route }, async (fixture) => {
        await waitFor(() => fixture.related.dataset.productStatus === status);
        assert(fixture.related.querySelector('section').hidden);
        assert(fixture.related.querySelector('.related-products-status').textContent.length > 0);
        assert(fixture.control.calls === requests);
      });
    }
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related loading, error and shared explicit retry`, {
      ...options, mode: 'pending', blocks: ['related-products', 'product-information'],
    }, async (fixture) => {
      await waitFor(() => fixture.control.finish);
      assert(fixture.related.getAttribute('aria-busy') === 'true');
      assert(fixture.related.querySelector('section').hidden);
      fixture.control.mode = 'error';
      fixture.control.finish();
      await waitFor(() => fixture.related.dataset.productStatus === 'loading-error');
      assert(!fixture.related.textContent.includes('Private'));
      fixture.control.mode = 'success';
      fixture.related.querySelector('button').click();
      fixture.information.querySelector('button').click();
      await priced(fixture);
      assert(cards(fixture).length === 3 && fixture.control.calls === 2);
    });
    for (const category of [undefined, ' ', 'No matching category']) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Related missing category or no matches`, {
        ...options, products: [{ ...products[0], category }, ...products.slice(1)],
      }, async (fixture) => {
        await ready(fixture);
        assert(cards(fixture).length === 0);
        assert(!fixture.related.querySelector('.related-products-empty').hidden);
        assert(fixture.related.querySelector('ul').hidden);
      });
    }
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related fewer matches and unavailable current product`, {
      ...options, products: [{ ...products[0], availability: false, stock: 0 }, products[1]],
    }, async (fixture) => {
      await ready(fixture);
      assert(cards(fixture).length === 1 && cards(fixture)[0].dataset.productId === ids[1]);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related missing prices and currency fallback`, {
      ...options,
      currency: 'EUR',
      rateMode: 'error',
      products: [products[0], { ...products[1], price: undefined }, ...products.slice(2)],
    }, async (fixture) => {
      await priced(fixture);
      assert(cards(fixture)[0].querySelector('.related-products-price').textContent === 'Price unavailable');
      assert(cards(fixture)[1].querySelector('.related-products-price').textContent
        === fixture.owner.getDiscoveryPricing().formatPrice(ids[2], 'en'));
      assert(fixture.related.querySelector('.related-products-price-notice').textContent
        === 'Prices shown in USD instead of EUR.');
      assert(fixture.store.getState().selectedCurrency === 'EUR');
      assert(fixture.control.calls === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related stable nodes and focus through commerce, filters and pricing`, {
      ...options,
      visible: true,
      currency: 'EUR',
      rateMode: 'pending',
      storageFailure: 'write',
      blocks: ['related-products', 'product-image-gallery', 'product-information',
        'product-actions', 'product-tabs'],
    }, async (fixture, win) => {
      await ready(fixture);
      await waitFor(() => fixture.control.finishRates);
      const before = cards(fixture);
      const link = before[0].querySelector('a');
      link.focus();
      const stable = () => {
        assert(cards(fixture).every((row, index) => row === before[index]));
        assert(win.document.activeElement === link);
      };
      assert(before[0].querySelector('.related-products-price').textContent === 'Loading price...');
      fixture.store.addToCart(ids[0], 1);
      assert(fixture.store.getState().commercePersistence.writeStatus === 'storage-error');
      stable();
      fixture.storage.failure = '';
      fixture.store.setWishlistSelected(ids[1], true);
      assert(fixture.store.getState().commercePersistence.writeStatus === 'success');
      stable();
      fixture.store.applyFilters({ searchQuery: 'No matches', selectedCategories: ['Phone'] });
      fixture.store.setSort('name-desc');
      stable();
      fixture.control.finishRates();
      await priced(fixture);
      stable();
      const converted = before[0].querySelector('.related-products-price').textContent;
      fixture.store.setCurrency('USD');
      await priced(fixture);
      stable();
      assert(before[0].querySelector('.related-products-price').textContent !== converted);
      assert(fixture.control.active === 5 && fixture.control.calls === 1);
      assert(fixture.control.observes === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related removal, reconnect and once-bound listeners`, {
      ...options, blocks: ['related-products', 'related-products'],
    }, async (fixture, win) => {
      await ready(fixture);
      const [first, second] = fixture.blocks;
      const root = first.parentElement;
      assert(first.querySelector('h2').id !== second.querySelector('h2').id);
      const firstCard = first.querySelector('li');
      const context = fixture.owner.getProductDetailContext();
      const { retry } = context;
      let attempts = 0;
      context.retry = () => { attempts += 1; return retry(); };
      for (const block of [first, second, first]) {
        block.remove();
        // eslint-disable-next-line no-await-in-loop
        await waitFor(() => fixture.control.active === 1);
        root.append(block);
        block.querySelector('button').click();
        assert(attempts === 0);
        fixture.redecorate(block);
        fixture.redecorate(block);
        assert(fixture.control.active === 2);
      }
      first.querySelector('button').click();
      assert(attempts === 1 && first.querySelector('li') === firstCard);
      first.remove();
      second.remove();
      await waitFor(() => fixture.control.active === 0);
      root.append(first);
      fixture.redecorate(first);
      assert(fixture.control.calls === 1 && fixture.control.active === 1);
      const image = first.querySelector('img');
      Object.defineProperty(image, 'complete', { configurable: true, value: true });
      Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 100 });
      const fallback = image.parentElement.querySelector('span');
      fallback.hidden = false;
      image.dispatchEvent(new win.Event('load'));
      assert(fallback.hidden);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(
      `${source}: Related images finishing while disconnected are reconciled`,
      options,
      async (fixture) => {
        await ready(fixture);
        const before = cards(fixture);
        const image = before[0].querySelector('img');
        fixture.related.remove();
        await waitFor(() => fixture.control.active === 0);
        Object.defineProperty(image, 'complete', { configurable: true, value: true });
        Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 100 });
        before[0].querySelector('span').hidden = false;
        image.hidden = true;
        const failed = before[1].querySelector('img');
        Object.defineProperty(failed, 'complete', { configurable: true, value: true });
        Object.defineProperty(failed, 'naturalWidth', { configurable: true, value: 0 });
        fixture.related.ownerDocument.getElementById('fixture').append(fixture.related);
        fixture.redecorate(fixture.related);
        assert(cards(fixture)[0] === before[0]);
        assert(!image.hidden && before[0].querySelector('span').hidden);
        assert(failed.hidden && !before[1].querySelector('span').hidden);
        assert(fixture.control.calls === 1);
      },
    );
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related late catalogue completion after removal`, {
      ...options, mode: 'pending',
    }, async (fixture, win) => {
      await waitFor(() => fixture.control.finish);
      fixture.related.remove();
      await waitFor(() => fixture.control.active === 0);
      fixture.control.finish();
      await waitFor(() => fixture.store.getState().status === 'ready');
      assert(fixture.related.dataset.productStatus === 'loading');
      win.document.getElementById('fixture').append(fixture.related);
      fixture.redecorate(fixture.related);
      await ready(fixture);
      assert(cards(fixture).length === 3 && fixture.control.calls === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related safe and long content, responsive columns and 2x zoom`, {
      ...options,
      visible: true,
      products: products.map((product, index) => (index === 0 ? product : {
        ...product,
        name: '<script>unsafe()</script>'.repeat(20),
        description: '<img src=x onerror=unsafe()>'.repeat(50),
        image: undefined,
      })),
    }, async (fixture, win) => {
      await priced(fixture);
      assert(!fixture.related.querySelector('script, img'));
      assert(cards(fixture)[0].querySelector('a').textContent.includes('<script>'));
      for (const [width, columns] of [[320, 1], [768, 2], [1280, 3]]) {
        win.frameElement.style.width = `${width}px`;
        // eslint-disable-next-line no-await-in-loop
        await waitFor(() => win.innerWidth === width);
        const list = fixture.related.querySelector('ul');
        assert(win.getComputedStyle(list).gridTemplateColumns.split(' ').length === columns);
        const root = win.document.documentElement;
        assert(root.scrollWidth <= root.clientWidth);
        for (const row of cards(fixture)) {
          const media = row.querySelector('.related-products-media').getBoundingClientRect();
          assert(Math.abs(media.width / media.height - 4 / 3) < 0.02);
          assert(row.querySelector('a').scrollWidth <= row.querySelector('a').clientWidth + 1);
        }
        root.style.zoom = '2';
        assert(root.scrollWidth <= root.clientWidth);
        root.style.zoom = '';
      }
    });
    if (typeof window.pressPDPKey === 'function') {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Related native link activation preserves opaque ID and source`, {
        ...options, visible: true,
      }, async (fixture, win) => {
        await priced(fixture);
        const link = cards(fixture)[0].querySelector('a');
        link.focus();
        await window.pressPDPKey('Tab');
        assert(win.document.activeElement === cards(fixture)[1].querySelector('a'));
        const focus = win.getComputedStyle(win.document.activeElement);
        assert(focus.outlineStyle === 'solid' && parseFloat(focus.outlineWidth) >= 3);
        link.focus();
        await window.pressPDPKey('Enter');
        await waitFor(() => new win.URL(win.location.href).searchParams.get('productId') === ids[1]);
        const url = new win.URL(win.location.href);
        assert(url.searchParams.get('productId') === ids[1]);
        assert(url.searchParams.get('source') === source);
      });
      for (const key of ['Enter', 'Space']) {
        // eslint-disable-next-line no-await-in-loop
        await test(`${source}: Related native ${key} retry`, {
          ...options, visible: true, mode: 'error', authored: true,
        }, async (fixture, win) => {
          await waitFor(() => fixture.related.dataset.productStatus === 'loading-error');
          fixture.related.querySelector('a').focus();
          await window.pressPDPKey('Tab');
          assert(win.document.activeElement === fixture.related.querySelector('button'));
          fixture.control.mode = 'success';
          await window.pressPDPKey(key);
          await priced(fixture);
          assert(fixture.control.calls === 2);
        });
      }
    } else {
      results.skipped.push(`${source}: Related native link and Enter/Space retry require pressPDPKey.`);
    }
  }

  window.testResults = results;
  document.title = `${results.passed} passed, ${results.failed} failed`;
}

if (!parameters.has('fixture') && !parameters.has('preview')) await run();
