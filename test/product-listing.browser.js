import { buildProductUrl } from '../scripts/utils/product-navigation.js';

const parameters = new URLSearchParams(window.location.search);
const source = parameters.get('source') || 'local';
const alpha = source === 'dummyjson' ? '1' : 'alpha';
const beta = source === 'dummyjson' ? '2' : 'beta';
const gamma = source === 'dummyjson' ? '3' : 'gamma';
const delta = source === 'dummyjson' ? '4' : 'delta';

function itemId(index) {
  return source === 'dummyjson' ? String(index + 1) : `item-${index}`;
}

function node(tag, text) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  return result;
}

function assert(condition, message = 'Assertion failed') {
  if (!condition) throw new Error(message);
}

function equal(actual, expected) {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
  );
}

async function waitFor(condition, message = 'Timed out waiting for fixture') {
  const deadline = performance.now() + 4000;
  return new Promise((resolve, reject) => {
    function check() {
      if (condition()) resolve();
      else if (performance.now() > deadline) {
        reject(new Error(typeof message === 'function' ? message() : message));
      } else setTimeout(check, 0);
    }
    check();
  });
}

function stockFor(availability) {
  if (typeof availability !== 'boolean') return undefined;
  return availability ? 5 : 0;
}

async function setup(products, options = {}) {
  const metadataValues = options.metadataValues === undefined ? [source] : options.metadataValues;
  document.head.querySelectorAll('meta[name="custom-meta-key"], meta[name="custom-meta-value"]')
    .forEach((meta) => meta.remove());
  metadataValues.forEach((value) => {
    const key = document.createElement('meta');
    key.name = 'custom-meta-key';
    key.content = 'product-source';
    const meta = document.createElement('meta');
    meta.name = 'custom-meta-value';
    meta.content = value;
    document.head.append(key, meta);
  });
  (options.currencyMetadataValues || []).forEach((value) => {
    const key = document.createElement('meta');
    key.name = 'custom-meta-key';
    key.content = 'default-currency';
    const meta = document.createElement('meta');
    meta.name = 'custom-meta-value';
    meta.content = value;
    document.head.append(key, meta);
  });
  const currencyControl = {
    values: new Map(options.savedCurrency === undefined
      ? [] : [['product-discovery.currency', options.savedCurrency]]),
    failure: options.storageFailure || '',
    calls: [],
    readKeys: [],
  };
  function checkStorage(operation) {
    currencyControl.calls.push(operation);
    if (currencyControl.failure === operation) throw new Error('Storage unavailable');
  }
  const currencyStorage = {
    getItem(key) {
      currencyControl.readKeys.push(key);
      checkStorage('getItem');
      return currencyControl.values.get(key) ?? null;
    },
    setItem(key, value) { checkStorage('setItem'); currencyControl.values.set(key, value); },
    removeItem(key) { checkStorage('removeItem'); currencyControl.values.delete(key); },
  };
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() { checkStorage('access'); return currencyStorage; },
  });
  const selectedSource = metadataValues.length === 0 ? 'local' : metadataValues[0];
  const localUrl = new URL('../data/products.json', import.meta.url);
  const enrichmentUrl = new URL('../data/product-enrichment.json', import.meta.url).href;
  const apiUrl = 'https://dummyjson.com/products?limit=0&skip=0';
  const expectedUrl = selectedSource === 'dummyjson' ? apiUrl : localUrl.href;
  const control = {
    calls: 0,
    enrichmentCalls: 0,
    mode: options.mode || 'success',
    requests: [],
    unexpected: [],
    expectedUrl,
    rateCalls: 0,
    rateMode: options.rateMode || 'success',
    configurationCalls: 0,
    currency: options.homeCurrency ?? options.currency ?? 'USD',
    configurationMode: options.configurationMode || 'success',
  };
  const apiProducts = products.map((product) => ({
    id: Number(product.id),
    title: product.name,
    brand: product.brand,
    category: product.category,
    description: product.description,
    price: product.price,
    rating: product.rating,
    stock: product.stock ?? stockFor(product.availability),
    thumbnail: product.image?.trim() ? new URL(product.image, localUrl).href : undefined,
    sku: product.specifications?.SKU,
    warrantyInformation: product.specifications?.Warranty,
    shippingInformation: product.specifications?.Shipping,
    returnPolicy: product.specifications?.['Return policy'],
    minimumOrderQuantity: product.specifications?.['Minimum order quantity'] === undefined
      ? undefined : Number(product.specifications['Minimum order quantity']),
  }));
  window.fetch = async (input) => {
    const url = new URL(input, window.location.href).href;
    if (new URL(url).pathname === '/v1/customer/auth/session') {
      return new Response(JSON.stringify({ code: 'INVALID_SESSION' }), {
        status: 401, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === new URL('/index.plain.html', window.location.href).href) {
      control.configurationCalls += 1;
      if (control.configurationMode === 'error') throw new Error('Configuration unavailable');
      const row = `<div><div>Currency</div><div>${control.currency}</div></div>`;
      return {
        ok: true,
        headers: new Headers({ 'content-type': 'text/html', 'cache-control': 'max-age=3600' }),
        text: async () => options.homeMarkup ?? `<div class="product-listing">${row}</div>`,
      };
    }
    if (url === enrichmentUrl && selectedSource === 'dummyjson') {
      control.enrichmentCalls += 1;
      assert(control.enrichmentCalls === 1, 'Only one enrichment read per fixture');
      return { ok: true, json: async () => ({ local: {}, dummyjson: {} }) };
    }
    if (new URL(url).hostname === 'api.frankfurter.dev') {
      control.rateCalls += 1;
      if (control.rateMode === 'error') throw new Error('Rates unavailable');
      if (control.rateMode === 'pending') {
        await new Promise((resolve) => { control.finishRates = resolve; });
      }
      const date = new Date().toISOString().slice(0, 10);
      return {
        ok: true,
        json: async () => ['INR', 'EUR', 'GBP'].map((quote, index) => ({
          date, base: 'USD', quote, rate: [90, 0.9, 0.75][index],
        })),
      };
    }
    control.calls += 1;
    control.requests.push(url);
    if (url !== expectedUrl) {
      control.unexpected.push(url);
      throw new Error(`Unexpected product endpoint: ${url}`);
    }
    if (control.mode === 'error') throw new Error('Offline');
    if (control.mode === 'http') return { ok: false, status: 503 };
    if (control.mode === 'invalid') return { ok: true, json: async () => ({}) };
    if (control.mode === 'json') {
      return { ok: true, json: async () => { throw new Error('Malformed JSON'); } };
    }
    if (control.mode === 'pending') {
      await new Promise((resolve) => { control.finish = resolve; });
    }
    return {
      ok: true,
      json: async () => structuredClone(selectedSource === 'dummyjson' ? {
        products: apiProducts,
        total: apiProducts.length + (control.mode === 'incomplete' ? 1 : 0),
        skip: 0,
        limit: apiProducts.length,
      } : products),
    };
  };
  const store = await import('../scripts/state/app-state.js');
  const { authState } = await import('../scripts/state/auth-state.js');
  const { default: decorate } = await import('../blocks/product-listing/product-listing.js');
  const context = await import('../scripts/controllers/product-discovery-context.js');
  const fixtureRoot = document.getElementById('fixture');
  fixtureRoot.classList.add('section');
  function appendBlock(block, name) {
    const wrapper = node('div');
    wrapper.className = `${name}-wrapper`;
    wrapper.append(block);
    fixtureRoot.append(wrapper);
  }
  const defaultPageSize = options.pageSize === undefined ? 100 : options.pageSize;
  function mount(currency, group, pageSize = defaultPageSize) {
    const block = node('div');
    block.className = 'product-listing';
    const intro = node('div');
    const cell = node('div');
    const heading = node('h2', 'Featured products');
    const paragraph = node('p', 'An authored introduction.');
    cell.append(heading, paragraph);
    intro.append(cell);
    block.append(intro);
    if (currency !== undefined) {
      const config = node('div');
      config.append(node('div', 'Currency'), node('div', currency));
      block.append(config);
    }
    if (group !== undefined) {
      const config = node('div');
      config.append(node('div', 'Discovery group'), node('div', group));
      block.append(config);
    }
    if (pageSize !== null) {
      const config = node('div');
      config.append(node('div', 'Products per page'), node('div', String(pageSize)));
      block.append(config);
    }
    appendBlock(block, 'product-listing');
    decorate(block);
    return block;
  }
  async function mountFilter(config = {}) {
    const { default: decorateFilter } = await import('../blocks/advanced-search-filter/advanced-search-filter.js');
    const block = node('div');
    block.className = 'advanced-search-filter';
    const intro = node('div');
    const cell = node('div');
    cell.append(node('h2', 'Find products'), node('p', 'An authored filter introduction.'));
    intro.append(cell);
    block.append(intro);
    Object.entries(config).forEach(([key, value]) => {
      const row = node('div');
      row.append(node('div', key), node('div', value));
      block.append(row);
    });
    appendBlock(block, 'advanced-search-filter');
    decorateFilter(block);
    return block;
  }
  async function redecorateFilter(block) {
    const { default: decorateFilter } = await import('../blocks/advanced-search-filter/advanced-search-filter.js');
    decorateFilter(block);
  }
  async function mountComparison(config = {}) {
    const { default: decorateComparison } = await import('../blocks/product-comparison/product-comparison.js');
    const block = node('div');
    block.className = 'product-comparison';
    const intro = node('div');
    const cell = node('div');
    cell.append(node('h2', 'Compare products'), node('p', 'An authored comparison introduction.'));
    intro.append(cell);
    block.append(intro);
    Object.entries(config).forEach(([key, value]) => {
      const row = node('div');
      row.append(node('div', key), node('div', value));
      block.append(row);
    });
    appendBlock(block, 'product-comparison');
    decorateComparison(block);
    return block;
  }
  async function redecorateComparison(block) {
    const { default: decorateComparison } = await import('../blocks/product-comparison/product-comparison.js');
    decorateComparison(block);
  }
  async function mountCart({ shell = false } = {}) {
    const errors = [];
    window.addEventListener('unhandledrejection', (event) => {
      errors.push(event.reason?.message ?? String(event.reason));
    });
    window.history.replaceState({}, '', source === 'local' ? '/local/cart' : '/cart');
    const { loadCSS } = await import('../scripts/aem.js');
    await loadCSS(new URL('../blocks/shopping-cart/shopping-cart.css', import.meta.url).href);
    const { default: decorateCart } = await import('../blocks/shopping-cart/shopping-cart.js');
    const cart = node('div');
    cart.className = 'shopping-cart';
    appendBlock(cart, 'shopping-cart');
    decorateCart(cart);
    await store.refreshProducts();
    let header;
    let summary;
    if (shell) {
      const { initializeAuthentication } = await import('../scripts/controllers/auth-controller.js');
      await initializeAuthentication(document);
      document.body.append(fixtureRoot, node('footer'));
      const { fetch } = window;
      window.fetch = (input, ...args) => {
        const path = new URL(input, window.location.href).pathname;
        if (path === '/nav.plain.html') {
          return Promise.resolve(new Response('<div><p>TechStore</p></div><div></div><div></div>'));
        }
        if (path === '/footer.plain.html') {
          return Promise.resolve(new Response('<div><p>TechStore</p></div>'));
        }
        if (path === '/icons/cart.svg') {
          return Promise.resolve(new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
        }
        return fetch(input, ...args);
      };
      header = node('header');
      document.body.prepend(header);
      await import('../blocks/header/header.js');
      await waitFor(
        () => header.querySelector('.nav-cart-count')
          && authState.getSnapshot().status === 'anonymous',
        'The EDS Header did not initialize',
      );
      const { default: decorateSummary } = await import('../blocks/order-summary/order-summary.js');
      summary = node('div');
      summary.className = 'order-summary';
      appendBlock(summary, 'order-summary');
      decorateSummary(summary);
    }
    await waitFor(() => store.getState().catalogueRefresh.status === 'ready');
    return {
      cart,
      header,
      summary,
      errors,
      redecorateCart: () => decorateCart(cart),
      async redecorateSummary() {
        const { default: decorateSummary } = await import('../blocks/order-summary/order-summary.js');
        decorateSummary(summary);
      },
    };
  }
  async function mountShipping(presentation) {
    const { fetch } = window;
    window.fetch = (input, ...args) => {
      if (new URL(input, window.location.href).pathname === '/test/fixtures/shipping-da-presentation.json') {
        return Promise.resolve(new Response(JSON.stringify(presentation)));
      }
      return fetch(input, ...args);
    };
    const { default: decorateShipping } = await import('../blocks/shipping-method/shipping-method.js');
    const shipping = node('div');
    shipping.className = 'shipping-method';
    [
      ['Heading', 'Shipping Method'], ['Description', 'Choose delivery'],
      ['Schema version', '1'], ['Methods', '/test/fixtures/shipping-da-presentation.json'],
    ].forEach(([key, value]) => {
      const row = node('div');
      const cell = node('div');
      if (key === 'Methods') {
        const link = node('a', 'Methods');
        link.href = value;
        cell.append(link);
      } else cell.textContent = value;
      row.append(node('div', key), cell);
      shipping.append(row);
    });
    appendBlock(shipping, 'shipping-method');
    decorateShipping(shipping);
    await waitFor(() => shipping.dataset.shippingStatus === 'ready');
    return { shipping, redecorate: () => decorateShipping(shipping) };
  }
  async function mountHeader() {
    const { default: decorateHeader } = await import('../blocks/header/header.js');
    const header = node('header');
    document.body.prepend(header);
    await decorateHeader(header);
    return { header, redecorate: () => decorateHeader(header) };
  }
  async function mountRecommendation(values) {
    const { default: decorateRecommendation } = await import('../blocks/ai-product-recommendation/ai-product-recommendation.js');
    const recommendation = node('div');
    recommendation.className = 'ai-product-recommendation';
    values.forEach((value) => {
      const row = node('div');
      row.append(node('div', value));
      recommendation.append(row);
    });
    appendBlock(recommendation, 'ai-product-recommendation');
    decorateRecommendation(recommendation);
    return recommendation;
  }
  const block = options.noListing ? null : mount(options.currency);
  async function waitForPrices() {
    await waitFor(() => {
      const prices = fixtureRoot.querySelectorAll('.product-listing-price, .product-comparison-price');
      return [...prices].every((price) => !price.textContent.includes('Loading price...'));
    });
  }
  return {
    block,
    store,
    events: await import('../scripts/events/application-events.js'),
    subscribeDiscoveryView: (await import('../scripts/controllers/discovery-subscriptions.js')).default,
    subscribeCommerceView: (await import('../scripts/controllers/commerce-subscriptions.js')).default,
    orderContext: (await import('../scripts/controllers/order-context.js')).default,
    authState,
    control,
    currencyControl,
    waitForPrices,
    waitFor,
    mount,
    decorate,
    context,
    mountFilter,
    redecorateFilter,
    mountComparison,
    redecorateComparison,
    mountCart,
    mountShipping,
    mountHeader,
    mountRecommendation,
  };
}

const products = [
  {
    id: alpha,
    name: 'Alpha Laptop',
    brand: 'Acme',
    category: 'Computers',
    price: 1200,
    rating: 4.5,
    description: 'Portable workstation',
    availability: true,
    image: '/icons/search.svg',
  },
  {
    id: beta,
    name: 'Beta Display',
    brand: 'Acme',
    category: 'Displays',
    price: 300,
    rating: 5,
    description: 'Desktop screen',
    availability: false,
  },
  {
    id: gamma, name: 'Gamma Accessory', price: 0, rating: 0,
  },
  { id: delta, name: 'Delta Device', image: '/missing-product-image.png' },
];

async function fixture(records = products, options = {}) {
  const frame = node('iframe');
  frame.title = 'Isolated Product Listing test';
  frame.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:800px';
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  frame.src = `${window.location.pathname}?fixture&source=${source}`;
  document.body.append(frame);
  await loaded;
  try {
    const result = await frame.contentWindow.setupListing(records, options);
    return { ...result, frame };
  } catch (error) {
    frame.remove();
    throw error;
  }
}

function ids(block) {
  return [...block.querySelectorAll('.product-listing-item')].map((row) => row.dataset.productId);
}

function change(select, value) {
  select.value = value;
  select.dispatchEvent(new select.ownerDocument.defaultView.Event('change', { bubbles: true }));
}

async function ready(result) {
  await result.store.initialize();
  await result.waitForPrices();
  return result;
}

function authorFields(result, fields) {
  result.block.replaceChildren(...fields.map((values) => {
    const row = node('div');
    values.forEach((value) => row.append(node('div', value)));
    return row;
  }));
  result.decorate(result.block);
  return result.block;
}

const tests = [
  ['Stage 4: compact Grid typography, natural wrapping and aligned controls', async (use) => {
    const records = products.map((product, index) => ({
      ...product,
      name: index === 1 ? 'A professional laptop with a long descriptive product name for work'
        : `Compact model ${index}`,
      description: 'A concise product description.',
      price: index + 1,
      rating: 4.25,
    }));
    const result = await ready(await use(records));
    const win = result.frame.contentWindow;
    const doc = result.frame.contentDocument;
    const style = (element) => win.getComputedStyle(element);
    await [320, 768, 1064, 1065, 1440].reduce(async (previous, width) => {
      await previous;
      result.frame.style.width = `${width}px`;
      await waitFor(() => win.innerWidth === width);
      const cards = [...result.block.querySelectorAll('.product-listing-item')];
      cards.forEach((card) => {
        const title = card.querySelector('.product-listing-name');
        const description = card.querySelector('.product-listing-description');
        equal(style(title).fontSize, '18px');
        equal(style(description).fontSize, '14px');
        equal(style(description).lineHeight, '21px');
        equal(style(card.querySelector('.product-listing-price')).fontSize, '22px');
        equal(style(card.querySelector('.ds-rating')).fontSize, '13px');
        assert(title.scrollHeight <= title.clientHeight + 1, 'Natural title is not clipped');
        const peers = cards.filter((peer) => Math.abs(peer.getBoundingClientRect().top
          - card.getBoundingClientRect().top) < 1);
        [
          '.product-listing-price', '.product-listing-compare', '.product-listing-add',
        ].forEach((selector) => {
          const positions = peers.map((peer) => (
            peer.querySelector(selector).getBoundingClientRect().top
          ));
          assert(
            positions.every((top) => Math.abs(top - positions[0]) < 1),
            `${width}px ${selector} remains aligned`,
          );
        });
      });
      assert(doc.documentElement.scrollWidth <= win.innerWidth, `${width}px overflow`);
    }, Promise.resolve());
    result.block.querySelectorAll('.product-listing-views button')[1].click();
    equal(style(result.block.querySelector('.product-listing-name')).fontSize, '16px');
    equal(style(result.block.querySelector('.product-listing-price')).fontSize, '16px');
    equal(style(result.block.querySelector('.ds-rating')).fontSize, '13px');
  }],
  ['shared button variants preserve metrics, selected, disabled and busy states', async (use) => {
    const result = await ready(await use());
    const doc = result.frame.contentDocument;
    const win = result.frame.contentWindow;
    const classes = ['ds-button', 'ds-button ds-button-primary', 'ds-button ds-button-secondary',
      'ds-button ds-button-outline', 'ds-button ds-button-quiet',
      'ds-button ds-button-icon', 'ds-button ds-button-command'];
    const buttons = classes.map((className) => {
      const button = doc.createElement('button');
      button.className = className;
      button.textContent = 'Action';
      doc.body.append(button);
      return button;
    });
    buttons.forEach((button, index) => {
      const style = win.getComputedStyle(button);
      equal(style.fontSize, '14px');
      equal(style.fontWeight, '500');
      equal(style.borderRadius, '6px');
      equal(style.borderTopWidth, '1px');
      equal(style.gap, '8px');
      assert(button.getBoundingClientRect().height >= (index === 6 ? 48 : 44));
      equal(style.paddingTop, index === 5 ? '0px' : '8px');
    });
    equal(win.getComputedStyle(buttons[1]).backgroundColor, 'rgb(133, 0, 223)');
    equal(win.getComputedStyle(buttons[2]).backgroundColor, 'rgb(19, 19, 19)');
    equal(win.getComputedStyle(buttons[3]).borderTopColor, 'rgb(133, 0, 223)');
    equal(win.getComputedStyle(buttons[4]).backgroundColor, 'rgba(0, 0, 0, 0)');
    equal(buttons[5].getBoundingClientRect().width, 44);
    buttons[1].setAttribute('aria-pressed', 'true');
    equal(win.getComputedStyle(buttons[1]).backgroundColor, 'rgb(100, 0, 188)');
    buttons[1].setAttribute('aria-busy', 'true');
    equal(win.getComputedStyle(buttons[1]).cursor, 'progress');
    equal(win.getComputedStyle(buttons[1]).opacity, '0.6');
    buttons[1].removeAttribute('aria-busy');
    buttons[1].disabled = true;
    equal(win.getComputedStyle(buttons[1]).cursor, 'not-allowed');
    equal(win.getComputedStyle(buttons[1]).backgroundColor, 'rgb(236, 211, 255)');
    buttons[4].setAttribute('aria-disabled', 'true');
    equal(win.getComputedStyle(buttons[4]).cursor, 'not-allowed');
    if (window.pressFilterKey) {
      buttons[2].focus();
      await window.pressFilterKey('Tab');
      assert(doc.activeElement === buttons[3]);
      equal(win.getComputedStyle(buttons[3]).outlineWidth, '3px');
      await window.pressFilterKey('Shift+Tab');
      assert(doc.activeElement === buttons[2]);
    }
    buttons.forEach((button) => button.remove());
  }],
  ['native sort wrapper reserves desktop arrow spacing and preserves mobile hit area', async (use) => {
    const result = await ready(await use());
    await result.mountFilter({ Layout: 'Sidebar' });
    const win = result.frame.contentWindow;
    const select = result.block.querySelector('select');
    const wrapper = select.parentElement;
    equal(wrapper.className, 'product-listing-sort-control');
    equal(select.getAttribute('aria-label'), 'Sort products');
    equal(select.options.length, 5);
    equal(result.block.querySelectorAll('select').length, 1);
    await [450, 900, 1064, 1065, 1280, 375, 768].reduce(async (previous, width) => {
      await previous;
      result.frame.style.width = `${width}px`;
      await new Promise((resolve) => {
        win.requestAnimationFrame(() => win.requestAnimationFrame(resolve));
      });
      const style = win.getComputedStyle(select);
      if (width >= 1065) {
        equal(style.appearance, 'none');
        equal(style.paddingRight, '36px');
        equal(style.borderRadius, '6px');
        equal(win.getComputedStyle(wrapper, '::after').pointerEvents, 'none');
        assert(select.getBoundingClientRect().height >= 44);
      } else {
        equal(win.getComputedStyle(wrapper).display, 'contents');
        const label = select.closest('.product-listing-sort').getBoundingClientRect();
        const bounds = select.getBoundingClientRect();
        assert(Math.abs(bounds.width - label.width) <= 1);
        assert(Math.abs(bounds.height - label.height) <= 1);
      }
      change(select, 'name-desc');
      equal(result.store.getState().sort, 'name-desc');
    }, Promise.resolve());
  }],
  ['product headings use generated ordinary links without intercepting comparison', async (use) => {
    const records = source === 'local'
      ? [{ ...products[0], id: '001 &/+' }, ...products.slice(1)] : products;
    const result = await ready(await use(records));
    const rows = [...result.block.querySelectorAll('.product-listing-item')];
    rows.forEach((row) => {
      const link = row.querySelector('.product-listing-name a');
      equal(link.getAttribute('href'), buildProductUrl(row.dataset.productId, result.store.getProductSourceSelection().source));
      equal(link.getAttribute('target'), null);
      equal(link.getAttribute('onclick'), null);
      assert(!link.contains(row.querySelector('input[type="checkbox"]')));
    });
    const link = rows[0].querySelector('a');
    link.focus();
    result.store.setSort('name-desc');
    assert(link.ownerDocument.activeElement === link);
    let unprevented = false;
    const inspect = (event) => {
      if (event.target !== link) return;
      unprevented = !event.defaultPrevented;
      event.preventDefault();
    };
    link.ownerDocument.addEventListener('click', inspect);
    link.click();
    link.ownerDocument.removeEventListener('click', inspect);
    assert(unprevented);
    equal(result.store.getState().comparisonIds, []);
  }],
  ['saved currency wins over DA.live default and changes only shared currency state', async (use) => {
    const result = await use(products, {
      noListing: true, savedCurrency: 'INR', currencyMetadataValues: ['EUR'],
    });
    equal(result.store.getState().selectedCurrency, 'USD');
    equal(result.currencyControl.calls, []);
    await ready(result);
    equal(result.store.getState().selectedCurrency, 'INR');
    const before = result.store.getState();
    const changed = result.store.setCurrency('GBP');
    Object.keys(before).filter((key) => key !== 'selectedCurrency').forEach((key) => {
      assert(changed[key] === before[key]);
    });
    equal(result.currencyControl.values.get('product-discovery.currency'), 'GBP');
    const calls = [...result.currencyControl.calls];
    let invalid;
    try { result.store.setCurrency('JPY'); } catch (error) { invalid = error; }
    equal(invalid.code, 'INVALID_DATA');
    assert(result.store.getState() === changed);
    equal(result.currencyControl.calls, calls);
    equal(result.store.clearCurrencyPreference().selectedCurrency, 'EUR');
    assert(!result.currencyControl.values.has('product-discovery.currency'));
    equal(result.control.calls, 1);
  }],
  ['default currency uses exact positional metadata and rejects invalid or duplicate values',
    async (use) => {
      await [
        [['GBP'], 'eur', 'GBP'], [[], undefined, 'USD'], [[''], undefined, 'USD'],
        [[' EUR '], undefined, 'USD'], [['eur'], undefined, 'USD'],
        [['JPY'], undefined, 'USD'], [['EUR', 'EUR'], undefined, 'USD'],
      ].reduce(async (previous, [currencyMetadataValues, savedCurrency, expected]) => {
        await previous;
        const result = await ready(await use(products, {
          noListing: true, currencyMetadataValues, savedCurrency,
        }));
        equal(result.store.getState().selectedCurrency, expected);
        equal(result.control.calls, 1);
      }, Promise.resolve());
    }],
  ['currency changes before and during initialization survive failed persistence', async (use) => {
    const result = await use(products, {
      noListing: true,
      mode: 'pending',
      savedCurrency: 'INR',
      currencyMetadataValues: ['EUR'],
      storageFailure: 'setItem',
    });
    equal(result.store.setCurrency('GBP').selectedCurrency, 'GBP');
    equal(result.control.calls, 0);
    const request = result.store.initialize();
    equal(result.store.getState().selectedCurrency, 'GBP');
    equal(result.store.setCurrency('USD').selectedCurrency, 'USD');
    result.currencyControl.failure = 'removeItem';
    equal(result.store.clearCurrencyPreference().selectedCurrency, 'EUR');
    equal(result.currencyControl.values.get('product-discovery.currency'), 'INR');
    result.control.finish();
    equal((await request).selectedCurrency, 'EUR');
    equal((await result.store.initialize()).selectedCurrency, 'EUR');
    equal(result.store.getState().error, null);
    equal(result.currencyControl.readKeys, [
      `product-discovery.commerce.v3.${source}`,
      `product-discovery.commerce.v2.${source}`, `product-discovery.commerce.v1.${source}`,
    ]);
    equal(result.control.calls, 1);
  }],
  ['storage getter and read failures do not become product-loading errors', async (use) => {
    await ['access', 'getItem'].reduce(async (previous, storageFailure) => {
      await previous;
      const result = await ready(await use(products, {
        noListing: true, savedCurrency: 'INR', currencyMetadataValues: ['EUR'], storageFailure,
      }));
      equal(result.store.getState().selectedCurrency, 'EUR');
      equal(result.store.setCurrency('GBP').selectedCurrency, 'GBP');
      equal(result.store.getState().status, 'ready');
      equal(result.store.getState().error, null);
      equal(result.control.calls, 1);
    }, Promise.resolve());
  }],
  ['missing metadata selects normalized local products even in an API test runner', async (use) => {
    const result = await ready(await use(products, { metadataValues: [] }));
    equal(result.control.requests, [new URL('../data/products.json', import.meta.url).href]);
    const { products: catalogue } = result.store.getState();
    assert(catalogue.every((product) => product.sourceCurrency === 'USD'));
    assert(Object.isFrozen(catalogue) && Object.isFrozen(catalogue[0]));
    result.store.applyFilters({ searchQuery: 'Acme' });
    await Promise.resolve();
    result.mount();
    equal(result.store.getState().products, catalogue);
    equal(result.control.calls, 1);
  }],
  ['invalid metadata stays locked after correction and creates no product requests', async (use) => {
    await [[''], [' '], ['Local'], ['dummyjson '], ['unknown'], ['local', 'dummyjson']]
      .reduce(async (previous, metadataValues) => {
        await previous;
        const result = await use(products, { metadataValues });
        await waitFor(() => result.store.getState().status === 'error');
        equal(result.store.getState().error.code, 'INVALID_DATA');
        equal(result.control.calls, 0);
        assert(!result.block.querySelector('.product-listing-retry').hidden);
        const key = result.frame.contentDocument.createElement('meta');
        key.name = 'custom-meta-key';
        key.content = 'product-source';
        const meta = result.frame.contentDocument.createElement('meta');
        meta.name = 'custom-meta-value';
        meta.content = 'dummyjson';
        result.frame.contentDocument.head
          .querySelectorAll('meta[name="custom-meta-key"], meta[name="custom-meta-value"]')
          .forEach((element) => element.remove());
        result.frame.contentDocument.head.append(key, meta);
        result.block.querySelector('.product-listing-retry').click();
        const error = await result.store.initialize().catch((failure) => failure);
        equal(error.code, 'INVALID_DATA');
        equal(result.store.getState().status, 'error');
        equal(result.control.calls, 0);
      }, Promise.resolve());
  }],
  ['JSON and incomplete API failures retry only the selected source', async (use) => {
    const modes = source === 'dummyjson' ? ['json', 'incomplete'] : ['json'];
    await modes.reduce(async (previous, mode) => {
      await previous;
      const result = await use(products, { mode });
      await waitFor(() => result.store.getState().status === 'error');
      equal(result.store.getState().error.code, mode === 'json' ? 'INVALID_JSON' : 'INVALID_DATA');
      equal(result.control.calls, 1);
      result.control.mode = 'success';
      result.block.querySelector('.product-listing-retry').click();
      await ready(result);
      equal(ids(result.block).length, 4);
      equal(result.control.calls, 2);
      equal(result.control.requests, [result.control.expectedUrl, result.control.expectedUrl]);
    }, Promise.resolve());
  }],
  ['keyed heading and description render above cards without affecting listing behavior', async (use) => {
    const result = await ready(await use(products, { homeCurrency: 'INR' }));
    const block = authorFields(result, [
      ['Currency', 'INR'], ['Heading', 'Featured Products'],
      ['Description', 'Explore our collection of products'], ['Products per page', '1'],
    ]);
    await result.waitForPrices();
    const authored = block.querySelector('.product-listing-authored');
    equal([...authored.children].map((child) => child.tagName), ['H2', 'P']);
    const heading = authored.querySelector('h2');
    const description = authored.querySelector('p');
    equal(heading.textContent, 'Featured Products');
    equal(description.textContent, 'Explore our collection of products');
    assert(block.firstElementChild === authored);
    equal(block.querySelector('.product-listing-name').tagName, 'H3');
    block.querySelector('[data-action="next"]').click();
    equal(ids(block), [beta]);
    equal(
      block.querySelector('.product-listing-price').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(27000),
    );
    block.querySelector('input').click();
    result.store.applyFilters({ searchQuery: 'a', selectedBrands: ['Acme'] });
    await Promise.resolve();
    equal(ids(block), [beta]);
    change(block.querySelector('select'), 'price-desc');
    equal(ids(block), [alpha]);
    equal(result.store.getState().comparisonIds, [beta]);
    result.decorate(block);
    assert(authored.querySelector('h2') === heading && authored.querySelector('p') === description);
    equal(block.querySelectorAll('.product-listing-heading').length, 1);
    equal(result.control.calls, 1);
  }],
  ['missing and blank keyed intro fields have no fallback elements', async (use) => {
    const result = await ready(await use());
    [[], [['Heading', ''], ['Description', '  ']]].forEach((fields) => {
      const block = authorFields(result, fields);
      assert(!block.querySelector('.product-listing-authored').children.length);
    });
    let block = authorFields(result, [['Description', 'Description only']]);
    assert(!block.querySelector('.product-listing-heading'));
    equal(block.querySelector('.product-listing-intro').textContent, 'Description only');
    block = authorFields(result, [['Heading', 'Heading only']]);
    assert(!block.querySelector('.product-listing-intro'));
    equal(block.querySelector('.product-listing-heading').textContent, 'Heading only');
  }],
  ['keyed intro fields use trimmed safe text and last rows win', async (use) => {
    const result = await ready(await use());
    let block = authorFields(result, [
      ['Heading', 'Old heading'], ['  hEaDiNg ', '  <img src=x onerror=alert(1)>  '],
      ['Description', '<script>danger()</script>'], ['Unknown', 'Keep this row'],
      ['Heading', 'Malformed row', 'Extra cell'],
    ]);
    equal(
      block.querySelector('.product-listing-heading').textContent,
      '<img src=x onerror=alert(1)>',
    );
    equal(block.querySelector('.product-listing-intro').textContent, '<script>danger()</script>');
    assert(!block.querySelector('.product-listing-authored img, .product-listing-authored script'));
    equal(block.querySelectorAll('.product-listing-authored > div').length, 2);
    block = authorFields(result, [['Heading', 'First'], ['Heading', '  ']]);
    assert(!block.querySelector('.product-listing-heading'));
  }],
  ['keyed intro text uses shared purple tokens and wraps on narrow screens', async (use) => {
    const result = await ready(await use());
    const block = authorFields(result, [
      ['Heading', 'LongHeading'.repeat(30)], ['Description', 'LongDescription'.repeat(30)],
    ]);
    const heading = block.querySelector('.product-listing-heading');
    const description = block.querySelector('.product-listing-intro');
    const view = result.frame.contentWindow;
    equal(view.getComputedStyle(heading).fontSize, '24px');
    equal(view.getComputedStyle(heading).color, 'rgb(33, 9, 61)');
    equal(view.getComputedStyle(description).color, 'rgb(74, 50, 100)');
    await [1280, 768, 320].reduce(async (previous, width) => {
      await previous;
      result.frame.style.width = `${width}px`;
      await new Promise((resolve) => {
        view.setTimeout(resolve, 30);
      });
      assert(heading.getBoundingClientRect().bottom <= description.getBoundingClientRect().top);
      const toolbar = block.querySelector('.product-listing-toolbar');
      assert(description.getBoundingClientRect().bottom < toolbar.getBoundingClientRect().top);
      const doc = result.frame.contentDocument;
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
    }, Promise.resolve());
  }],
  ['default pages show six products with range, numbered and boundary controls', async (use) => {
    const catalogue = Array.from({ length: 13 }, (unused, index) => ({
      id: itemId(index), name: `Product ${index}`, price: index,
    }));
    const { block, control } = await ready(await use(catalogue, { pageSize: null }));
    equal(ids(block), catalogue.slice(0, 6).map((product) => product.id));
    equal(block.querySelector('.product-listing-count').textContent, '1-6 of 13 products');
    const navigation = () => block.querySelector('.product-listing-pagination');
    equal(navigation().getAttribute('aria-label'), 'Product pages');
    assert(navigation().querySelector('[data-action="previous"]').disabled);
    equal(navigation().querySelector('[aria-current="page"]').dataset.page, '1');
    const next = navigation().querySelector('[data-action="next"]');
    next.focus();
    next.click();
    equal(ids(block), catalogue.slice(6, 12).map((product) => product.id));
    equal(block.querySelector('.product-listing-count').textContent, '7-12 of 13 products');
    assert(!navigation().querySelector('[data-action="next"]').disabled);
    navigation().querySelector('[data-action="next"]').click();
    equal(ids(block), [itemId(12)]);
    equal(block.querySelector('.product-listing-count').textContent, '13-13 of 13 products');
    assert(navigation().querySelector('[data-action="next"]').disabled);
    equal(block.ownerDocument.activeElement.getAttribute('aria-current'), 'page');
    navigation().querySelector('[data-action="previous"]').click();
    equal(ids(block), catalogue.slice(6, 12).map((product) => product.id));
    navigation().querySelector('[data-action="previous"]').click();
    equal(ids(block), catalogue.slice(0, 6).map((product) => product.id));
    navigation().querySelector('[data-action="page"][data-page="2"]').click();
    equal(ids(block), catalogue.slice(6, 12).map((product) => product.id));
    equal(control.calls, 1);
  }],
  ['page size configuration validates positive integers and last matching row wins', async (use) => {
    const catalogue = Array.from({ length: 13 }, (unused, index) => ({
      id: itemId(index), name: `Product ${index}`, price: index,
    }));
    const result = await ready(await use(catalogue, { pageSize: 2 }));
    equal(ids(result.block), [itemId(0), itemId(1)]);
    [0, -2, 1.5, '2x', '', 'Infinity', '9007199254740992'].forEach((value) => {
      equal(
        ids(result.mount(undefined, undefined, value)),
        catalogue.slice(0, 6).map((product) => product.id),
      );
    });
    equal(ids(result.mount(undefined, undefined, 1)), [itemId(0)]);
    equal(ids(result.mount(undefined, undefined, 10)).length, 10);
    const block = result.block.ownerDocument.createElement('div');
    block.className = 'product-listing';
    [2, 1].forEach((value) => {
      const row = node('div');
      row.append(node('div', 'Products per page'), node('div', String(value)));
      block.append(row);
    });
    result.block.after(block);
    result.decorate(block);
    equal(ids(block), [itemId(0)]);
    assert(!block.querySelector('.product-listing-authored').textContent.trim());
  }],
  ['all filter criteria and sorting reset pages while comparison changes do not', async (use) => {
    const result = await ready(await use(products, { pageSize: 1 }));
    const { block, store, control } = result;
    const goToSecond = () => {
      block.querySelector('[data-action="next"]').click();
      equal(block.querySelector('[aria-current="page"]').dataset.page, '2');
    };
    await [
      { searchQuery: 'a' }, { selectedCategories: ['Computers', 'Displays'] },
      { selectedBrands: ['Acme'] }, { minPrice: 0 }, { maxPrice: 2000 },
    ].reduce(async (previous, filters) => {
      await previous;
      store.clearFilters();
      await Promise.resolve();
      goToSecond();
      store.applyFilters(filters);
      await Promise.resolve();
      equal(block.querySelector('[aria-current="page"]').dataset.page, '1');
    }, Promise.resolve());
    store.clearFilters();
    await Promise.resolve();
    goToSecond();
    store.setSort('name-asc');
    equal(ids(block), [alpha]);
    goToSecond();
    store.setComparisonSelected(alpha, true);
    equal(block.querySelector('[aria-current="page"]').dataset.page, '2');
    store.applyFilters({ searchQuery: 'no matches' });
    await Promise.resolve();
    equal(ids(block), []);
    assert(block.querySelector('.product-listing-pagination').hidden);
    equal(block.querySelector('.product-listing-count').textContent, '0 of 0 products');
    store.clearFilters();
    await Promise.resolve();
    equal(ids(block), [alpha]);
    assert(block.querySelector(`[data-product-id="${alpha}"] input`).checked);
    equal(control.calls, 1);
  }],
  ['page state is instance local and selections survive paging and repeat decoration', async (use) => {
    const result = await ready(await use(products, { pageSize: 1 }));
    const second = result.mount();
    const firstCheckbox = result.block.querySelector('input');
    firstCheckbox.click();
    result.block.querySelector('[data-action="next"]').click();
    equal(ids(result.block), [beta]);
    equal(ids(second), [gamma]);
    result.decorate(result.block);
    equal(ids(result.block), [beta]);
    result.block.querySelector('[data-action="previous"]').click();
    assert(result.block.querySelector('input') === firstCheckbox);
    assert(firstCheckbox.checked && second.querySelector('input').checked);
    equal(result.store.getState().comparisonIds, [gamma]);
    result.block.querySelector('[data-action="next"]').click();
    result.block.querySelector('input').click();
    result.block.querySelector('[data-action="next"]').click();
    result.block.querySelector('input').click();
    result.block.querySelector('[data-action="next"]').click();
    assert(result.block.querySelector('input').disabled);
    second.querySelector('input').click();
    assert(!result.block.querySelector('input').disabled);
    equal(result.store.getState().comparisonIds, [beta, alpha]);
    equal(result.control.calls, 1);
  }],
  ['large catalogues retain bounded six-item pagination', async (use) => {
    const catalogue = Array.from({ length: 60 }, (unused, index) => ({
      id: itemId(index), name: `Product ${index}`, price: index,
    }));
    const { block, control } = await ready(await use(catalogue, { pageSize: null }));
    const navigation = block.querySelector('.product-listing-pagination');
    navigation.querySelector('[data-page="10"]').click();
    equal(ids(block), catalogue.slice(54).map((product) => product.id));
    assert(navigation.querySelectorAll('button').length <= 9);
    equal(navigation.querySelector('[aria-current="page"]').getAttribute('aria-label'), 'Page 10');
    equal(block.querySelector('.product-listing-count').textContent, '55-60 of 60 products');
    equal(control.calls, 1);
  }],
  ['six cards use explicit responsive rows without overflow with and without a sidebar', async (use) => {
    const catalogue = Array.from({ length: 13 }, (unused, index) => ({
      ...products[0],
      id: itemId(index),
      name: `Long product name ${index}`,
      price: index,
      description: 'LongDescription'.repeat(12),
      image: '/icons/search.svg',
    }));
    await [false, true].reduce(async (previousPair, paired) => {
      await previousPair;
      const result = await ready(await use(catalogue, { pageSize: null }));
      if (paired) await result.mountFilter({ Layout: 'Sidebar' });
      const { block, frame } = result;
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      let cards = [...block.querySelectorAll('.product-listing-item')];
      equal(cards.length, 6);
      await waitFor(() => cards.every((card) => card.querySelector('img').naturalWidth > 0));
      await [320, 449, 450, 768, 900, 1064, 1065, 1280].reduce(async (previous, width) => {
        await previous;
        frame.style.width = `${width}px`;
        await new Promise((resolve) => { win.setTimeout(resolve, 30); });
        cards = [...block.querySelectorAll('.product-listing-item')];
        block.querySelectorAll('.product-listing-views button').forEach((button) => {
          button.click();
          let columns = width < 900 ? 1 : 2;
          if (block.dataset.view === 'grid') {
            columns = width < 450 ? 1 : 2;
            if (width >= 1065) columns = 3;
          }
          const list = block.querySelector('.product-listing-products');
          const bounds = list.getBoundingClientRect();
          const style = win.getComputedStyle(list);
          equal(style.gridAutoFlow, 'row');
          equal(style.gridTemplateColumns.split(' ').length, columns);
          assert(!['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX));
          assert(list.scrollWidth <= list.clientWidth);
          assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
          const rowCount = new Set(cards.map((card) => card.getBoundingClientRect().top)).size;
          equal(rowCount, Math.ceil(cards.length / columns));
          cards.forEach((card, index) => {
            const rect = card.getBoundingClientRect();
            const rowStart = cards[Math.floor(index / columns) * columns].getBoundingClientRect();
            assert(Math.abs(rect.top - rowStart.top) < 1);
            if (index % columns) assert(rect.left > cards[index - 1].getBoundingClientRect().right);
            if (index >= columns) {
              assert(rect.top > cards[index - columns].getBoundingClientRect().bottom);
            }
            assert(rect.left >= bounds.left && rect.right <= bounds.right + 1);
            assert(card.scrollWidth <= card.clientWidth);
            assert(!['hidden', 'clip'].includes(win.getComputedStyle(card).overflowX));
            if (columns === 1) assert(Math.abs(rect.width - (list.clientWidth - 8)) < 1);
            const media = card.querySelector('.product-listing-media');
            const image = media.querySelector('img');
            equal(win.getComputedStyle(image).objectFit, 'contain');
            assert(image.naturalWidth > 0 && image.naturalHeight > 0);
            const ratio = block.dataset.view === 'list' ? 1 : 4 / 3;
            assert(Math.abs(media.clientWidth / media.clientHeight - ratio) < 0.02);
            const content = card.querySelector('.product-listing-content');
            assert(content.scrollWidth <= content.clientWidth);
            const nameStyle = win.getComputedStyle(card.querySelector('.product-listing-name'));
            const priceStyle = win.getComputedStyle(card.querySelector('.product-listing-price'));
            if (block.dataset.view === 'list') {
              assert(media.getBoundingClientRect().right < content.getBoundingClientRect().left);
              assert(media.clientWidth >= 63 && media.clientWidth <= 96);
              equal(win.getComputedStyle(media).backgroundColor, 'rgb(248, 248, 248)');
              equal(nameStyle.fontSize, '16px');
              equal(nameStyle.fontWeight, '500');
              equal(priceStyle.fontSize, '16px');
              equal(priceStyle.fontWeight, '700');
              equal(win.getComputedStyle(content).gap, width < 450 ? '2px' : '4px');
              equal(win.getComputedStyle(card).paddingTop, width < 450 ? '8px' : '12px');
              const description = card.querySelector('.product-listing-description');
              equal(win.getComputedStyle(description).fontSize, '13px');
              ['meta', 'rating', 'availability', 'compare'].forEach((field) => {
                const control = card.querySelector(`.product-listing-${field}`);
                equal(win.getComputedStyle(control).fontSize, '12px');
              });
              const compare = card.querySelector('.product-listing-compare');
              equal(win.getComputedStyle(compare).gap, '8px');
              assert(compare.getBoundingClientRect().height >= 44);
              equal(card.querySelector('input').getBoundingClientRect().width, 20);
            } else {
              equal(nameStyle.fontSize, '18px');
              equal(nameStyle.fontWeight, '700');
              equal(priceStyle.fontSize, '22px');
              equal(win.getComputedStyle(content).rowGap, '8px');
            }
            equal(card.querySelector('a').getAttribute('href'), buildProductUrl(catalogue[index].id, source));
          });
          const bottom = Math.max(...cards.map((card) => card.getBoundingClientRect().bottom));
          if (width >= 1065) {
            assert(block.querySelector('.product-listing-pagination').getBoundingClientRect().top > bottom);
          } else assert(block.querySelector('.product-listing-pagination').hidden);
          equal(list.tabIndex, 0);
          equal(ids(block), catalogue.slice(0, width < 1065 ? 8 : 6)
            .map((product) => product.id));
        });
      }, Promise.resolve());
      equal(result.control.calls, 1);
    }, Promise.resolve());
  }],
  ['six-item filtered pages preserve selection, view and currency with partial final pages', async (use) => {
    const catalogue = Array.from({ length: 13 }, (unused, index) => ({
      id: itemId(index),
      name: `Product ${index}`,
      price: index + 1,
      category: index < 7 ? 'Subset' : 'Other',
    }));
    const result = await ready(await use(catalogue, { pageSize: null }));
    const { block, store } = result;
    const navigation = block.querySelector('.product-listing-pagination');
    await [0, 1, 5, 6, 7, 12, 13].reduce(async (previous, count) => {
      await previous;
      store.applyFilters({ maxPrice: count });
      await Promise.resolve();
      equal(ids(block).length, Math.min(count, 6));
      equal(navigation.hidden, count <= 6);
      if (count > 6) assert(navigation.querySelector(`[data-action="page"][data-page="${Math.ceil(count / 6)}"]`));
    }, Promise.resolve());
    store.clearFilters();
    await Promise.resolve();
    const firstCheckbox = block.querySelector('input');
    firstCheckbox.click();
    navigation.querySelector('[data-action="next"]').click();
    block.querySelectorAll('.product-listing-views button')[1].click();
    equal(navigation.querySelector('[aria-current="page"]').dataset.page, '2');
    equal(ids(block), catalogue.slice(6, 12).map((product) => product.id));
    block.querySelector('input').click();
    store.setCurrency('GBP');
    await result.waitForPrices();
    equal(navigation.querySelector('[aria-current="page"]').dataset.page, '2');
    equal(store.getState().comparisonIds, [itemId(0), itemId(6)]);
    store.applyFilters({ selectedCategories: ['Subset'] });
    await Promise.resolve();
    equal(block.querySelector('.product-listing-count').textContent, '1-6 of 7 products');
    assert(block.querySelector('input') === firstCheckbox && firstCheckbox.checked);
    navigation.querySelector('[data-action="next"]').click();
    equal(ids(block), [itemId(6)]);
    equal(block.querySelector('.product-listing-count').textContent, '7-7 of 7 products');
    store.applyFilters({ maxPrice: 6 });
    await Promise.resolve();
    equal(block.querySelector('.product-listing-count').textContent, '1-6 of 6 products');
    assert(navigation.hidden);
    store.clearFilters();
    await Promise.resolve();
    navigation.querySelector('[data-action="page"][data-page="3"]').click();
    equal(ids(block), [itemId(12)]);
    store.setSort('price-desc');
    equal(ids(block), catalogue.slice(7).reverse().map((product) => product.id));
    equal(navigation.querySelector('[aria-current="page"]').dataset.page, '1');
    equal(block.dataset.view, 'list');
    equal(store.getState().selectedCurrency, 'GBP');
    equal(store.getState().comparisonIds, [itemId(0), itemId(6)]);
    block.querySelectorAll('.product-listing-views button')[0].click();
    equal(ids(block), catalogue.slice(7).reverse().map((product) => product.id));
    equal(store.getState().comparisonIds, [itemId(0), itemId(6)]);
    equal(result.control.calls, 1);
  }],
  ['discovery blocks share accessible purple tokens and responsive layouts', async (use) => {
    const result = await ready(await use());
    const filter = await result.mountFilter({ Layout: 'sidebar' });
    const comparison = await result.mountComparison();
    result.store.setComparisonSelected(alpha, true);
    result.store.setComparisonSelected(beta, true);
    const doc = result.block.ownerDocument;
    const view = result.frame.contentWindow;
    const style = (element) => view.getComputedStyle(element);
    [result.block, filter, comparison].forEach((block) => {
      equal(style(block).color, 'rgb(33, 9, 61)');
      equal(style(block).fontSize, '14px');
      equal(style(block.querySelector('h2')).fontSize, '24px');
      equal(style(block.querySelector('h2')).fontFamily, style(block).fontFamily);
      equal(style(block).getPropertyValue('--product-accent').trim(), '#8500df');
    });
    const selected = result.block.querySelector('button[aria-pressed="true"]');
    equal(style(selected).backgroundColor, 'rgb(133, 0, 223)');
    equal(style(selected).color, 'rgb(255, 255, 255)');
    const search = filter.querySelector('input[type="search"]');
    equal(style(search).borderTopColor, 'rgb(153, 80, 214)');
    equal(style(search).borderRadius, '6px');
    equal(style(search).minHeight, '44px');
    assert(search.getBoundingClientRect().height >= 43.5, 'Search control is shorter than 44px');
    const remove = comparison.querySelector('button');
    equal(style(remove).color, 'rgb(133, 0, 223)');
    equal(style(remove).borderRadius, '6px');
    const luminance = (color) => color.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const ratio = (first, second) => (Math.max(luminance(first), luminance(second)) + 0.05)
      / (Math.min(luminance(first), luminance(second)) + 0.05);
    const rgb = (color) => color.match(/\d+/g).map(Number);
    assert(ratio(rgb(style(selected).color), rgb(style(selected).backgroundColor)) >= 4.5);
    assert(ratio(rgb(style(search).borderTopColor), [255, 255, 255]) >= 3);
    [[33, 9, 61], [74, 50, 100], [133, 0, 223], [147, 54, 44]].forEach((foreground) => {
      assert(ratio(foreground, [255, 255, 255]) >= 4.5);
      assert(ratio(foreground, [236, 211, 255]) >= 4.5);
    });
    await [1280, 768, 320].reduce(async (previous, width) => {
      await previous;
      result.frame.style.width = `${width}px`;
      await new Promise((resolve) => {
        view.setTimeout(resolve, 30);
      });
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
      [result.block, filter, comparison].forEach((block) => {
        const bounds = block.getBoundingClientRect();
        assert(bounds.left >= 0 && bounds.right <= doc.documentElement.clientWidth);
      });
    }, Promise.resolve());
    doc.documentElement.style.setProperty('--product-accent', '#6400bc');
    equal(style(selected).backgroundColor, 'rgb(100, 0, 188)');
  }],
  ['passive comparison consumers inherit listing currency without requiring a filter', async (use) => {
    const result = await ready(await use(products, { currency: 'EUR' }));
    const doc = result.block.ownerDocument;
    const comparisons = [doc.createElement('div'), doc.createElement('div')];
    result.block.parentElement.after(...comparisons);
    const snapshots = [];
    comparisons.forEach((block, index) => result.context.registerDiscovery(block, {
      role: 'comparison', onContext: (snapshot) => { snapshots[index] = snapshot; },
    }));
    snapshots.forEach((snapshot) => {
      equal(snapshot.listingFormatter.resolvedOptions().currency, 'EUR');
      equal(snapshot.listingWarning, '');
      assert(snapshot.formatter === null && !snapshot.sidebar && !snapshot.warning);
    });
    const second = result.mount('USD');
    snapshots.forEach((snapshot) => {
      assert(snapshot.listingFormatter === null && snapshot.listingWarning);
      equal(snapshot.warning, '');
    });
    second.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    equal(snapshots[0].listingFormatter.resolvedOptions().currency, 'EUR');
    result.block.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert(snapshots[0].listingFormatter === null);
    result.mount('invalid-currency');
    assert(!snapshots[0].listingFormatter.resolvedOptions().currency);
  }],
  ['currency pairing works before or after listing registration and clears on removal', async (use) => {
    const result = await ready(await use(products, { currency: 'EUR' }));
    const filter = result.block.ownerDocument.createElement('div');
    result.block.after(filter);
    let latest;
    result.context.registerDiscovery(filter, {
      role: 'filter', onContext: (snapshot) => { latest = snapshot; },
    });
    equal(latest.formatter.resolvedOptions().currency, 'EUR');
    result.block.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert(latest.formatter === null, 'Removed listing left stale currency');
    result.mount('USD');
    equal(latest.formatter.resolvedOptions().currency, 'USD');
  }],
  ['fresh authored content republishes currency without stale registrations', async (use) => {
    const result = await ready(await use(products, { currency: 'EUR' }));
    const filter = result.block.ownerDocument.createElement('div');
    result.block.after(filter);
    let latest;
    result.context.registerDiscovery(filter, {
      role: 'filter', onContext: (snapshot) => { latest = snapshot; },
    });
    const row = result.block.ownerDocument.createElement('div');
    ['Currency', 'INR'].forEach((text) => {
      const cell = result.block.ownerDocument.createElement('div');
      cell.textContent = text;
      row.append(cell);
    });
    result.block.replaceChildren(row);
    result.decorate(result.block);
    equal(latest.formatter.resolvedOptions().currency, 'INR');
    equal(result.block.querySelectorAll('.product-listing-toolbar').length, 1);
  }],
  ['context detects duplicates and an old disposer cannot clear a replacement', async (use) => {
    const result = await ready(await use());
    const doc = result.block.ownerDocument;
    const first = doc.createElement('div');
    const second = doc.createElement('div');
    const filter = doc.createElement('div');
    result.block.after(first, second, filter);
    let latest;
    result.context.registerDiscovery(filter, {
      role: 'filter', group: 'test', onContext: (snapshot) => { latest = snapshot; },
    });
    const old = result.context.registerDiscovery(first, {
      role: 'listing', group: 'test', formatter: result.context.createPriceFormatter('USD'),
    });
    result.context.registerDiscovery(first, {
      role: 'listing', group: 'test', formatter: result.context.createPriceFormatter('EUR'),
    });
    old();
    equal(latest.formatter.resolvedOptions().currency, 'EUR');
    const dispose = result.context.registerDiscovery(second, {
      role: 'listing', group: 'test', formatter: result.context.createPriceFormatter('INR'),
    });
    assert(latest.warning && latest.formatter === null);
    dispose();
    equal(latest.formatter.resolvedOptions().currency, 'EUR');
  }],
  ['renders product information and preserves authored nodes', async (use) => {
    const { block } = await ready(await use());
    equal(ids(block), [gamma, beta, alpha, delta]);
    assert(block.querySelector('.product-listing-authored h2').textContent === 'Featured products');
    assert(block.querySelector('.product-listing-authored p').textContent.includes('authored'));
    const alphaRow = block.querySelector(`[data-product-id="${alpha}"]`);
    ['Alpha Laptop', 'Acme', 'Computers', '1,200', '4.5', 'Portable workstation', 'In stock']
      .forEach((text) => assert(alphaRow.textContent.includes(text), text));
    assert(block.querySelector(`[data-product-id="${beta}"]`).textContent.includes('Out of stock'));
    equal(block.querySelector(`[data-product-id="${gamma}"] .ds-rating`).getAttribute('aria-label'), 'Rating: 0 out of 5');
    assert(block.querySelector(`[data-product-id="${delta}"]`).textContent.includes('Price unavailable'));
  }],
  ['all five sort controls update shared state and listing', async (use) => {
    const { block, store, control } = await ready(await use());
    const cases = [
      ['price-asc', [gamma, beta, alpha, delta]],
      ['price-desc', [alpha, beta, gamma, delta]],
      ['name-asc', [alpha, beta, delta, gamma]],
      ['name-desc', [gamma, delta, beta, alpha]],
      ['rating-desc', [beta, alpha, gamma, delta]],
    ];
    cases.forEach(([sort, expected]) => {
      change(block.querySelector('select'), sort);
      equal(store.getState().sort, sort);
      equal(ids(block), expected);
    });
    equal(control.calls, 1);
  }],
  ['external filters and sorting update the listing without fetching', async (use) => {
    const { block, store, control } = await ready(await use());
    store.applyFilters({ searchQuery: 'alpha', selectedCategories: ['Computers'], maxPrice: 1200 });
    await Promise.resolve();
    equal(ids(block), [alpha]);
    store.clearFilters();
    await Promise.resolve();
    store.setSort('name-desc');
    equal(ids(block), [gamma, delta, beta, alpha]);
    equal(block.querySelector('select').value, 'name-desc');
    equal(control.calls, 1);
  }],
  ['comparison limits allow deselection and synchronize two blocks', async (use) => {
    const result = await ready(await use());
    const second = result.mount('EUR');
    const check = (block, id) => block.querySelector(`[data-product-id="${id}"] input`);
    [alpha, beta, gamma].forEach((id) => check(result.block, id).click());
    equal(result.store.getState().comparisonIds, [alpha, beta, gamma]);
    assert(check(result.block, delta).disabled);
    assert(check(second, delta).disabled);
    assert(check(second, alpha).checked && !check(second, alpha).disabled);
    check(result.block, delta).click();
    equal(result.store.getState().comparisonIds.length, 3);
    check(second, alpha).click();
    assert(!check(result.block, alpha).checked && !check(result.block, delta).disabled);
    result.store.applyFilters({ searchQuery: 'no matches' });
    await Promise.resolve();
    equal(result.store.getState().comparisonIds, [beta, gamma]);
    equal(result.control.calls, 1);
  }],
  ['homepage currency is shared across every authored discovery group', async (use) => {
    const result = await ready(await use(products, { homeCurrency: 'INR' }));
    await [undefined, 'INR', 'usd', 'EUR', 'not-a-currency'].reduce(async (previous, currency) => {
      await previous;
      const block = currency === undefined ? result.block : result.mount(currency, currency);
      await result.waitForPrices();
      const target = 'INR';
      const amount = 108000;
      const text = block.querySelector(`[data-product-id="${alpha}"] .product-listing-price`);
      equal(text.textContent, new Intl.NumberFormat('en', { style: 'currency', currency: target }).format(amount));
      equal(block.querySelectorAll('.product-listing-authored > div').length, 1);
    }, Promise.resolve());
    equal(result.store.getState().products[0].price, 1200);
  }],
  ['visitor currency changes cannot override shared homepage prices or canonical USD filters',
    async (use) => {
      const result = await ready(await use(products, { currency: 'EUR' }));
      const sourceProducts = result.store.getState().products;
      const comparison = await result.mountComparison();
      const filter = await result.mountFilter();
      result.store.setComparisonSelected(alpha, true);
      await ['USD', 'INR', 'EUR', 'GBP'].reduce(async (previous, currency) => {
        await previous;
        result.store.setCurrency(currency);
        await result.waitForPrices();
        const price = result.block.querySelector(`[data-product-id="${alpha}"] .product-listing-price`);
        equal(comparison.querySelector('.product-comparison-price').textContent, price.textContent);
        equal(price.textContent, new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080));
        result.store.setSort('price-desc');
        equal(ids(result.block), [alpha, beta, gamma, delta]);
        result.store.applyFilters({ minPrice: 300, maxPrice: 1200 });
        await Promise.resolve();
        equal(ids(result.block), [alpha, beta]);
        assert(filter.textContent.includes('Price range (USD)'));
        assert(filter.querySelector('[data-filter-key="minPrice"]').textContent.includes('$300.00'));
        assert(result.store.getState().products === sourceProducts);
        equal(sourceProducts.find((product) => product.id === alpha).price, 1200);
        result.store.clearFilters();
        await Promise.resolve();
      }, Promise.resolve());
      equal(result.control.calls, 1);
      equal(result.control.rateCalls, 1);
    }],
  ['saved USD and preference clearing cannot override homepage INR',
    async (use) => {
      const result = await ready(await use(products, { currency: 'INR', savedCurrency: 'USD' }));
      const price = () => result.block.querySelector(`[data-product-id="${alpha}"] .product-listing-price`).textContent;
      equal(price(), new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(108000));
      result.store.clearCurrencyPreference();
      await result.waitForPrices();
      equal(price(), new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(108000));
    }],
  ['missing rates clear display prices while canonical USD thresholds remain usable',
    async (use) => {
      const result = await ready(await use(products, {
        savedCurrency: 'INR', homeCurrency: 'INR', rateMode: 'error',
      }));
      const comparison = await result.mountComparison();
      const filter = await result.mountFilter();
      result.store.setComparisonSelected(alpha, true);
      result.store.applyFilters({ minPrice: 300 });
      await result.waitForPrices();
      equal(comparison.querySelector('.product-comparison-price').textContent, 'Price unavailable');
      equal(result.block.querySelector(`[data-product-id="${alpha}"] .product-listing-price`).textContent, 'Price unavailable');
      assert(filter.textContent.includes('Price range (USD)'));
      assert(filter.querySelector('[data-filter-key="minPrice"]').textContent.includes('$300.00'));
      equal(result.store.getState().selectedCurrency, 'INR');
      equal(result.control.rateCalls, 1);
    }],
  ['missing, duplicate, malformed and unsupported homepage currency fail closed', async (use) => {
    const row = '<div><div>Currency</div><div>INR</div></div>';
    await ['', `<div class="product-listing">${row}${row}</div>`,
      '<div class="product-listing"><div><div>Currency</div></div></div>',
      '<div class="product-listing"><div><div>Currency</div><div>JPY</div></div></div>']
      .reduce(async (previous, homeMarkup) => {
        await previous;
        const result = await ready(await use(products, { homeMarkup, savedCurrency: 'USD' }));
        equal(result.context.getDiscoveryPricing(result.block.ownerDocument).getSnapshot().status, 'error');
        equal(result.block.querySelector('.product-listing-price').textContent, 'Price unavailable');
        equal(result.control.configurationCalls, 1);
        equal(result.control.rateCalls, 0);
        equal(result.control.calls, 1);
      }, Promise.resolve());
  }],
  ['grid/list controls preserve local state, focus, and shared selections', async (use) => {
    const result = await ready(await use());
    const second = result.mount();
    const buttons = result.block.querySelectorAll('.product-listing-views button');
    buttons[1].click();
    equal(result.block.dataset.view, 'list');
    equal(second.dataset.view, 'grid');
    equal(buttons[1].getAttribute('aria-pressed'), 'true');
    equal(buttons[0].getAttribute('aria-pressed'), 'false');
    const checkbox = result.block.querySelector('input');
    checkbox.focus();
    checkbox.click();
    assert(result.block.ownerDocument.activeElement === checkbox);
    result.store.setSort('name-desc');
    assert(result.block.ownerDocument.activeElement === checkbox, 'Sort stole checkbox focus');
    equal(result.block.dataset.view, 'list');
  }],
  ['loading is immediate and does not block decoration', async (use) => {
    const result = await use(products, { mode: 'pending' });
    equal(result.store.getState().status, 'loading');
    equal(result.block.getAttribute('aria-busy'), 'true');
    assert(result.block.querySelector('[role="status"]').textContent.includes('Loading'));
    assert(result.block.querySelector('select').disabled);
    result.control.finish();
    await ready(result);
    equal(result.block.getAttribute('aria-busy'), 'false');
    equal(result.control.calls, 1);
  }],
  ['network error supports explicit retry', async (use) => {
    const result = await use(products, { mode: 'error' });
    await waitFor(() => result.store.getState().status === 'error');
    const retry = result.block.querySelector('.product-listing-retry');
    assert(!retry.hidden);
    assert(result.block.querySelector('[role="status"]').textContent.includes('could not be loaded'));
    result.control.mode = 'success';
    retry.click();
    await ready(result);
    equal(ids(result.block).length, 4);
    equal(result.control.calls, 2);
    assert(retry.hidden);
  }],
  ['HTTP and invalid catalogue errors show recovery UI', async (use) => {
    await ['http', 'invalid'].reduce(async (previous, mode) => {
      await previous;
      const result = await use(products, { mode });
      await waitFor(() => result.store.getState().status === 'error');
      assert(!result.block.querySelector('.product-listing-retry').hidden);
      equal(ids(result.block), []);
    }, Promise.resolve());
  }],
  ['empty catalogue differs from no matching products', async (use) => {
    const empty = await ready(await use([]));
    assert(empty.block.querySelector('[role="status"]').textContent.includes('available yet'));
    const result = await ready(await use());
    result.store.applyFilters({ searchQuery: 'not present' });
    await Promise.resolve();
    assert(result.block.querySelector('[role="status"]').textContent.includes('match your filters'));
    equal(ids(result.block), []);
  }],
  ['missing and broken images have fallbacks and valid images have alt text', async (use) => {
    const { block } = await ready(await use());
    const valid = block.querySelector(`[data-product-id="${alpha}"] img`);
    equal(valid.alt, 'Alpha Laptop');
    valid.loading = 'eager';
    const missing = block.querySelector(`[data-product-id="${delta}"]`);
    missing.querySelector('img')?.setAttribute('loading', 'eager');
    await waitFor(() => valid.complete && valid.naturalWidth > 0);
    await waitFor(() => !missing.querySelector('img'));
    assert(!missing.querySelector('.product-listing-image-fallback').hidden);
    assert(block.querySelector(`[data-product-id="${gamma}"] .product-listing-image-fallback`));
  }],
  ['relative image URLs resolve against the catalogue and text stays inert', async (use) => {
    const { block } = await ready(await use([{
      id: source === 'dummyjson' ? '1' : 'safe',
      name: '<img src=x onerror=alert(1)>',
      image: '../icons/store.svg',
      description: '<script>danger()</script>',
    }]));
    const image = block.querySelector('img');
    assert(image.src.endsWith('/icons/store.svg'));
    assert(!block.querySelector('.product-listing-content img, .product-listing-content script'));
    assert(block.textContent.includes('<script>danger()</script>'));
  }],
  ['controls are labeled and result updates are announced', async (use) => {
    const { block } = await ready(await use());
    equal(block.querySelector('select').getAttribute('aria-label'), 'Sort products');
    block.querySelectorAll('input').forEach((input) => {
      assert(input.getAttribute('aria-label').startsWith('Compare '));
      assert(input.closest('label'));
    });
    assert(block.querySelector('ul[aria-label="Products"]'));
    assert(block.querySelector('[role="group"][aria-label="Product display"]'));
    equal(block.querySelector('.product-listing-status').getAttribute('aria-live'), 'polite');
    equal(block.querySelectorAll('.product-listing-name').length, 4);
  }],
  ['removed listings unsubscribe and redecorate without losing currency or content', async (use) => {
    const result = await ready(await use(products, { currency: 'EUR' }));
    const parent = result.block.parentElement;
    const heading = result.block.querySelector('h2');
    result.block.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    result.store.setSort('name-desc');
    equal(result.block.querySelector('select').value, 'price-asc');
    parent.append(result.block);
    result.decorate(result.block);
    equal(result.block.querySelectorAll('.product-listing-toolbar').length, 1);
    assert(result.block.querySelector('h2') === heading, 'Authored heading was replaced');
    equal(result.block.querySelector('select').value, 'name-desc');
    await result.waitForPrices();
    equal(
      result.block.querySelector(`[data-product-id="${alpha}"] .product-listing-price`).textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080),
    );
    equal(result.control.calls, 1);
  }],
  ['empty authored blocks and repeated decoration are safe', async (use) => {
    const result = await ready(await use());
    result.decorate(result.block);
    equal(result.block.querySelectorAll('.product-listing-toolbar').length, 1);
    const block = result.block.ownerDocument.createElement('div');
    block.className = 'product-listing';
    result.block.after(block);
    result.decorate(block);
    equal(ids(block).length, 4);
    equal(result.control.calls, 1);
  }],
];

tests.push(
  ['Cart toast: committed quantity, rapid updates, totals and header count', async (use) => {
    const result = await use([{
      id: alpha, name: 'Alpha Laptop', price: 10, stock: 40, availability: true,
    }]);
    await result.store.initialize();
    result.store.addToCart(alpha, 1);
    const { cart, header, summary } = await result.mountCart({ shell: true });
    const requests = result.control.calls;
    const doc = cart.ownerDocument;
    await waitFor(
      () => !cart.querySelector('.shopping-cart-line-total')
        .textContent.includes('unavailable')
      && summary.querySelector('.order-summary-subtotal').textContent !== '--',
      'Cart and Order Summary prices did not become ready',
    );
    assert(!cart.querySelector('.shopping-cart-feedback'));
    assert(
      cart.querySelector('.shopping-cart-status').hidden,
      `Cart status: ${cart.querySelector('.shopping-cart-status').textContent}`,
    );
    const originalTotal = summary.querySelector('.order-summary-total').textContent;
    const increase = cart.querySelector('.shopping-cart-increase');
    increase.click();
    await waitFor(() => doc.querySelector('.toast-notification:not([hidden])'));
    const toast = doc.querySelector('.toast-notification');
    await waitFor(() => !increase.disabled);
    for (let count = 0; count < 30; count += 1) increase.click();
    await waitFor(() => !increase.disabled);
    equal(result.store.getState().cart[0].quantity, 3);
    equal(doc.querySelectorAll('.toast-notification').length, 1);
    assert(doc.querySelector('.toast-notification') === toast);
    equal(toast.querySelector('p').textContent, 'Alpha Laptop quantity updated to 3.');
    equal(header.querySelector('.nav-cart-count').textContent, '3');
    assert(
      cart.querySelector('.shopping-cart-line-total').textContent.includes('30'),
      'Cart line total did not update immediately',
    );
    assert(
      summary.querySelector('.order-summary-subtotal').textContent.includes('30'),
      'Order Summary subtotal did not update immediately',
    );
    assert(summary.querySelector('.order-summary-total').textContent !== originalTotal);
    cart.querySelector('.shopping-cart-decrease').click();
    await waitFor(() => !increase.disabled);
    equal(toast.querySelector('p').textContent, 'Alpha Laptop quantity updated to 2.');
    const quantity = cart.querySelector('.shopping-cart-quantity');
    quantity.value = '5';
    quantity.dispatchEvent(new result.frame.contentWindow.Event('change', { bubbles: true }));
    await waitFor(() => !increase.disabled);
    equal(result.store.getState().cart[0].quantity, 5);
    equal(toast.querySelector('p').textContent, 'Alpha Laptop quantity updated to 5.');
    equal(header.querySelector('.nav-cart-count').textContent, '5');
    assert(summary.querySelector('.order-summary-subtotal').textContent.includes('50'));
    quantity.value = '41';
    quantity.dispatchEvent(new result.frame.contentWindow.Event('change', { bubbles: true }));
    equal(result.store.getState().cart[0].quantity, 5);
    equal(quantity.getAttribute('aria-invalid'), 'true');
    assert(cart.querySelector('[role="alert"].shopping-cart-quantity-error').textContent);
    equal(toast.querySelector('p').textContent, 'Alpha Laptop quantity updated to 5.');
    toast.querySelector('button').click();
    await waitFor(() => !doc.querySelector('.toast-notification'));
    equal(doc.activeElement, quantity);
    equal(result.control.calls, requests);
  }],
  ['Cart toast: saved actions, neutral removal and PLP reuse', async (use) => {
    const result = await use([{
      id: alpha, name: 'Alpha Laptop', price: 10, stock: 5, availability: true,
    }]);
    await result.store.initialize();
    result.store.addToCart(alpha, 1);
    const { cart, errors } = await result.mountCart();
    const doc = cart.ownerDocument;
    cart.querySelector('.shopping-cart-save').click();
    await waitFor(
      () => doc.querySelector('.toast-notification:not([hidden])'),
      () => `Save toast: ${doc.querySelector('.toast-notification')?.outerHTML}; ${errors}`,
    );
    equal(
      doc.querySelector('.toast-notification p').textContent,
      'Alpha Laptop has been saved for later.',
    );
    cart.querySelector('.shopping-cart-restore').click();
    await waitFor(() => doc.querySelector('.toast-notification:not([hidden])'));
    equal(
      doc.querySelector('.toast-notification p').textContent,
      'Alpha Laptop has been moved back to your cart.',
    );
    cart.querySelector('.shopping-cart-remove').click();
    await waitFor(() => doc.querySelector('.toast-notification:not([hidden])'));
    const removal = doc.querySelector('.toast-notification');
    equal(removal.dataset.type, 'neutral');
    equal(removal.querySelector('p').textContent, 'Alpha Laptop has been removed from your cart.');
    assert(removal.querySelector('[role="status"]'));
    assert(removal.querySelector('button').getBoundingClientRect().left
      > removal.querySelector('svg').getBoundingClientRect().right);
    result.block.querySelector('.product-listing-add').click();
    await waitFor(
      () => doc.querySelector('.toast-notification-action'),
      'PLP View Cart action did not appear',
    );
    equal(doc.querySelectorAll('.toast-notification').length, 1);
    equal(
      doc.querySelector('.toast-notification-action').getAttribute('href'),
      source === 'local' ? '/local/cart' : '/cart',
    );
    equal(doc.querySelector('.toast-notification-action').textContent, 'View Cart');
    const input = cart.querySelector('.shopping-cart-quantity');
    input.value = '2';
    input.dispatchEvent(new result.frame.contentWindow.Event('change', { bubbles: true }));
    await waitFor(() => doc.querySelector('.toast-notification:not([hidden])'));
    const quantityToast = doc.querySelector('.toast-notification');
    equal(quantityToast.dataset.placement, 'top');
    assert(!quantityToast.querySelector('a'));
    result.frame.style.width = '375px';
    await new Promise((resolve) => {
      result.frame.contentWindow.requestAnimationFrame(() => {
        result.frame.contentWindow.requestAnimationFrame(resolve);
      });
    });
    equal(quantityToast.dataset.placement, 'bottom');
    const bounds = quantityToast.getBoundingClientRect();
    assert(bounds.left >= 0 && bounds.right <= doc.documentElement.clientWidth + 1);
    quantityToast.querySelector('button').click();
    await waitFor(
      () => !doc.querySelector('.toast-notification'),
      'Quantity toast did not dismiss manually',
    );
    cart.querySelector('.shopping-cart-save').click();
    await waitFor(
      () => doc.querySelector('.toast-notification:not([hidden])'),
      'Second Save for Later toast did not appear',
    );
    doc.querySelector('.toast-notification button').click();
    await waitFor(() => !doc.querySelector('.toast-notification'));
    const staleRestore = cart.querySelector('.shopping-cart-restore');
    result.store.removeSavedItem(alpha);
    staleRestore.click();
    await waitFor(() => cart.querySelector('.shopping-cart-action-error').textContent);
    assert(!cart.querySelector('.shopping-cart-action-error').hidden);
    equal(doc.querySelector('.toast-notification').dataset.type, 'error');
    equal(result.store.getState().savedForLater.length, 0);
    result.currencyControl.failure = 'setItem';
    result.store.addToCart(alpha, 1);
    assert(!cart.querySelector('.shopping-cart-warning').hidden);
    equal(result.control.calls, 2);
  }],
);

async function runTests() {
  const results = document.getElementById('test-results');
  const summary = { passed: 0, failed: 0, failures: [] };
  const only = parameters.get('only');
  let selected = tests;
  if (only === 'stage4') selected = tests.filter(([name]) => name.startsWith('Stage 4:'));
  if (only === 'cart-toast') selected = tests.filter(([name]) => name.startsWith('Cart toast:'));
  await selected.reduce(async (previous, [name, run]) => {
    await previous;
    const frames = [];
    const controls = [];
    const use = async (...args) => {
      const result = await fixture(...args);
      frames.push(result.frame);
      controls.push(result.control);
      return result;
    };
    const result = node('li');
    try {
      await run(use);
      controls.forEach((control) => {
        equal(control.unexpected, []);
        assert(control.requests.every((url) => url === control.expectedUrl));
      });
      summary.passed += 1;
      result.textContent = `PASS: ${name}`;
    } catch (error) {
      summary.failed += 1;
      summary.failures.push({ name, message: error.message });
      result.textContent = `FAIL: ${name}: ${error.message}`;
    } finally {
      frames.forEach((frame) => frame.remove());
    }
    results.append(result);
  }, Promise.resolve());
  window.testResults = summary;
  document.title = `${summary.passed} passed, ${summary.failed} failed`;
}

if (parameters.has('fixture')) {
  window.setupListing = setup;
} else if (parameters.has('preview') || parameters.has('theme-preview')) {
  document.getElementById('test-results').remove();
  const { default: decorate } = await import('../blocks/product-listing/product-listing.js');
  const block = node('div');
  block.className = 'product-listing';
  document.getElementById('fixture').append(block);
  [
    ['Currency', 'INR'], ['Heading', 'Featured Products'],
    ['Description', 'Explore our collection of products'],
  ].forEach((values) => {
    const row = node('div');
    values.forEach((value) => row.append(node('div', value)));
    block.append(row);
  });
  decorate(block);
  if (parameters.has('theme-preview')) {
    const { default: decorateFilter } = await import('../blocks/advanced-search-filter/advanced-search-filter.js');
    const { default: decorateComparison } = await import('../blocks/product-comparison/product-comparison.js');
    const root = document.getElementById('fixture');
    root.classList.add('section');
    const filter = node('div');
    filter.className = 'advanced-search-filter';
    const row = node('div');
    row.append(node('div', 'Layout'), node('div', 'sidebar'));
    filter.append(row);
    const filterWrapper = node('div');
    filterWrapper.className = 'advanced-search-filter-wrapper';
    filterWrapper.append(filter);
    const listingWrapper = node('div');
    listingWrapper.className = 'product-listing-wrapper';
    listingWrapper.append(block);
    root.append(filterWrapper, listingWrapper);
    decorateFilter(filter);
    const comparison = node('div');
    comparison.className = 'product-comparison';
    root.append(comparison);
    decorateComparison(comparison);
  }
} else {
  await runTests();
}
