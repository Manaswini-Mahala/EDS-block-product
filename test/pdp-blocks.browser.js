/* eslint-disable no-restricted-syntax, no-await-in-loop */
import pdpVariantFixture from './pdp-variant-fixture.js';
import seedHistoricalWishlist from './commerce-guest-fixtures.js';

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
    configurationCalls: 0,
    currency: options.homeCurrency ?? options.currency ?? 'USD',
    configurationMode: options.configurationMode || 'success',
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
      if (url.pathname === '/index.plain.html' && url.origin === window.location.origin) {
        control.configurationCalls += 1;
        if (control.configurationMode === 'error') throw new Error('Configuration unavailable');
        const row = `<div><div>Currency</div><div>${control.currency}</div></div>`;
        return {
          ok: true,
          headers: new Headers({ 'content-type': 'text/html', 'cache-control': 'max-age=3600' }),
          text: async () => options.homeMarkup ?? `<div class="product-listing">${row}</div>`,
        };
      }
      if (url.href === enrichmentUrl && source === 'dummyjson') {
        control.enrichmentCalls += 1;
        assert(control.enrichmentCalls === 1, 'Only one enrichment read per fixture');
        return {
          ok: true,
          json: async () => structuredClone({ local: {}, dummyjson: options.enrichment || {} }),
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
    observe(...args) {
      this.isCommerceNotification = args[1]?.attributeFilter?.includes('hidden') ?? false;
      if (!this.isCommerceNotification) control.observes += 1;
      super.observe(...args);
    }

    disconnect() {
      if (!this.isCommerceNotification) control.disconnects += 1;
      super.disconnect();
    }
  };
  const store = await import('../scripts/state/app-state.js');
  const owner = await import('../scripts/controllers/product-discovery-context.js');
  control.setHomepageCurrency = (currency) => {
    control.currency = currency;
    owner.getDiscoveryPricing().refresh();
  };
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
} else if (parameters.has('variant-preview')) {
  const fixture = await setup({
    products: [pdpVariantFixture()],
    layout: true,
    blocks: ['product-image-gallery', 'product-information', 'product-actions', 'product-tabs'],
  });
  const context = fixture.owner.getProductDetailContext();
  const selection = document.createElement('p');
  selection.setAttribute('role', 'status');
  const keyboard = document.createElement('p');
  keyboard.id = 'variant-keyboard-result';
  document.querySelector('main').append(selection, keyboard);
  const off = context.subscribe((snapshot) => {
    selection.textContent = `${snapshot.status}; ${snapshot.variantStatus ?? ''}; ${snapshot.selectionSummary ?? ''}; purchase: ${snapshot.canPurchase ?? false}`;
  });
  fixture.information.addEventListener('keyup', (event) => {
    if (!['ArrowRight', 'ArrowLeft', 'Tab', ' '].includes(event.key)) return;
    const active = document.activeElement;
    if (!active?.matches('.swatch-input')) return;
    const ring = active.matches(':focus-visible')
      && getComputedStyle(active.closest('.swatch-option')).outlineStyle === 'solid';
    keyboard.textContent = `${ring ? 'PASS' : 'FAIL'}: native keyboard focus ring; ${active.getAttribute('aria-label')}`;
  });
  window.addEventListener('pagehide', off, { once: true });
  window.variantPDP = fixture;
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
    const skuRun = parameters.get('only') === 'sku';
    if (skuRun !== name.startsWith('SKU:')) return;
    const presentation = ['stage3', 'stage4'].includes(parameters.get('only'));
    if (presentation && !/^Stage [34]:/.test(name)) return;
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
    if (/^Stage [34]:/.test(name) && !presentation) return;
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
      result.textContent = `FAIL: ${name}: ${error.stack || error.message}`;
    } finally {
      frame.remove();
      document.getElementById('test-results').append(result);
    }
  }

  for (const source of ['local', 'dummyjson']) {
    const raw = pdpVariantFixture(source === 'local' ? 'P001' : '1');
    await test(`SKU: ${source} disconnected selection propagates through all PDP subscribers`, {
      source,
      products: [raw],
      enrichment: { 1: { variants: raw.variants } },
      visible: true,
      homeCurrency: 'INR',
      blocks: ['product-image-gallery', 'product-information', 'product-actions', 'product-tabs'],
    }, async (fixture, win) => {
      await waitFor(() => fixture.control.lastSnapshot?.status
        && fixture.control.lastSnapshot.status !== 'loading');
      assert(
        fixture.control.lastSnapshot.status === 'ready',
        `SKU catalogue: ${JSON.stringify(fixture.control.lastSnapshot.error)}`,
      );
      await priced(fixture);
      const context = fixture.owner.getProductDetailContext();
      const fields = [...fixture.information.querySelectorAll('.swatch-group')];
      assert(fields.length === 2, 'Every supplied axis is rendered');
      assert(fixture.information.querySelector('.swatch-color'));
      assert(fixture.information.querySelector('.swatch-image')?.alt === '');
      const radio = (id) => fixture.information.querySelector(`.swatch-input[value="${id}"]`);
      function choose(id) {
        const input = radio(id);
        assert(!input.disabled, 'Incompatible and unavailable options stay reachable');
        input.checked = true;
        input.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
      const originalPrice = priceText(fixture);
      const { quote } = context.getSnapshot().pricing;
      const reads = fixture.control.rateCalls;
      radio('blue').focus();
      choose('blue');
      assert(context.getSnapshot().variantStatus === 'incomplete');
      assert(context.getSnapshot().product === null, 'No effective SKU while incomplete');
      assert(!fixture.information.querySelector('.product-information-content').hidden);
      assert(fixture.information.querySelector('.product-information-description').hidden);
      assert(!radio('small').checked && !radio('large').checked, 'Conflicting group is cleared');
      assert(priceText(fixture) === 'Price unavailable');
      assert(fixture.gallery.querySelector('.product-image-gallery-content').hidden);
      assert(!selectedImage(fixture), 'Previous SKU image is removed');
      assert(fixture.tabs.querySelector('.product-tabs-content').hidden);
      assert(fixture.actions.querySelector('.product-actions-content').hidden);
      assert(win.document.activeElement === radio('blue'), 'Selection retains focus');
      choose('large');
      const snapshot = context.getSnapshot();
      assert(snapshot.selectedSkuId === 'blue-large' && snapshot.canPurchase === false);
      assert(snapshot.product.price === 15 && snapshot.product.sourceCurrency === 'USD');
      assert(fields.every((field, index) => (
        fixture.information.querySelectorAll('.swatch-group')[index] === field
      )), 'Group nodes survive selection updates');
      assert(selectedImage(fixture).src.endsWith('/icons/cart.svg'));
      assert(!fixture.tabs.querySelector('.product-tabs-content').hidden);
      assert(fixture.tabs.querySelector('.product-tabs-panel').textContent.includes('Blue configuration overview'));
      assert(!fixture.tabs.querySelector('.product-tabs-details').textContent.includes('Red only'));
      assert(fixture.information.querySelector('.product-information-features').textContent.includes('Blue feature'));
      assert(priceText(fixture) === fixture.owner.getDiscoveryPricing().formatAmount(15, 'en'));
      assert(priceText(fixture) !== originalPrice, 'Shared pricing formats the selected SKU amount');
      assert(context.getSnapshot().pricing.quote === quote && fixture.control.rateCalls === reads);
      const controls = actionControls(fixture.actions);
      assert(controls.add.disabled && controls.quantity.disabled);
      assert(fixture.actions.querySelector('.product-actions-variant-notice').textContent
        === 'Selected Color: Blue / Size: Large');
      const writes = fixture.storage.writes.length;
      controls.add.disabled = false;
      controls.content.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      assert(fixture.store.getState().cart.length === 0);
      assert(fixture.storage.writes.length === writes);
      assert(controls.error.textContent.includes('not available yet'));
      let blocked = false;
      try { fixture.store.addToCart(raw.id, 1); } catch { blocked = true; }
      assert(blocked && fixture.store.getState().cart.length === 0, 'Direct commands also fail closed');
      choose('small');
      choose('black');
      assert(context.getSnapshot().variantStatus === 'sold-out');
      assert(fixture.actions.querySelector('.product-actions-availability').textContent === 'Out of stock');
      assert(controls.add.disabled);
    });
  }

  await test('SKU: trusted entry token restores its complete configuration', {
    products: [pdpVariantFixture()],
    route: '/product?productId=P001&source=local&skuId=blue-large',
    blocks: ['product-image-gallery', 'product-information', 'product-actions', 'product-tabs'],
  }, async (fixture) => {
    await priced(fixture);
    const snapshot = fixture.owner.getProductDetailContext().getSnapshot();
    assert(snapshot.selectedSkuId === 'blue-large');
    assert(fixture.information.querySelector('.swatch-input[value="blue"]').checked);
    assert(fixture.information.querySelector('.swatch-input[value="large"]').checked);
    assert(selectedImage(fixture).src.endsWith('/icons/cart.svg'));
    assert(actionControls(fixture.actions).add.disabled);
  });

  await test('SKU: unknown entry tokens never expose a default configuration', {
    products: [pdpVariantFixture()],
    route: '/product?productId=P001&source=local&skuId=unknown',
    blocks: ['product-image-gallery', 'product-information', 'product-actions', 'product-tabs'],
  }, async (fixture) => {
    await waitFor(() => fixture.blocks.every((block) => block.dataset.productStatus === 'invalid-configuration'));
    assert(fixture.owner.getProductDetailContext().getSnapshot().product === null);
    assert(!fixture.information.querySelector('.swatch-group'));
    assert(!selectedImage(fixture));
    assert(fixture.information.querySelector('.product-information-status').textContent.includes('not available'));
    assert(fixture.store.getState().cart.length === 0);
  });

  const refreshed = pdpVariantFixture();
  await test('SKU: refresh preserves nodes and removed configurations and consumers clean up safely', {
    products: [refreshed],
    blocks: ['product-image-gallery', 'product-information', 'product-actions', 'product-tabs'],
  }, async (fixture, win) => {
    await priced(fixture);
    const context = fixture.owner.getProductDetailContext();
    function choose(id) {
      const input = fixture.information.querySelector(`.swatch-input[value="${id}"]`);
      input.checked = true;
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
    }
    choose('blue');
    choose('large');
    const fields = [...fixture.information.querySelectorAll('.swatch-group')];
    refreshed.variants.skus[1].overrides.price = 16;
    refreshed.variants.skus[1].overrides.originalPrice = 32;
    await fixture.store.refreshProducts();
    await priced(fixture);
    assert(context.getSnapshot().selectedSkuId === 'blue-large');
    assert(context.getSnapshot().product.price === 16);
    assert(fields.every((field, index) => (
      fixture.information.querySelectorAll('.swatch-group')[index] === field
    )), 'Unchanged group presentation survives a catalogue refresh');
    refreshed.variants.skus.splice(1, 1);
    await fixture.store.refreshProducts();
    assert(context.getSnapshot().status === 'configuration-required');
    assert(Object.keys(context.getSnapshot().variantSelections).length === 0);
    assert(!selectedImage(fixture));
    const parent = fixture.information.parentElement;
    const oldRadio = fixture.information.querySelector('.swatch-input[value="red"]');
    fixture.information.remove();
    await waitFor(() => fixture.control.active === 3);
    const revision = context.getSnapshot().variantRevision;
    oldRadio.checked = true;
    oldRadio.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert(context.getSnapshot().variantRevision === revision, 'Detached Swatches release listeners');
    parent.append(fixture.information);
    fixture.redecorate(fixture.information);
    await waitFor(() => fixture.control.active === 4);
    assert(fixture.information.querySelectorAll('.swatch-group').length === 2);
    choose('red');
    choose('small');
    assert(context.getSnapshot().selectedSkuId === 'red-small');
    assert(context.getSnapshot().variantRevision === revision + 2, 'Reconnect does not duplicate listeners');
  });

  for (const source of ['local', 'dummyjson']) {
    const id = source === 'local' ? 'P001' : '1';
    const description = 'A detailed product description that wraps naturally across multiple lines. '.repeat(4);
    const fields = {
      badge: 'Featured',
      subtitle: 'A supplied product subtitle',
      highlights: ['A useful feature that wraps on narrow screens', 'A second useful feature'],
      specifications: { ram: '8 GB', processor: 'A detailed processor specification' },
      variantGroups: [{
        id: 'ram',
        label: 'RAM',
        defaultVariantId: 'stage3-8gb',
        provenance: 'demonstration',
        options: [8, 16].map((size, index) => ({
          id: `stage3-${size}gb`,
          label: `${size} GB`,
          sku: `STAGE3-${size}`,
          attributes: { ram: `${size} GB` },
          overrides: {
            price: 10 + index,
            originalPrice: 20,
            discountPercentage: 50 - (index * 5),
            description: `${size} GB configuration. ${description}`,
            specifications: { ram: `${size} GB` },
          },
        })),
      }],
    };
    await test(`Stage 4: ${source} shared PDP design, boundaries and preserved interactions`, {
      source,
      visible: true,
      layout: true,
      blocks: ['product-image-gallery', 'product-information', 'product-actions',
        'product-tabs', 'related-products'],
      products: [sample(source, {
        ...fields,
        name: 'Professional laptop with a long descriptive product name for demanding workflows',
        rating: 3.53,
        reviewCount: 9,
        originalPrice: 20,
        discountPercentage: 50,
        description,
        stock: 5,
        images: ['/icons/search.svg', ...Array.from({ length: 9 }, (unused, index) => (
          `/icons/search.svg?view=${index + 1}`
        ))],
      }), ...[2, 3, 4].map((index) => sample(source, {
        id: source === 'local' ? `P00${index}` : String(index),
        name: index === 2 ? 'Compact model' : 'A related product with a much longer name that wraps over several lines',
        rating: index === 2 ? 0 : 4.25,
      }))],
      enrichment: { [id]: fields },
    }, async (fixture, win) => {
      await priced(fixture);
      await win.document.fonts.ready;
      const style = (node) => win.getComputedStyle(node);
      const ratio = (node, expected) => {
        const computed = style(node);
        assert(Math.abs(parseFloat(computed.lineHeight) / parseFloat(computed.fontSize)
          - expected) < 0.01, `${node.className}: expected line height ${expected}`);
      };
      const title = win.document.querySelector('.product-information-name');
      const price = fixture.information.querySelector('.product-information-price');
      const rating = fixture.information.querySelector('.ds-rating');
      const relatedRatings = [...fixture.related.querySelectorAll('.ds-rating')];
      const cards = [...fixture.related.querySelectorAll('.related-products-card')];
      const controls = actionControls(fixture.actions);
      assert(rating.textContent === '3.53' && rating.getAttribute('role') === 'img');
      assert(rating.getAttribute('aria-label') === 'Rating 3.53 out of 5');
      const reviewCount = fixture.information.querySelector('.product-information-review-count');
      assert(reviewCount.textContent === 'Review count: 9');
      assert(relatedRatings[0].textContent === '0');
      assert(relatedRatings[0].getAttribute('aria-label') === 'Rating: 0 out of 5');
      for (const width of [320, 479, 480, 599, 600, 899, 900, 1099, 1100, 1440]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        await waitFor(() => cards.filter((card) => !card.inert).length === (width < 600 ? 1 : 2));
        await waitFor(() => (width < 900
          ? win.document.querySelector('.product-detail-heading-wrapper')?.contains(title)
          : fixture.information.contains(title)));
        const titleHost = win.document.querySelector('.product-detail-heading-wrapper');
        assert(
          win.document.querySelectorAll('.product-information-name').length === 1,
          'Responsive transitions retain exactly one title',
        );
        if (width < 900) {
          assert(
            titleHost?.contains(title) && titleHost.nextElementSibling.contains(fixture.gallery),
            'Full-width gallery follows the title in DOM reading order',
          );
        } else {
          assert(!titleHost && fixture.information.contains(title), 'Desktop restores title ownership');
        }
        assert(style(title).fontSize === (width < 900 ? '28px' : '32px'));
        ratio(title, 1.25);
        ratio(price, 1.2);
        ratio(fixture.information.querySelector('.product-information-description'), 1.5);
        for (const node of [rating, ...relatedRatings]) {
          const star = node.querySelector('.ds-rating-star');
          assert(style(node).color === 'rgb(133, 0, 223)');
          assert(style(star).backgroundColor === 'rgb(133, 0, 223)');
          assert(style(node).fontWeight === '500' && style(node).gap === '4px');
          assert(star.getAttribute('aria-hidden') === 'true' && star.textContent === '');
          assert(
            Math.abs(parseFloat(style(star).width) - 14) < 0.1
            && style(star).flexShrink === '0',
            `${node.className}: star ${style(star).width}, shrink ${style(star).flexShrink}`,
          );
          assert(style(node).alignItems === 'center');
          ratio(node, 1.4);
        }
        for (const card of cards) {
          const content = card.querySelector('.related-products-card-content');
          const name = card.querySelector('.related-products-name');
          const cardPrice = card.querySelector('.related-products-price');
          assert(style(content).padding === '16px' && style(content).rowGap === '8px');
          assert(style(name).fontSize === '16px' && name.scrollHeight <= name.clientHeight + 1);
          ratio(name, 1.3);
          assert(style(card.querySelector('.ds-rating')).fontSize === '14px');
          assert(style(cardPrice).fontSize === '16px' && style(cardPrice).fontWeight === '700');
        }
        for (const block of fixture.blocks) {
          const text = block.querySelectorAll('h1, h2, h3, p, label, button, input, textarea');
          for (const node of text) {
            assert(/roboto/i.test(style(node).fontFamily), `${node.className}: Roboto`);
            assert(style(node).fontWeight !== '600', `${node.className}: supplied font weight`);
          }
        }
        if (width >= 600) {
          const ratingTops = cards.slice(0, 2).map(
            (card) => card.querySelector('.ds-rating').getBoundingClientRect().top,
          );
          const priceTops = cards.slice(0, 2).map(
            (card) => card.querySelector('.related-products-price').getBoundingClientRect().top,
          );
          assert(
            Math.abs(ratingTops[0] - ratingTops[1]) < 1,
            'Wrapped titles preserve rating alignment',
          );
          assert(
            Math.abs(priceTops[0] - priceTops[1]) < 1,
            'Wrapped titles preserve price alignment',
          );
        }
        for (const [control, minimum] of [
          [controls.input, 44], [controls.add, 48], [controls.wishlist, 48],
        ]) {
          assert(
            parseFloat(style(control).minHeight) >= minimum
            && control.getBoundingClientRect().height + 0.1 >= minimum,
            `${width}px ${control.className}: minimum ${style(control).minHeight}, height ${control.getBoundingClientRect().height}`,
          );
        }
        assert(win.document.documentElement.scrollWidth <= win.innerWidth, `${width}px overflow`);
      }
      const tabs = [...fixture.tabs.querySelectorAll('[role="tab"]')];
      tabs[0].dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      assert(
        tabs[0].getAttribute('aria-selected') === 'true'
        && tabs[1].tabIndex === 0 && win.document.activeElement === tabs[1],
        'Arrow keys move focus without changing the existing manual tab activation',
      );
      tabs[1].click();
      assert(tabs[1].getAttribute('aria-selected') === 'true');
      fixture.information.querySelector('.product-information-write-review').click();
      assert(tabs[2].getAttribute('aria-selected') === 'true');
      const review = fixture.tabs.querySelector('.product-tabs-rating');
      assert(style(review).color === 'rgb(133, 0, 223)');
      ratio(review, 1.4);
      const fraction = review.querySelectorAll('.product-tabs-star-fill')[3];
      assert(
        review.lastElementChild.textContent === '3.53'
        && review.getAttribute('aria-label') === 'Product rating: 3.53 out of 5',
        'Summary shows only the numeric value while retaining its complete accessible description',
      );
      assert(
        Math.abs(parseFloat(fraction.style.width) - 53) < 0.01,
        'Fractional star fill preserved',
      );
      const radios = [...fixture.tabs.querySelectorAll('[name="rating"]')];
      assert(radios.every((radio) => radio.getBoundingClientRect().width + 0.1 >= 44
        && radio.getBoundingClientRect().height + 0.1 >= 44), 'Rating targets remain 44px');
      for (const value of [3, 5, 4]) {
        radios[value - 1].click();
        radios.forEach((radio, index) => {
          const option = radio.parentElement;
          assert(
            style(option.querySelector('svg')).fill === (index < value ? 'rgb(133, 0, 223)' : 'none'),
            `${value} stars uses only cumulative purple fills`,
          );
          assert(
            style(option).backgroundColor === 'rgba(0, 0, 0, 0)'
            && style(option).boxShadow === 'none' && style(option).borderBottomStyle === 'none',
            'Rating options have no background, underline or inset decoration',
          );
        });
      }
      assert(radios[3].checked && style(radios[3].parentElement).color === 'rgb(133, 0, 223)');
      const reviewForm = fixture.tabs.querySelector('.product-tabs-review-form');
      const reviewer = reviewForm.querySelector('[name="name"]');
      const reviewText = reviewForm.querySelector('textarea');
      const submitReview = reviewForm.querySelector('[type="submit"]');
      const summaryHeading = fixture.tabs.querySelector('.product-tabs-review-summary > :first-child');
      const formHeading = reviewForm.firstElementChild;
      const ratingField = reviewForm.querySelector('fieldset');
      assert(
        formHeading.nextElementSibling === ratingField
        && ratingField.nextElementSibling === reviewer.parentElement
        && reviewer.parentElement.nextElementSibling === reviewText.parentElement
        && reviewText.parentElement.nextElementSibling === submitReview,
        'DOM and keyboard order is heading, rating, name, review, submit',
      );
      assert(!reviewForm.classList.contains('ds-panel'));
      assert(reviewer.placeholder === 'Enter your name'
        && reviewText.placeholder === 'Share your experience with this product');
      assert(reviewText.labels[0].textContent === 'Review');
      for (const width of [320, 768, 1440]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        for (const heading of [summaryHeading, formHeading]) {
          assert(style(heading).fontSize === '16px' && style(heading).fontWeight === '500');
          assert(heading.tagName === 'H3', 'Review headings follow the Product Details heading');
          ratio(heading, 1.25);
        }
        assert(style(review).fontSize === '14px' && style(review).fontWeight === '500');
        const star = review.querySelector('.product-tabs-star');
        assert(style(star).width === '20px' && style(star).height === '20px');
        const starsBox = review.firstElementChild.getBoundingClientRect();
        const numberBox = review.lastElementChild.getBoundingClientRect();
        assert(Math.abs(starsBox.top + starsBox.height / 2
          - numberBox.top - numberBox.height / 2) < 1, 'Summary rating is one centred row');
        assert(style(reviewForm).padding === '0px' && style(reviewForm).borderTopWidth === '0px');
        assert(style(reviewForm).rowGap === '12px');
        assert(style(fixture.tabs.querySelector('.product-tabs-review-summary')).paddingBottom === '8px');
        const firstTarget = radios[0].parentElement.getBoundingClientRect();
        assert(
          Math.abs(firstTarget.left - reviewForm.getBoundingClientRect().left) < 1,
          'Rating control aligns with the form content edge',
        );
        radios.forEach((radio, index) => {
          const target = radio.parentElement.getBoundingClientRect();
          const icon = radio.parentElement.querySelector('svg').getBoundingClientRect();
          assert(
            Math.abs(icon.left + icon.width / 2 - target.left - target.width / 2) < 0.1
            && Math.abs(icon.top + icon.height / 2 - target.top - target.height / 2) < 0.1,
            'Stars are centred within their targets',
          );
          assert(
            Math.abs(target.left - firstTarget.left - index * 44) < 1,
            'Rating targets are evenly spaced without extra gaps',
          );
        });
        for (const label of [...reviewForm.querySelectorAll('label.ds-label'), ratingField.querySelector('legend')]) {
          assert(label.classList.contains('ds-visually-hidden') && !label.hidden
            && style(label).display !== 'none' && style(label).visibility === 'visible');
          const bounds = label.getBoundingClientRect();
          assert(
            bounds.width <= 1.1 && bounds.height <= 1.1,
            'Labels remain accessible without visible form rows',
          );
        }
        for (const field of [reviewer, reviewText]) {
          assert(field.classList.contains('ds-control'));
          assert(style(field).fontSize === '14px' && style(field).fontWeight === '400');
          const placeholder = win.getComputedStyle(field, '::placeholder');
          assert(placeholder.fontSize === '14px' && placeholder.fontWeight === '400'
            && placeholder.color === 'rgb(80, 80, 80)');
          const label = field.labels[0];
          assert(style(label).fontSize === '14px' && style(label).fontWeight === '500');
          assert(label.htmlFor === field.id, 'Hidden label remains associated with its field');
          const channels = style(field).borderTopColor.match(/[\d.]+/g).map(Number);
          assert(Math.abs(channels[0] - channels[1]) < 0.001
            && Math.abs(channels[1] - channels[2]) < 0.001, 'Default border is neutral');
        }
        assert(Math.abs(reviewText.getBoundingClientRect().height - 96) < 1
          && style(reviewText).resize === 'vertical');
        assert(Math.abs(submitReview.getBoundingClientRect().top
          - reviewText.getBoundingClientRect().bottom - 16) < 1);
        assert(Math.abs(submitReview.getBoundingClientRect().left
          - reviewText.getBoundingClientRect().left) < 1, 'Submit remains left-aligned');
        assert(style(submitReview).fontSize === '14px' && style(submitReview).fontWeight === '500');
        const viewport = fixture.tabs.querySelector('.product-tabs-viewport');
        assert(style(viewport).overflowY === 'auto' && style(viewport).scrollbarWidth !== 'none');
        if (win.CSS.supports('selector(::-webkit-scrollbar)')) {
          const scrollbar = win.getComputedStyle(viewport, '::-webkit-scrollbar');
          assert(scrollbar.width === '4px' && scrollbar.height === '4px');
        } else {
          assert(style(viewport).scrollbarWidth === 'thin');
        }
        assert(win.document.documentElement.scrollWidth <= win.innerWidth, 'Reviews do not overflow');
      }
      reviewForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      assert(reviewer.getAttribute('aria-invalid') === 'true'
        && win.document.activeElement === reviewer, 'Name validation and focus preserved');
      const submittedName = 'LongReviewerName'.repeat(6);
      reviewer.value = submittedName;
      reviewForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      assert(reviewText.getAttribute('aria-invalid') === 'true'
        && win.document.activeElement === reviewText, 'Review validation and focus preserved');
      const submittedReview = 'A useful product for everyday work. '.repeat(30).trim();
      reviewText.value = submittedReview;
      reviewForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      assert(
        fixture.tabs.querySelector('[data-local-review]')?.textContent.includes(submittedReview),
        'Review submission preserved in isolated storage',
      );
      reviewer.value = 'Another reviewer';
      reviewText.value = 'A second review.';
      radios[1].click();
      reviewForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      const reviewList = fixture.tabs.querySelector('.product-tabs-review-list');
      const submitted = [...reviewList.querySelectorAll('[data-local-review]')];
      assert(submitted.length === 2, 'Multiple reviews are retained');
      const longReview = submitted.find((item) => item.textContent.includes(submittedName));
      for (const width of [320, 768, 1440]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        const author = longReview.querySelector('.product-tabs-review-author');
        const reviewDescription = longReview.querySelector('.product-tabs-review-description');
        const submittedRating = longReview.querySelector('.product-tabs-rating');
        const stars = submittedRating.querySelector('.product-tabs-star');
        assert(style(author).fontSize === '14px' && style(author).fontWeight === '500'
          && style(author.querySelector('strong')).fontWeight === '500');
        assert(style(author).color === style(fixture.tabs.querySelector('.product-tabs-details')).color);
        assert(style(reviewDescription).fontSize === '14px'
          && style(reviewDescription).fontWeight === '400'
          && style(reviewDescription).color === 'rgb(80, 80, 80)');
        ratio(reviewDescription, 1.5);
        assert(style(submittedRating).color === 'rgb(133, 0, 223)');
        assert(
          submittedRating.children.length === 1 && submittedRating.textContent === ''
          && submittedRating.querySelectorAll('.product-tabs-star').length === 5,
          'Individual reviews render only five stars without a numeric text node',
        );
        assert(
          submittedRating.getAttribute('role') === 'img'
          && submittedRating.getAttribute('aria-label') === 'Rating: 4 out of 5'
          && submittedRating.firstElementChild.getAttribute('aria-hidden') === 'true',
          'Individual rating value remains available once to assistive technology',
        );
        assert(
          Math.abs(parseFloat(style(stars).width) - 16) < 0.1
          && Math.abs(parseFloat(style(stars).height) - 16) < 0.1,
          `Submitted stars: ${style(stars).width} by ${style(stars).height}`,
        );
        assert(Math.abs(submittedRating.getBoundingClientRect().top
          - author.getBoundingClientRect().bottom - 4) < 1);
        assert(Math.abs(reviewDescription.getBoundingClientRect().top
          - submittedRating.getBoundingClientRect().bottom - 8) < 1);
        assert(
          author.scrollWidth <= author.clientWidth
          && reviewDescription.scrollWidth <= reviewDescription.clientWidth,
          'Long reviewer names and descriptions wrap',
        );
        for (const separator of [reviewList, submitted[1]]) {
          const border = parseFloat(style(separator).borderTopWidth);
          assert(
            border > 0 && border <= 1.1 && style(separator).borderTopStyle === 'solid',
            `Subtle review divider: ${style(separator).borderTopWidth}`,
          );
          const channels = style(separator).borderTopColor.match(/[\d.]+/g).map(Number);
          assert(Math.abs(channels[0] - channels[1]) < 0.001
            && Math.abs(channels[1] - channels[2]) < 0.001, 'Review separators are neutral');
        }
        assert(win.document.documentElement.scrollWidth <= win.innerWidth, 'Submitted reviews do not overflow');
        const viewport = fixture.tabs.querySelector('.product-tabs-viewport');
        viewport.scrollTop = viewport.scrollHeight;
        const lastReview = reviewList.lastElementChild.getBoundingClientRect();
        assert(
          lastReview.bottom <= viewport.getBoundingClientRect().bottom + 1,
          'The last submitted review is reachable within the scrolling panel',
        );
      }
      const expand = fixture.gallery.querySelector('.product-image-gallery-expand');
      await waitFor(() => !expand.disabled);
      fixture.gallery.querySelector('.product-image-gallery-next').click();
      assert(fixture.gallery.querySelectorAll('[aria-pressed="true"]').length === 2);
      await waitFor(() => !expand.disabled);
      expand.focus();
      expand.click();
      const dialog = fixture.gallery.querySelector('dialog');
      assert(dialog.open);
      fixture.gallery.querySelector('.product-image-gallery-close').click();
      assert(!dialog.open && win.document.activeElement === expand);
      const variant = fixture.information.querySelectorAll('.swatch-input')[1];
      assert(!fixture.information.querySelector('.product-information-variant-price'));
      assert(
        variant.parentElement.getBoundingClientRect().height + 0.1 >= 44,
        'Native radio labels retain 44px interactive targets',
      );
      variant.click();
      const productDescription = fixture.information.querySelector('.product-information-description');
      await waitFor(() => productDescription.textContent.startsWith('16 GB'));
      assert(price.textContent === '$11.00');
      assert(fixture.tabs.querySelector('.product-tabs-details').textContent.includes('16 GB'));
      const variantNotice = fixture.actions.querySelector('.product-actions-variant-notice');
      assert(variantNotice.textContent.includes('16 GB'));
      assert(fixture.store.getState().products[0].price === 10);
      assert(fixture.store.getState().cart.length === 0);
      assert(fixture.information.querySelector('.swatch-legend').textContent === 'RAM: 16 GB');
      const notices = [...win.document.querySelectorAll('[data-product-disclosure]')];
      assert(notices.filter((node) => !node.hidden).length === 1, 'One consolidated disclosure');
      const labels = [...fixture.tabs.querySelectorAll('.product-tabs-details dt')];
      assert(labels.some((node) => node.textContent === 'RAM')
        && labels.some((node) => node.textContent === 'SKU'));
      controls.content.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      const [line] = fixture.store.getState().cart;
      assert(
        line.variantId === 'stage3-16gb' && line.quantity === 1,
        'Add to Cart preserves selected variant identity',
      );
      const strip = fixture.gallery.querySelector('.product-image-gallery-thumbnails');
      assert(!fixture.gallery.querySelector('.product-image-gallery-thumbnail-rail'));
      assert(style(strip).overflowY === 'auto' && strip.scrollHeight > strip.clientHeight);
      assert(style(strip).scrollbarWidth === 'none', 'Scrollbar is hidden without disabling native overflow');
      if (win.CSS.supports('selector(::-webkit-scrollbar)')) {
        const scrollbar = win.getComputedStyle(strip, '::-webkit-scrollbar');
        assert(scrollbar.display === 'none');
      }
      const thumb = fixture.gallery.querySelector('.product-image-gallery-thumbnail');
      thumb.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      await waitFor(() => strip.scrollTop > 0);
      assert(fixture.gallery.querySelectorAll('.product-image-gallery-thumbnail')[9]
        .getAttribute('aria-pressed') === 'true');
      for (const width of [899, 900, 600, 1100, 320]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        const selectedThumb = fixture.gallery.querySelector('.product-image-gallery-thumbnail[aria-pressed="true"]');
        await waitFor(() => {
          const item = selectedThumb.getBoundingClientRect();
          const viewport = strip.getBoundingClientRect();
          return width < 900 ? item.left >= viewport.left - 1 && item.right <= viewport.right + 1
            : item.top >= viewport.top - 1 && item.bottom <= viewport.bottom + 1;
        });
      }
      const root = win.document.getElementById('fixture');
      const informationHost = fixture.information.parentElement;
      informationHost.remove();
      await waitFor(() => !root.querySelector('.product-detail-heading-wrapper'));
      assert(fixture.information.contains(title), 'Disconnect restores the owned title');
      root.append(informationHost);
      fixture.redecorate(fixture.information);
      fixture.redecorate(fixture.information);
      await waitFor(() => root.querySelector('.product-detail-heading-wrapper')?.contains(title));
      assert(root.querySelectorAll('.product-information-name').length === 1);
    });
    await test(`Stage 4: ${source} simple product spacing and fitting thumbnails`, {
      source,
      visible: true,
      layout: true,
      blocks: ['product-image-gallery', 'product-information', 'product-actions'],
      products: [sample(source, {
        name: 'Lemon',
        category: 'groceries',
        description: 'Fresh lemons for cooking.',
        rating: 3.53,
        images: ['/icons/search.svg', '/icons/search.svg?second'],
      })],
    }, async (fixture, win) => {
      await priced(fixture);
      const title = win.document.querySelector('.product-information-name');
      for (const width of [320, 768, 899, 900, 1100]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        const strip = fixture.gallery.querySelector('.product-image-gallery-thumbnails');
        assert(
          !fixture.gallery.querySelector('.product-image-gallery-thumbnail-rail'),
          'No redundant thumbnail navigation',
        );
        assert(
          strip.scrollHeight <= strip.clientHeight && strip.scrollWidth <= strip.clientWidth,
          'Fitting thumbnails do not need a scrollbar',
        );
        const article = fixture.information.querySelector('article');
        assert(win.getComputedStyle(article).rowGap === '8px');
        const ratingRow = fixture.information.querySelector('.product-information-rating-row');
        const priceRow = fixture.information.querySelector('.product-information-price-row');
        assert(Math.abs(priceRow.getBoundingClientRect().top
          - ratingRow.getBoundingClientRect().bottom - 16) < 1, 'Rating to price is 16px');
        assert(fixture.information.querySelector('.product-information-variants').hidden);
        assert(fixture.information.querySelector('.product-information-demonstration').hidden);
        assert(win.document.documentElement.scrollWidth <= win.innerWidth);
      }
      await waitFor(() => fixture.information.contains(title));
    });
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
        assert(row.querySelector('dt').textContent
          === ['Custom Processor', 'Custom Memory', 'Custom Storage', 'Custom Display'][index]);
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
      assert(fixture.information.textContent.includes('not manufacturer-verified'));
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
        assert(fixture.information.querySelector('.product-information-price-notice')
          .compareDocumentPosition(summaries) === Node.DOCUMENT_POSITION_FOLLOWING);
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
      informationOptions(merchandising, {
        rating: 0, reviewCount: 0, originalPrice: 20, discountPercentage: 50,
      }),
      async (fixture) => {
        await priced(fixture);
        const find = (name) => fixture.information.querySelector(`.product-information-${name}`);
        assert(find('badge').textContent === merchandising.badge && !find('badge').hidden);
        assert(find('subtitle').textContent === merchandising.subtitle && !find('subtitle').hidden);
        assert(find('rating').textContent === '0' && !find('rating').hidden);
        assert(find('rating').getAttribute('aria-label') === 'Rating 0 out of 5');
        assert(find('rating').getAttribute('role') === 'img');
        assert(find('rating-separator').getAttribute('aria-hidden') === 'true');
        assert(find('rating').nextElementSibling === find('rating-separator'));
        assert(find('rating-separator').nextElementSibling === find('review-action'));
        const win = fixture.information.ownerDocument.defaultView;
        assert(win.getComputedStyle(find('rating')).color === 'rgb(133, 0, 223)');
        assert(find('rating').classList.contains('ds-rating'));
        const star = find('rating').querySelector('.ds-rating-star');
        assert(star.getAttribute('aria-hidden') === 'true' && star.textContent === '');
        assert(win.getComputedStyle(star).backgroundColor === 'rgb(133, 0, 223)');
        assert(find('review-count').textContent === 'Review count: 0');
        assert(!find('review-count').hidden && find('demonstration').hidden);
        assert(!find('comparison').hidden && find('original-price').textContent === '$20.00');
        assert(find('original-price').tagName === 'DEL' && find('savings').textContent === 'You save $10.00');
        assert(find('discount').textContent === '50% OFF');
        assert(win.getComputedStyle(find('discount')).color === 'rgb(147, 54, 44)');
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
        for (const name of ['badge', 'subtitle', 'rating', 'rating-separator', 'review-count', 'comparison',
          'summaries', 'features', 'demonstration']) {
          assert(fixture.information.querySelector(`.product-information-${name}`).hidden, name);
        }
        assert(fixture.information.querySelector('.product-information-original-price')
          .textContent === '', 'Discount percentage must not reconstruct an original price');
        const discount = fixture.information.querySelector('.product-information-discount');
        assert(!discount.hidden && discount.textContent === '15% OFF');
      },
    );
    await test(`Information: ${source} supplied percentage sits beside price without an original`, {
      ...informationOptions({}, { discountPercentage: 12.06 }), visible: true,
    }, async (fixture, win) => {
      await priced(fixture);
      const price = fixture.information.querySelector('.product-information-price');
      const discount = fixture.information.querySelector('.product-information-discount');
      assert(price.nextElementSibling === discount && price.parentElement.className
        === 'product-information-price-row');
      assert(!discount.hidden && discount.textContent === '12.06% OFF');
      assert(win.getComputedStyle(discount).color === 'rgb(147, 54, 44)');
      assert(fixture.store.getState().products[0].discountPercentage === 12.06);
      assert(fixture.store.getState().products[0].originalPrice === undefined);
      assert(fixture.owner.getDiscoveryPricing().formatComparison(id) === null);
      assert(fixture.information.querySelector('.product-information-comparison').hidden);
      for (const width of [320, 768, 1280]) {
        win.frameElement.style.width = `${width}px`;
        await waitFor(() => win.innerWidth === width);
        const priceBox = price.getBoundingClientRect();
        const discountBox = discount.getBoundingClientRect();
        assert(discountBox.left >= priceBox.right, 'Discount follows the price on the same row');
        assert(discountBox.top < priceBox.bottom && discountBox.bottom > priceBox.top);
        assert(win.document.documentElement.scrollWidth <= win.innerWidth);
      }
    });
    for (const [label, discountPercentage, rejectedLocal] of [
      ['missing', undefined, false], ['null', null, false], ['zero', 0, false],
      ['negative', -1, true], ['string', '12.06', true], ['NaN', NaN, true],
      ['infinite', Infinity, true], ['100', 100, false], ['above 100', 101, true],
    ]) {
      await test(
        `Information: ${source} hides ${label} supplied percentage`,
        informationOptions({}, { discountPercentage }),
        async (fixture) => {
          const expected = source === 'local' && rejectedLocal ? 'loading-error' : 'ready';
          await waitFor(() => fixture.information.dataset.productStatus === expected);
          const discount = fixture.information.querySelector('.product-information-discount');
          assert(discount.hidden && discount.textContent === '');
        },
      );
    }
    await test(
      `Information: ${source} demonstration claims are disclosed, never genuine comparisons`,
      informationOptions({
        ...merchandising, pdpContentProvenance: { kind: 'demonstration', source: 'Test fixture' },
      }, { reviewCount: 3, originalPrice: 20 }),
      async (fixture) => {
        await priced(fixture);
        const disclosure = fixture.information.querySelector('.product-information-demonstration');
        assert(!disclosure.hidden && disclosure.textContent.includes('not manufacturer-verified'));
        const count = fixture.information.querySelector('.product-information-review-count');
        assert(count.textContent === 'Review count: 3');
        assert(count.getAttribute('aria-describedby') === disclosure.id);
        assert(fixture.information.querySelector('.product-information-comparison').hidden);
      },
    );
    for (const [currency, current, previous] of [
      ['INR', '\u20b9900.00', '\u20b91,800.00'],
      ['EUR', '\u20ac9.00', '\u20ac18.00'],
      ['GBP', '\u00a37.50', '\u00a315.00'],
    ]) {
      await test(`Information: ${source} homepage ${currency} comparison ignores saved preference`, {
        ...informationOptions({}, { rating: 4.5, originalPrice: 20, discountPercentage: 50 }),
        homeCurrency: currency,
        savedCommerce: [['product-discovery.currency', 'USD']],
      }, async (fixture) => {
        await priced(fixture);
        const find = (name) => fixture.information.querySelector(`.product-information-${name}`);
        assert(priceText(fixture) === current);
        assert(find('original-price').textContent === previous);
        assert(find('savings').textContent === `You save ${current}`);
        assert(find('discount').textContent === '50% OFF');
        assert(find('rating').textContent === '4.5');
        assert(find('rating').getAttribute('aria-label') === 'Rating 4.5 out of 5');
        assert(fixture.store.getState().selectedCurrency === 'USD');
        assert(fixture.store.getState().products[0].price === 10);
        assert(fixture.control.calls === 1 && fixture.control.configurationCalls === 1);
      });
    }
    for (const providerOriginal of (source === 'local' ? [20] : [undefined, 20])) {
      await test(`Information: ${source} trusted original ${providerOriginal === undefined ? 'from enrichment' : 'from catalogue'} reaches shared INR pricing`, {
        source,
        blocks: ['product-information'],
        homeCurrency: 'INR',
        products: [sample(source, { originalPrice: providerOriginal, discountPercentage: 50 })],
        enrichment: {
          [id]: {
            originalPrice: providerOriginal === undefined ? 20 : 30,
            pdpContentProvenance: { kind: 'provider', source: 'Curated pricing test fixture' },
          },
        },
      }, async (fixture) => {
        await priced(fixture);
        const normalized = fixture.store.getState().products[0];
        const pricing = fixture.owner.getDiscoveryPricing();
        const find = (name) => fixture.information.querySelector(`.product-information-${name}`);
        assert(normalized.id === id && normalized.sourceCurrency === 'USD');
        assert(normalized.price === 10 && normalized.originalPrice === 20);
        assert(normalized.discountPercentage === 50);
        assert(pricing.getSnapshot().comparisons[id].percentage === 50);
        assert(priceText(fixture) === '\u20b9900.00');
        assert(!find('comparison').hidden && find('original-price').tagName === 'DEL');
        assert(find('original-price').textContent === '\u20b91,800.00');
        assert(find('savings').textContent === 'You save \u20b9900.00');
        assert(!find('discount').hidden && find('discount').textContent === '50% OFF');
        assert(fixture.control.calls === 1 && fixture.control.configurationCalls === 1);
        assert(fixture.control.enrichmentCalls === (source === 'dummyjson' ? 1 : 0));
      });
    }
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
        assert(comparison.hidden === ['equal', 'failure', 'fallback', 'unavailable'].includes(scenario));
        if (scenario === 'zero') {
          assert(priceText(fixture) === '$0.00');
          assert(fixture.information.querySelector('.product-information-savings')
            .textContent === 'You save $20.00');
          assert(fixture.information.querySelector('.product-information-discount').hidden);
        }
        if (scenario === 'fallback') {
          assert(fixture.information.querySelector('.product-information-price-notice').hidden);
          assert(fixture.information.querySelector('.product-information-original-price')
            .textContent === '');
          assert(priceText(fixture) === 'Price unavailable');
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
      assert(pricing.getSnapshot().targetCurrency === 'USD');
      fixture.control.setHomepageCurrency('EUR');
      assert(original.textContent === '');
      assert(first.querySelector('.product-information-discount').hidden);
      await waitFor(() => pricing.getSnapshot().status === 'ready'
        && pricing.getSnapshot().targetCurrency === 'EUR');
      assert(!first.querySelector('.product-information-comparison').hidden);
      assert(original.textContent === '\u20ac18.00' && win.document.activeElement === review);
      assert(first.querySelector('.product-information-savings').textContent === 'You save \u20ac9.00');
      fixture.control.setHomepageCurrency('USD');
      await waitFor(() => original.textContent === '$20.00');
      assert(nodes.every((node) => first.contains(node)) && win.document.activeElement === review);
      fixture.redecorate(first);
      fixture.redecorate(first);
      assert(first.querySelectorAll('article').length === 1 && fixture.control.active === 2);
      first.remove();
      await waitFor(() => fixture.control.active === 1);
      const markup = first.innerHTML;
      fixture.control.setHomepageCurrency('GBP');
      await waitFor(() => pricing.getSnapshot().status === 'ready'
        && pricing.getSnapshot().targetCurrency === 'GBP');
      assert(first.innerHTML === markup);
      win.document.getElementById('fixture').append(first);
      fixture.redecorate(first);
      assert(fixture.control.active === 2 && !first.querySelector('.product-information-comparison').hidden);
      assert(original.textContent === '\u00a315.00');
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
          if (fixture.related) {
            await waitFor(() => {
              const rows = [...fixture.related.querySelectorAll('li')];
              const visible = rows.filter((row) => !row.inert);
              const list = fixture.related.querySelector('ul').getBoundingClientRect();
              return visible.length === Math.min(rows.length, width < 600 ? 1 : 2)
                && (!visible.length || Math.abs(visible[0].getBoundingClientRect().left
                  - list.left) < 2);
            });
          }
          assert(
            win.document.documentElement.scrollWidth <= win.innerWidth,
            `${width}px: no page overflow`,
          );
          assert([...root.children].filter((wrapper) => wrapper !== introduction
            && !wrapper.classList.contains('product-detail-heading-wrapper'))
            .every((wrapper, index) => (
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
            .filter((node) => node.getClientRects().length && !node.disabled
              && !node.closest('[inert]'));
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
          await waitFor(() => controls.error.textContent.includes('Please log in'));
          assert(!fixture.store.getState().wishlistIds.includes(id));
          assert(controls.wishlist.getAttribute('aria-pressed') === 'false');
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
          if (selected) seedHistoricalWishlist(fixture.store, win.localStorage, [id]);
          else fixture.store.setWishlistSelected(id, false);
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
          assert(price.textContent === (rateMode === 'error' ? 'Price unavailable'
            : fixture.owner.getDiscoveryPricing().formatPrice(id, 'en')));
          assert(notice.textContent === '');
          const noticeNode = notice.firstChild;
          commerceStable(false);
          fixture.control.setHomepageCurrency('USD');
          await priced(fixture);
          const changes = drain();
          assert(changes.some((mutation) => mutation.target === price));
          if (rateMode === 'error') {
            assert(notice.firstChild === noticeNode);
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
    await test(`${source}: rate failure never substitutes USD prices`, { source, currency: 'EUR', rateMode: 'error' }, async (fixture) => {
      await priced(fixture);
      assert(priceText(fixture) === 'Price unavailable');
      assert(fixture.owner.getDiscoveryPricing().formatPrice(id, 'en') === null);
      assert(fixture.information.querySelector('.product-information-price-notice').textContent
            === '');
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
    const rating = fixture.information.querySelector('.product-information-rating');
    assert(rating.textContent === '2.56');
    assert(rating.getAttribute('aria-label') === 'Rating 2.56 out of 5');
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
    fixture.control.setHomepageCurrency('GBP');
    await waitFor(() => fixture.owner.getDiscoveryPricing().getSnapshot().targetCurrency === 'GBP'
          && fixture.owner.getDiscoveryPricing().getSnapshot().status === 'ready');
    assert(selectedImage(fixture) === image, 'Do not rebuild media on pricing updates');
    assert(win.document.activeElement === buttons[2], 'Do not lose focus on shared updates');
    assert(fixture.store.getState().products[0].stock === 7);
    assert(!fixture.information.querySelector('.product-information-availability'));
    const discount = fixture.information.querySelector('.product-information-discount');
    assert(!discount.hidden && discount.textContent === '15% OFF');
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
    fixture.control.setHomepageCurrency('GBP');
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
        const expectedText = expected;
        assert(availability.textContent === expectedText);
        assert(availability.getAttribute('role') === 'status');
        assert(!fixture.information.querySelector('.product-information-availability'));
        assert(!fixture.information.textContent.includes(expectedText));
        assert(availability.previousElementSibling.className === 'product-actions-quantity');
        assert(fixture.actions.querySelector('input').getAttribute('aria-describedby')
          .includes(availability.id));
        const controls = actionControls(fixture.actions);
        if (label === 'known') {
          fixture.store.addToCart(id, 3);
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
      assert(!notice.hidden && notice.dataset.productDisclosure === 'demonstration');
      assert(notice.textContent === 'Demonstration configurations and supplementary details are not manufacturer-verified. '
        + 'Confirm specifications and policies with the seller.');
      fixture.store.addToCart(id, 1);
      const storage = fixture.actions.ownerDocument.defaultView.localStorage;
      seedHistoricalWishlist(fixture.store, storage, [id]);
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
      await waitFor(() => controls.add.getAttribute('aria-busy') === 'false');
      assert(fixture.store.getState().cart[0].productId === id);
      assert(fixture.store.getState().cart[0].quantity === 2);
      assert(controls.feedback.getAttribute('role') === 'status');
      assert(controls.feedback.textContent.includes('has been added to your cart.'));
      assert(controls.error.textContent === '');
      controls.add.click();
      await waitFor(() => controls.add.getAttribute('aria-busy') === 'false');
      assert(fixture.store.getState().cart[0].quantity === 4);
      assert(controls.cart.textContent === 'In cart: 4');
      assert(controls.feedback.textContent.includes('has been added to your cart.'));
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
    await test(`${source}: Guest Wishlist denial and historical removal work for unavailable products`, {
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
      await waitFor(() => controls.error.textContent.includes('Please log in'));
      assert(!fixture.store.getState().wishlistIds.includes(id));
      assert(controls.wishlist.getAttribute('aria-pressed') === 'false');
      await waitFor(() => !controls.wishlist.disabled);
      const storage = fixture.actions.ownerDocument.defaultView.localStorage;
      seedHistoricalWishlist(fixture.store, storage, [id]);
      assert(controls.wishlist.getAttribute('aria-pressed') === 'true');
      assert(controls.wishlist.textContent === 'Remove from wishlist');
      controls.wishlist.click();
      await waitFor(() => controls.feedback.textContent.includes('Removed from wishlist.'));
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
      assert(fixture.storage.writes.every(([key]) => key === `product-discovery.commerce.v3.${source}`));
      const payload = JSON.parse(fixture.storage.values.get(`product-discovery.commerce.v3.${source}`));
      assert(payload.cart[0].productId === '1' && payload.cart[0].quantity === 2);
      assert(payload.wishlistIds.length === 0);
      assert(Object.keys(payload.cart[0]).join(',') === 'productId,quantity,referenceUnitPriceMinor');
      assert(payload.version === 3 && payload.savedForLater.length === 0);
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
        await waitFor(() => !first.add.disabled);
        first.wishlist.click();
        await waitFor(() => first.error.textContent.includes('Please log in'));
        seedHistoricalWishlist(fixture.store, win.localStorage, [id]);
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
    await waitFor(() => controls.feedback.textContent.includes('has been added to your cart.'));
    assert(controls.input.value === '2', 'Keep instance draft');
    assert(controls.input.max === '1' && controls.add.disabled);
    assert(controls.capacity.textContent === '1 more available to add.');
    controls.content.requestSubmit();
    assert(fixture.store.getState().cart[0].quantity === 2);
    assert(controls.error.textContent.includes('1 more'));
    enterQuantity(controls, win, 1);
    controls.add.click();
    await waitFor(() => controls.quantity.disabled && !controls.wishlist.disabled);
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
      await waitFor(() => controls.feedback.textContent.includes('has been added to your cart.'));
      assert(fixture.store.getState().cart[0].quantity === 1);
      assert(controls.feedback.textContent.includes('has been added to your cart.'));
      assert(!controls.feedback.textContent.includes('storage-error'));
      if (storageFailure !== 'read') assert(controls.feedback.textContent.includes('this session only'));
      assert(controls.error.textContent === '');
      controls.wishlist.click();
      await waitFor(() => controls.error.textContent.includes('Please log in'));
      assert(!fixture.store.getState().wishlistIds.length);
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
      assert(style.fontSize === '14px' && style.fontWeight === '500');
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
      await waitFor(() => controls.add.getAttribute('aria-busy') === 'false');
      controls.decrease.focus();
      await window.pressPDPKey('Enter');
      controls.add.focus();
      await window.pressPDPKey('Space');
      assert(fixture.store.getState().cart[0].quantity === 3);
      await waitFor(() => controls.add.getAttribute('aria-busy') === 'false');
      assert(
        win.document.activeElement === controls.wishlist,
        `Stock-limit focus: ${win.document.activeElement.className}`,
      );
      await window.pressPDPKey('Enter');
      await waitFor(() => controls.error.textContent.includes('Please log in'));
      assert(controls.wishlist.getAttribute('aria-pressed') === 'false');
      assert(fixture.store.getState().wishlistIds.length === 0);
      await waitFor(() => controls.wishlist.getAttribute('aria-busy') === 'false');
      seedHistoricalWishlist(
        fixture.store,
        win.localStorage,
        [fixture.store.getState().products[0].id],
      );
      assert(controls.wishlist.getAttribute('aria-pressed') === 'true');
      await window.pressPDPKey('Space');
      await waitFor(() => controls.wishlist.getAttribute('aria-busy') === 'false');
      assert(controls.wishlist.getAttribute('aria-pressed') === 'false');
      assert(fixture.store.getState().wishlistIds.length === 0);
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
      ? [['Custom / Material', 'Aluminium'], ['Memory Layout', '16GB']]
      : [['SKU', 'SKU-1'], ['Warranty', '1 year'], ['Shipping', '3 days'],
        ['Return Policy', '30 days'], ['Minimum Order Quantity', '2']];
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
      fixture.store.retryCommercePersistence();
      assert(fixture.store.getState().commercePersistence.writeStatus === 'success');
      const storage = fixture.tabs.ownerDocument.defaultView.localStorage;
      seedHistoricalWishlist(fixture.store, storage, [product.id]);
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
        assert(fixture.tabs.querySelector('dt').textContent
          === '<Img Src=X Onerror="Window.UnsafeProductText=True">');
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
    await test(`${source}: Details native star radios and unchanged aggregate rating`, {
      source,
      visible: true,
      blocks: ['product-tabs', 'product-tabs'],
      products: [sample(source, { rating: 3.53, reviewCount: 9 })],
    }, async (fixture, win) => {
      await ready(fixture);
      const [first, second] = fixture.blocks;
      first.querySelectorAll('[role="tab"]')[2].click();
      const panel = first.querySelector('[role="tabpanel"]:not([hidden])');
      const form = panel.querySelector('form');
      const radios = [...form.querySelectorAll('[type="radio"]')];
      assert(panel.children[0].querySelector('.product-tabs-rating').getAttribute('aria-label')
        === 'Product rating: 3.53 out of 5');
      assert(panel.children[1] === form && panel.children[2].className === 'product-tabs-review-list');
      assert(panel.children[2].textContent === 'No reviews yet.');
      assert(!/Provider|Supplied|Demonstration|Locally submitted|review count/.test(panel.textContent));
      assert(radios.length === 5 && radios.every((radio) => radio.required && !radio.checked));
      assert(form.querySelector('legend').textContent === 'Your rating');
      assert(new Set([...fixture.blocks.flatMap((block) => [...block.querySelectorAll('[type="radio"]')])]
        .map((radio) => radio.id)).size === 10);
      radios.forEach((radio, index) => {
        assert(radio.value === String(index + 1));
        assert(radio.getAttribute('aria-label') === `${index + 1} ${index === 0 ? 'star' : 'stars'}`);
        const box = radio.getBoundingClientRect();
        assert(box.width >= 44 && box.height >= 44);
        radio.click();
        assert(form.elements.rating.value === String(index + 1));
        assert(!second.querySelector('[type="radio"]:checked'));
      });
      form.reset();
      if (typeof window.pressPDPKey === 'function') {
        form.firstElementChild.focus();
        await window.pressPDPKey('Tab');
        assert(win.document.activeElement === radios[0]);
        const style = win.getComputedStyle(radios[0].parentElement);
        assert(style.outlineStyle === 'solid' && style.outlineWidth === '3px');
        await window.pressPDPKey('Space');
        assert(radios[0].checked);
        await window.pressPDPKey('ArrowRight');
        assert(radios[1].checked && win.document.activeElement === radios[1]);
        await window.pressPDPKey('ArrowLeft');
        assert(radios[0].checked);
        await window.pressPDPKey('Tab');
        assert(win.document.activeElement === form.elements.name);
        await window.pressPDPKey('Tab');
        assert(win.document.activeElement === form.elements.text);
      } else results.skipped.push(`${source}: Details native radio keys require pressPDPKey.`);
      assert(fixture.store.getState().products[0].rating === 3.53);
      assert(fixture.store.getState().products[0].reviewCount === 9);
    });
    for (const count of [199, 200, 201]) {
      const key = `product-discovery.reviews.v1.${source}.${productId}`;
      const raw = JSON.stringify({
        version: 1,
        source,
        productId,
        reviews: Array.from({ length: count }, () => ({ name: 'Saved', rating: 4, text: 'Saved text' })),
      });
      await test(`${source}: Details saved review cap ${count} and draft retention`, {
        source, blocks: ['product-tabs'], savedCommerce: [[key, raw]],
      }, async (fixture) => {
        await ready(fixture);
        const form = fixture.tabs.querySelector('form');
        form.elements.name.value = 'Draft name';
        form.querySelector('[name="rating"][value="2"]').click();
        form.elements.text.value = 'Draft text';
        form.requestSubmit();
        if (count === 199) {
          assert(fixture.tabs.querySelectorAll('[data-local-review]').length === 200);
          assert(form.elements.name.value === '' && form.elements.rating.value === '');
          assert(form.textContent.includes('Review saved on this device.'));
        } else {
          assert(form.textContent.includes(count === 200 ? 'limit of 200' : 'invalid and has not been overwritten'));
          assert(form.elements.name.value === 'Draft name' && form.elements.text.value === 'Draft text');
          assert(form.elements.rating.value === '2');
          assert(fixture.storage.values.get(key) === raw);
          assert(!fixture.storage.writes.some(([written]) => written === key));
        }
      });
    }
    await test(`${source}: Details DOM order, same-section preference and restored reconnect`, {
      source,
      visible: true,
      blocks: ['product-information', 'product-tabs', 'product-tabs', 'product-tabs'],
    }, async (fixture, win) => {
      await ready(fixture);
      const [, first, second, third] = fixture.blocks;
      const root = first.parentElement;
      const near = win.document.createElement('div');
      const far = win.document.createElement('div');
      const alone = win.document.createElement('div');
      [near, far, alone].forEach((section) => { section.className = 'section'; root.append(section); });
      near.append(fixture.information, second, first);
      far.append(third);
      const choose = (expected) => {
        const connected = [first, second, third].filter((block) => block.isConnected);
        connected.forEach((block) => block.querySelector('[role="tab"]').click());
        fixture.information.querySelector('.product-information-write-review').click();
        connected.forEach((block) => {
          assert(block.querySelectorAll('[role="tab"]')[2].getAttribute('aria-selected')
            === String(block === expected));
        });
        assert(win.document.activeElement === expected.querySelector('form').firstElementChild);
      };
      choose(second);
      far.prepend(fixture.information);
      choose(third);
      alone.append(fixture.information);
      choose(second);
      near.prepend(fixture.information);
      const { active } = fixture.control;
      second.remove();
      await waitFor(() => fixture.control.active === active - 1);
      choose(first);
      near.insertBefore(second, first);
      fixture.redecorate(second);
      fixture.redecorate(second);
      await waitFor(() => fixture.control.active === active);
      choose(second);
      const form = second.querySelector('form');
      form.elements.name.value = 'One save';
      form.querySelector('[name="rating"][value="4"]').click();
      form.elements.text.value = 'No duplicate handlers';
      form.requestSubmit();
      [first, second, third].forEach((block) => assert(block.querySelectorAll('[data-local-review]').length === 1));
    });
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
      form.elements.text.value = '<img src=x onerror=alert(1)>';
      form.requestSubmit();
      assert(form.querySelector('[aria-invalid="true"]') === form.elements.rating[0]);
      form.querySelector('[name="rating"][value="5"]').click();
      form.requestSubmit();
      assert(form.elements.text.value === '');
      for (const block of [first, second]) {
        assert(block.querySelectorAll('[data-local-review]').length === 1);
        assert(!block.querySelector('[data-local-review] img, [data-local-review] b'));
        assert(!block.querySelector('.product-tabs-review-list .product-tabs-disclosure'));
        assert(block.querySelector('[data-local-review] strong').textContent === '<b>Local author</b>');
        assert(!block.querySelector('.product-tabs-review-list .product-tabs-empty'));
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
        form.querySelector('[name="rating"][value="3"]').click();
        form.elements.text.value = 'Draft';
        form.requestSubmit();
        assert(form.elements.text.value === 'Draft');
        assert(form.textContent.includes(failure === 'malformed'
          ? 'invalid and has not been overwritten' : 'storage is unavailable'));
        assert(form.elements.rating.value === '3');
        if (failure === 'malformed') {
          const key = `product-discovery.reviews.v1.${source}.${productId}`;
          assert(fixture.storage.values.get(key) === '{bad');
          assert(!fixture.storage.writes.some(([written]) => written === key));
        }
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
        form.querySelectorAll('[type="radio"]').forEach((radio) => {
          const target = radio.getBoundingClientRect();
          assert(target.width >= 44 && target.height >= 44 && target.right <= region.right);
        });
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
      const list = fixture.tabs.querySelector('.product-tabs-review-list');
      assert(list.textContent.includes(source === 'local' ? '<b>Supplied</b>' : 'No reviews yet.'));
      assert(!list.querySelector('b, .product-tabs-disclosure'));
      if (source === 'dummyjson') assert(list.children.length === 1 && list.textContent === 'No reviews yet.');
      else assert(list.querySelector('strong').textContent === 'Anonymous');
      assert(fixture.tabs.textContent.includes('Supplied question'));
      assert(fixture.tabs.textContent.includes('Supplied answer'));
      assert(fixture.tabs.querySelector('a').href === 'https://example.com/help');
    });
  }

  for (const aggregate of [false, true]) {
    await test(`local: Details excludes ${aggregate ? 'aggregate' : 'entry'} demonstration reviews`, {
      source: 'local',
      blocks: ['product-tabs'],
      products: [sample('local', {
        reviews: [
          { author: 'Eligible author', rating: 3, comment: 'Eligible text' },
          {
            author: 'Sample author', rating: 5, comment: 'Hidden sample', demonstration: true,
          },
        ],
        ...(aggregate ? { pdpContentProvenance: { kind: 'demonstration' } } : {}),
      })],
    }, async (fixture) => {
      await ready(fixture);
      const list = fixture.tabs.querySelector('.product-tabs-review-list');
      assert(!list.textContent.includes('Hidden sample'));
      if (aggregate) assert(list.textContent === 'No reviews yet.');
      else {
        assert(list.querySelectorAll('article').length === 1);
        assert(list.querySelector('strong').textContent === 'Eligible author');
        assert(list.querySelector('[role="img"]').getAttribute('aria-label') === 'Rating: 3 out of 5');
        assert(list.textContent.includes('Eligible text'));
      }
      assert(fixture.store.getState().products[0].reviews.length === 2);
    });
  }

  for (const source of ['local', 'dummyjson']) {
    const ids = source === 'local' ? ['P001', 'sku &/+ related', 'P003', 'P004', 'P005', 'P006']
      : ['1', '2', '3', '4', '5', '6'];
    const products = ids.map((id, index) => sample(source, {
      id, name: `Related model ${index}`, category: index === 4 ? 'Phone' : ' LAPTOP ',
    }));
    products[1] = {
      ...products[1],
      brand: '',
      description: '',
      availability: false,
      stock: 0,
      rating: 0,
      reviewCount: 123,
    };
    products[2] = { ...products[2], image: '/missing-related-image.svg', rating: 4.25 };
    products[3] = {
      ...products[3], image: undefined, availability: undefined, price: 0,
    };
    const options = { source, products, blocks: ['related-products'] };
    const cards = (fixture) => [...fixture.related.querySelectorAll('.related-products-card')];
    const carouselProducts = Array.from({ length: 8 }, (_, index) => sample(source, {
      id: source === 'local' ? `P${index + 1}` : String(index + 1),
      name: `Carousel model ${index + 1}`,
      rating: 4.5,
    }));
    const carouselOptions = {
      source,
      productId: carouselProducts[0].id,
      products: carouselProducts,
      blocks: ['related-products'],
      visible: true,
    };
    const rangeText = (fixture) => fixture.related.querySelector('.related-products-range').textContent;
    const nextButton = (fixture) => fixture.related.querySelector('.related-products-next');
    const previousButton = (fixture) => fixture.related.querySelector('.related-products-previous');
    const settled = async (fixture) => {
      const list = fixture.related.querySelector('ul');
      await waitFor(() => {
        const row = cards(fixture).find((node) => !node.inert);
        return row && Math.abs(row.getBoundingClientRect().left
          - list.getBoundingClientRect().left) < 2;
      });
    };
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related normalized cards, exact links, optional fields and availability`, {
      ...options, visible: true,
    }, async (fixture, win) => {
      await priced(fixture);
      const rows = cards(fixture);
      assert(rows.length === 4);
      assert(rows.map((row) => row.dataset.productId).join('|')
        === [ids[1], ids[2], ids[3], ids[5]].join('|'));
      assert(fixture.related.querySelector('h2').textContent === 'You May Also Like');
      assert(fixture.related.querySelector('section').getAttribute('aria-labelledby')
        === fixture.related.querySelector('h2').id);
      assert(rows.every((row) => row.tagName === 'LI' && row.parentElement.tagName === 'UL'));
      for (const [index, row] of rows.entries()) {
        const expectedId = [ids[1], ids[2], ids[3], ids[5]][index];
        const url = new win.URL(row.querySelector('a').href);
        assert(url.pathname === '/product');
        assert(url.searchParams.get('productId') === expectedId);
        assert(url.searchParams.get('source') === source && [...url.searchParams].length === 2);
        assert(row.querySelector('.related-products-price').textContent
          === fixture.owner.getDiscoveryPricing().formatPrice(expectedId, 'en'));
      }
      assert(!fixture.related.querySelector('.related-products-brand, .related-products-description, .related-products-availability, .related-products-review-count'));
      assert(rows[0].querySelector('.related-products-rating').getAttribute('aria-label')
        === 'Rating: 0 out of 5');
      assert(rows[1].querySelector('.related-products-rating').textContent.includes('4.25'));
      assert(!rows[2].querySelector('.related-products-rating'));
      assert(!fixture.related.textContent.includes('123'));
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
      fixture.related.querySelector('.related-products-retry').click();
      fixture.information.querySelector('button').click();
      await priced(fixture);
      assert(cards(fixture).length === 4 && fixture.control.calls === 2);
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
    await test(`${source}: Related missing prices and fail-closed conversion`, {
      ...options,
      currency: 'EUR',
      rateMode: 'error',
      products: [products[0], { ...products[1], price: undefined }, ...products.slice(2)],
    }, async (fixture) => {
      await priced(fixture);
      assert(cards(fixture)[0].querySelector('.related-products-price').textContent === 'Price unavailable');
      assert(cards(fixture)[1].querySelector('.related-products-price').textContent
        === 'Price unavailable');
      assert(fixture.related.querySelector('.related-products-price-notice').textContent
        === '');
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
      nextButton(fixture).click();
      await settled(fixture);
      const link = before[2].querySelector('a');
      link.focus();
      const stable = () => {
        assert(cards(fixture).every((row, index) => row === before[index]));
        assert(win.document.activeElement === link);
        assert(rangeText(fixture) === 'Products 3\u20134 of 4');
      };
      assert(before[0].querySelector('.related-products-price').textContent === 'Loading price...');
      fixture.store.addToCart(ids[0], 1);
      assert(fixture.store.getState().commercePersistence.writeStatus === 'storage-error');
      stable();
      fixture.storage.failure = '';
      fixture.store.retryCommercePersistence();
      assert(fixture.store.getState().commercePersistence.writeStatus === 'success');
      const storage = fixture.related.ownerDocument.defaultView.localStorage;
      seedHistoricalWishlist(fixture.store, storage, [ids[1]]);
      stable();
      fixture.store.applyFilters({ searchQuery: 'No matches', selectedCategories: ['Phone'] });
      fixture.store.setSort('name-desc');
      stable();
      fixture.control.finishRates();
      await priced(fixture);
      stable();
      const converted = before[0].querySelector('.related-products-price').textContent;
      fixture.store.setCurrency('USD');
      assert(before[0].querySelector('.related-products-price').textContent === converted);
      fixture.control.setHomepageCurrency('USD');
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
        block.querySelector('.related-products-retry').click();
        assert(attempts === 0);
        fixture.redecorate(block);
        fixture.redecorate(block);
        assert(fixture.control.active === 2);
      }
      first.querySelector('.related-products-retry').click();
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
      assert(cards(fixture).length === 4 && fixture.control.calls === 1);
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related safe and long content, responsive cards and 2x zoom`, {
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
      for (const [width, columns] of [
        [320, 1], [599, 1], [600, 2], [768, 2], [900, 2], [1280, 2],
      ]) {
        win.frameElement.style.width = `${width}px`;
        // eslint-disable-next-line no-await-in-loop
        await waitFor(() => win.innerWidth === width);
        const list = fixture.related.querySelector('ul');
        await waitFor(() => cards(fixture).filter((row) => !row.inert).length === columns);
        assert(win.getComputedStyle(list).scrollSnapType === 'x mandatory');
        assert(win.getComputedStyle(list).scrollBehavior
          === (win.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'));
        const gap = parseFloat(win.getComputedStyle(list).columnGap);
        assert(Math.abs(cards(fixture)[0].getBoundingClientRect().width
          - (list.clientWidth - gap * (columns - 1)) / columns) < 2);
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
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related six-card paging, boundaries and desktop focus isolation`, carouselOptions, async (fixture, win) => {
      await priced(fixture);
      const rows = cards(fixture);
      assert(rows.length === 6);
      assert(rows.every((row, index) => row.dataset.productId === carouselProducts[index + 1].id));
      assert(rangeText(fixture) === 'Products 1\u20132 of 6');
      assert(previousButton(fixture).disabled && !nextButton(fixture).disabled);
      assert(nextButton(fixture).getAttribute('aria-label') === 'Next products');
      assert(previousButton(fixture).getAttribute('aria-label') === 'Previous products');
      assert(nextButton(fixture).getAttribute('aria-controls') === fixture.related.querySelector('ul').id);
      rows[2].querySelector('a').focus();
      assert(win.document.activeElement !== rows[2].querySelector('a'));
      for (const [start, end] of [[3, 4], [5, 6]]) {
        nextButton(fixture).click();
        await settled(fixture);
        assert(rangeText(fixture) === `Products ${start}\u2013${end} of 6`);
        assert(rows.filter((row) => !row.inert).length === 2);
      }
      assert(nextButton(fixture).disabled && !previousButton(fixture).disabled);
      nextButton(fixture).click();
      assert(rangeText(fixture) === 'Products 5\u20136 of 6');
      previousButton(fixture).click();
      await settled(fixture);
      assert(rangeText(fixture) === 'Products 3\u20134 of 6');
      assert(cards(fixture).every((row, index) => row === rows[index]));
      for (const button of [previousButton(fixture), nextButton(fixture)]) {
        const bounds = button.getBoundingClientRect();
        assert(bounds.width >= 43.9 && bounds.height >= 43.9);
      }
      assert(fixture.control.calls === 1);
    });
    for (const count of [0, 1, 2, 3, 5]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Related ${count} matches, hidden controls and odd final pages`, {
        ...carouselOptions, products: carouselProducts.slice(0, count + 1),
      }, async (fixture) => {
        await priced(fixture);
        assert(cards(fixture).length === count);
        assert(fixture.related.querySelector('.related-products-controls').hidden === (count <= 2));
        if (!count) {
          assert(rangeText(fixture) === '');
          assert(!fixture.related.querySelector('.related-products-empty').hidden);
          return;
        }
        for (let index = 2; index < count; index += 2) {
          nextButton(fixture).click();
          await settled(fixture);
        }
        assert(nextButton(fixture).disabled);
        assert(rangeText(fixture) === `Products ${count % 2 ? count : count - 1}\u2013${count} of ${count}`);
        assert(cards(fixture).filter((row) => !row.inert).length === (count % 2 || 2));
      });
    }
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related resize preserves the focused product and reconciles paging`, carouselOptions, async (fixture, win) => {
      await priced(fixture);
      nextButton(fixture).click();
      await settled(fixture);
      const rows = cards(fixture);
      rows[3].querySelector('a').focus();
      win.frameElement.style.width = '320px';
      await waitFor(() => rangeText(fixture) === 'Products 4\u20134 of 6');
      await settled(fixture);
      assert(win.document.activeElement === rows[3].querySelector('a'));
      assert(rows.filter((row) => !row.inert).length === 1);
      win.frameElement.style.width = '768px';
      await waitFor(() => rangeText(fixture) === 'Products 3\u20134 of 6');
      await settled(fixture);
      assert(win.document.activeElement === rows[3].querySelector('a'));
      assert(cards(fixture).every((row, index) => row === rows[index]));
    });
    // eslint-disable-next-line no-await-in-loop
    await test(`${source}: Related independent carousel instances, disconnect and once-bound arrows`, {
      ...carouselOptions, blocks: ['related-products', 'related-products'],
    }, async (fixture, win) => {
      await priced(fixture);
      const [first, second] = fixture.blocks;
      const firstNext = first.querySelector('.related-products-next');
      const firstRange = first.querySelector('.related-products-range');
      assert(firstNext.getAttribute('aria-controls') !== second.querySelector('ul').id);
      const root = first.parentElement;
      const row = first.querySelector('li');
      first.remove();
      await waitFor(() => fixture.control.active === 1);
      firstNext.click();
      assert(firstRange.textContent === 'Products 1\u20132 of 6');
      root.append(first);
      fixture.redecorate(first);
      fixture.redecorate(first);
      firstNext.click();
      await settled(fixture);
      assert(firstRange.textContent === 'Products 3\u20134 of 6');
      assert(second.querySelector('.related-products-range').textContent === 'Products 1\u20132 of 6');
      first.remove();
      await waitFor(() => fixture.control.active === 1);
      win.dispatchEvent(new win.Event('resize'));
      root.append(first);
      fixture.redecorate(first);
      await settled(fixture);
      assert(firstRange.textContent === 'Products 3\u20134 of 6');
      assert(first.querySelector('li') === row && fixture.control.calls === 1);
    });
    for (const layout of [false, true]) {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Related ${layout ? 'combined PDP' : 'standalone'} layout has two desktop cards`, {
        ...carouselOptions,
        layout,
        ...(layout ? {
          blocks: ['product-image-gallery', 'product-information', 'product-actions',
            'product-tabs', 'related-products'],
        } : {}),
      }, async (fixture, win) => {
        await priced(fixture);
        const list = fixture.related.querySelector('ul');
        const rows = cards(fixture);
        const gap = parseFloat(win.getComputedStyle(list).columnGap);
        assert(Math.abs(rows[0].getBoundingClientRect().width * 2 + gap - list.clientWidth) < 2);
        nextButton(fixture).click();
        await settled(fixture);
        assert(rangeText(fixture) === 'Products 3\u20134 of 6');
        assert(win.document.documentElement.scrollWidth
          <= win.document.documentElement.clientWidth);
      });
    }
    if (typeof window.swipePDPCarousel === 'function') {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Related native mobile touch swipe snaps and updates focusability`, carouselOptions, async (fixture, win) => {
        await priced(fixture);
        win.frameElement.style.width = '320px';
        await waitFor(() => rangeText(fixture) === 'Products 1\u20131 of 6');
        assert(!nextButton(fixture).disabled && previousButton(fixture).disabled);
        nextButton(fixture).click();
        await settled(fixture);
        assert(rangeText(fixture) === 'Products 2\u20132 of 6');
        await window.swipePDPCarousel();
        await waitFor(() => !['Products 1\u20131 of 6', 'Products 2\u20132 of 6']
          .includes(rangeText(fixture)));
        await settled(fixture);
        const visible = cards(fixture).filter((row) => !row.inert);
        assert(visible.length === 1 && visible[0].querySelector('a').tabIndex === 0);
        assert(cards(fixture).filter((row) => row.inert)
          .every((row) => row.querySelector('a').tabIndex === -1));
      });
    } else {
      results.skipped.push(`${source}: Related native touch requires swipePDPCarousel.`);
    }
    if (typeof window.pressPDPKey === 'function') {
      // eslint-disable-next-line no-await-in-loop
      await test(`${source}: Related native arrow activation and offscreen links skipped by Tab`, carouselOptions, async (fixture, win) => {
        await priced(fixture);
        nextButton(fixture).focus();
        await window.pressPDPKey('Enter');
        await settled(fixture);
        assert(rangeText(fixture) === 'Products 3\u20134 of 6');
        await window.pressPDPKey('Space');
        await settled(fixture);
        assert(rangeText(fixture) === 'Products 5\u20136 of 6');
        previousButton(fixture).focus();
        await window.pressPDPKey('Space');
        await settled(fixture);
        assert(rangeText(fixture) === 'Products 3\u20134 of 6');
        nextButton(fixture).focus();
        await window.pressPDPKey('Tab');
        assert(win.document.activeElement === cards(fixture)[2].querySelector('a'));
        await window.pressPDPKey('Tab');
        assert(win.document.activeElement === cards(fixture)[3].querySelector('a'));
        const focus = win.getComputedStyle(win.document.activeElement);
        assert(focus.outlineStyle === 'solid' && parseFloat(focus.outlineWidth) >= 3);
      });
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
          assert(win.document.activeElement === fixture.related.querySelector('.related-products-retry'));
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

if (!parameters.has('fixture') && !parameters.has('preview')
  && !parameters.has('variant-preview')) await run();
