const parameters = new URLSearchParams(window.location.search);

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

async function waitFor(condition) {
  const deadline = performance.now() + 4000;
  return new Promise((resolve, reject) => {
    function check() {
      if (condition()) resolve();
      else if (performance.now() > deadline) reject(new Error('Timed out waiting for fixture'));
      else requestAnimationFrame(check);
    }
    check();
  });
}

async function setup(products, options = {}) {
  const control = { calls: 0, mode: options.mode || 'success' };
  window.fetch = async () => {
    control.calls += 1;
    if (control.mode === 'error') throw new Error('Offline');
    if (control.mode === 'http') return { ok: false, status: 503 };
    if (control.mode === 'invalid') return { ok: true, json: async () => ({}) };
    if (control.mode === 'pending') {
      await new Promise((resolve) => { control.finish = resolve; });
    }
    return { ok: true, json: async () => structuredClone(products) };
  };
  const store = await import('../scripts/state/app-state.js');
  const { default: decorate } = await import('../blocks/product-listing/product-listing.js');
  const context = await import('../scripts/utils/product-discovery-context.js');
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
  const block = options.noListing ? null : mount(options.currency);
  return {
    block,
    store,
    control,
    mount,
    decorate,
    context,
    mountFilter,
    redecorateFilter,
    mountComparison,
    redecorateComparison,
  };
}

const products = [
  {
    id: 'alpha',
    name: 'Alpha Laptop',
    brand: 'Acme',
    category: 'Computers',
    price: 1200,
    rating: 4.5,
    description: 'Portable workstation',
    availability: true,
    image: '/favicon.ico',
  },
  {
    id: 'beta',
    name: 'Beta Display',
    brand: 'Acme',
    category: 'Displays',
    price: 300,
    rating: 5,
    description: 'Desktop screen',
    availability: false,
  },
  {
    id: 'gamma', name: 'Gamma Accessory', price: 0, rating: 0,
  },
  { id: 'delta', name: 'Delta Device', image: '/missing-product-image.png' },
];

async function fixture(records = products, options = {}) {
  const frame = node('iframe');
  frame.title = 'Isolated Product Listing test';
  frame.style.cssText = 'position:fixed;left:-10000px;width:1100px;height:800px';
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  frame.src = `${window.location.pathname}?fixture`;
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
  ['keyed heading and description render above cards without affecting listing behavior', async (use) => {
    const result = await ready(await use());
    const block = authorFields(result, [
      ['Currency', 'INR'], ['Heading', 'Featured Products'],
      ['Description', 'Explore our collection of products'], ['Products per page', '1'],
    ]);
    const authored = block.querySelector('.product-listing-authored');
    equal([...authored.children].map((child) => child.tagName), ['H2', 'P']);
    const heading = authored.querySelector('h2');
    const description = authored.querySelector('p');
    equal(heading.textContent, 'Featured Products');
    equal(description.textContent, 'Explore our collection of products');
    assert(block.firstElementChild === authored);
    equal(block.querySelector('.product-listing-name').tagName, 'H3');
    block.querySelector('[data-action="next"]').click();
    equal(ids(block), ['beta']);
    equal(
      block.querySelector('.product-listing-price').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(300),
    );
    block.querySelector('input').click();
    result.store.applyFilters({ searchQuery: 'acme' });
    equal(ids(block), ['beta']);
    change(block.querySelector('select'), 'price-desc');
    equal(ids(block), ['alpha']);
    equal(result.store.getState().comparisonIds, ['beta']);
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
    equal(view.getComputedStyle(heading).fontSize, '20px');
    equal(view.getComputedStyle(heading).color, 'rgb(33, 9, 61)');
    equal(view.getComputedStyle(description).color, 'rgb(74, 50, 100)');
    await [1280, 768, 320].reduce(async (previous, width) => {
      await previous;
      result.frame.style.width = `${width}px`;
      await new Promise((resolve) => {
        view.requestAnimationFrame(() => view.requestAnimationFrame(resolve));
      });
      assert(heading.getBoundingClientRect().bottom <= description.getBoundingClientRect().top);
      const toolbar = block.querySelector('.product-listing-toolbar');
      assert(description.getBoundingClientRect().bottom < toolbar.getBoundingClientRect().top);
      const doc = result.frame.contentDocument;
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
    }, Promise.resolve());
  }],
  ['default pages show three products with range, numbered and boundary controls', async (use) => {
    const { block, control } = await ready(await use(products, { pageSize: null }));
    equal(ids(block), ['gamma', 'beta', 'alpha']);
    equal(block.querySelector('.product-listing-count').textContent, '1-3 of 4 products');
    const navigation = () => block.querySelector('.product-listing-pagination');
    equal(navigation().getAttribute('aria-label'), 'Product pages');
    assert(navigation().querySelector('[data-action="previous"]').disabled);
    equal(navigation().querySelector('[aria-current="page"]').dataset.page, '1');
    const next = navigation().querySelector('[data-action="next"]');
    next.focus();
    next.click();
    equal(ids(block), ['delta']);
    equal(block.querySelector('.product-listing-count').textContent, '4-4 of 4 products');
    assert(navigation().querySelector('[data-action="next"]').disabled);
    equal(block.ownerDocument.activeElement.getAttribute('aria-current'), 'page');
    navigation().querySelector('[data-action="previous"]').click();
    equal(ids(block), ['gamma', 'beta', 'alpha']);
    navigation().querySelector('[data-action="page"][data-page="2"]').click();
    equal(ids(block), ['delta']);
    equal(control.calls, 1);
  }],
  ['page size configuration validates positive integers and last matching row wins', async (use) => {
    const result = await ready(await use(products, { pageSize: 2 }));
    equal(ids(result.block), ['gamma', 'beta']);
    [0, -2, 1.5, '2x', '', 'Infinity', '9007199254740992'].forEach((value) => {
      equal(ids(result.mount(undefined, undefined, value)), ['gamma', 'beta', 'alpha']);
    });
    equal(ids(result.mount(undefined, undefined, 1)), ['gamma']);
    equal(ids(result.mount(undefined, undefined, 10)).length, 4);
    const block = result.block.ownerDocument.createElement('div');
    block.className = 'product-listing';
    [2, 1].forEach((value) => {
      const row = node('div');
      row.append(node('div', 'Products per page'), node('div', String(value)));
      block.append(row);
    });
    result.block.after(block);
    result.decorate(block);
    equal(ids(block), ['gamma']);
    assert(!block.querySelector('.product-listing-authored').textContent.trim());
  }],
  ['all filter criteria and sorting reset pages while comparison changes do not', async (use) => {
    const result = await ready(await use(products, { pageSize: 1 }));
    const { block, store, control } = result;
    const goToSecond = () => {
      block.querySelector('[data-action="next"]').click();
      equal(block.querySelector('[aria-current="page"]').dataset.page, '2');
    };
    [
      { searchQuery: 'a' }, { selectedCategories: ['Computers', 'Displays'] },
      { selectedBrands: ['Acme'] }, { minPrice: 0 }, { maxPrice: 2000 },
    ].forEach((filters) => {
      store.clearFilters();
      goToSecond();
      store.applyFilters(filters);
      equal(block.querySelector('[aria-current="page"]').dataset.page, '1');
    });
    store.clearFilters();
    goToSecond();
    store.setSort('name-asc');
    equal(ids(block), ['alpha']);
    goToSecond();
    store.setComparisonSelected('alpha', true);
    equal(block.querySelector('[aria-current="page"]').dataset.page, '2');
    store.applyFilters({ searchQuery: 'no matches' });
    equal(ids(block), []);
    assert(block.querySelector('.product-listing-pagination').hidden);
    equal(block.querySelector('.product-listing-count').textContent, '0 of 0 products');
    store.clearFilters();
    equal(ids(block), ['alpha']);
    assert(block.querySelector('[data-product-id="alpha"] input').checked);
    equal(control.calls, 1);
  }],
  ['page state is instance local and selections survive paging and repeat decoration', async (use) => {
    const result = await ready(await use(products, { pageSize: 1 }));
    const second = result.mount();
    const firstCheckbox = result.block.querySelector('input');
    firstCheckbox.click();
    result.block.querySelector('[data-action="next"]').click();
    equal(ids(result.block), ['beta']);
    equal(ids(second), ['gamma']);
    result.decorate(result.block);
    equal(ids(result.block), ['beta']);
    result.block.querySelector('[data-action="previous"]').click();
    assert(result.block.querySelector('input') === firstCheckbox);
    assert(firstCheckbox.checked && second.querySelector('input').checked);
    equal(result.store.getState().comparisonIds, ['gamma']);
    result.block.querySelector('[data-action="next"]').click();
    result.block.querySelector('input').click();
    result.block.querySelector('[data-action="next"]').click();
    result.block.querySelector('input').click();
    result.block.querySelector('[data-action="next"]').click();
    assert(result.block.querySelector('input').disabled);
    second.querySelector('input').click();
    assert(!result.block.querySelector('input').disabled);
    equal(result.store.getState().comparisonIds, ['beta', 'alpha']);
    equal(result.control.calls, 1);
  }],
  ['large catalogues use bounded page controls and one scrollable row on mobile', async (use) => {
    const catalogue = Array.from({ length: 60 }, (unused, index) => ({
      id: `item-${index}`, name: `Product ${index}`, price: index,
    }));
    const { block, frame } = await ready(await use(catalogue, { pageSize: null }));
    const navigation = block.querySelector('.product-listing-pagination');
    navigation.querySelector('[data-page="20"]').click();
    equal(ids(block), ['item-57', 'item-58', 'item-59']);
    assert(navigation.querySelectorAll('button').length <= 9);
    equal(navigation.querySelector('[aria-current="page"]').getAttribute('aria-label'), 'Page 20');
    await [1280, 768, 320].reduce(async (previous, width) => {
      await previous;
      frame.style.width = `${width}px`;
      await new Promise((resolve) => {
        frame.contentWindow.requestAnimationFrame(() => {
          frame.contentWindow.requestAnimationFrame(resolve);
        });
      });
      block.querySelectorAll('.product-listing-views button').forEach((button) => {
        button.click();
        const cards = [...block.querySelectorAll('.product-listing-item')];
        const { top } = cards[0].getBoundingClientRect();
        cards.forEach((card) => {
          assert(Math.abs(card.getBoundingClientRect().top - top) < 1);
        });
      });
      const doc = frame.contentDocument;
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
      const list = block.querySelector('.product-listing-products');
      equal(list.tabIndex, 0);
      if (width === 320) assert(list.scrollWidth > list.clientWidth);
    }, Promise.resolve());
  }],
  ['discovery blocks share accessible purple tokens and responsive layouts', async (use) => {
    const result = await ready(await use());
    const filter = await result.mountFilter({ Layout: 'sidebar' });
    const comparison = await result.mountComparison();
    result.store.setComparisonSelected('alpha', true);
    result.store.setComparisonSelected('beta', true);
    const doc = result.block.ownerDocument;
    const view = result.frame.contentWindow;
    const style = (element) => view.getComputedStyle(element);
    [result.block, filter, comparison].forEach((block) => {
      equal(style(block).color, 'rgb(33, 9, 61)');
      equal(style(block).fontSize, '14px');
      equal(style(block.querySelector('h2')).fontSize, '20px');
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
        view.requestAnimationFrame(() => view.requestAnimationFrame(resolve));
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
    equal(ids(block), ['gamma', 'beta', 'alpha', 'delta']);
    assert(block.querySelector('.product-listing-authored h2').textContent === 'Featured products');
    assert(block.querySelector('.product-listing-authored p').textContent.includes('authored'));
    const alpha = block.querySelector('[data-product-id="alpha"]');
    ['Alpha Laptop', 'Acme', 'Computers', '1,200', '4.5', 'Portable workstation', 'In stock']
      .forEach((text) => assert(alpha.textContent.includes(text), text));
    assert(block.querySelector('[data-product-id="beta"]').textContent.includes('Out of stock'));
    assert(block.querySelector('[data-product-id="gamma"]').textContent.includes('0 out of 5'));
    assert(block.querySelector('[data-product-id="delta"]').textContent.includes('Price unavailable'));
  }],
  ['all five sort controls update shared state and listing', async (use) => {
    const { block, store, control } = await ready(await use());
    const cases = [
      ['price-asc', ['gamma', 'beta', 'alpha', 'delta']],
      ['price-desc', ['alpha', 'beta', 'gamma', 'delta']],
      ['name-asc', ['alpha', 'beta', 'delta', 'gamma']],
      ['name-desc', ['gamma', 'delta', 'beta', 'alpha']],
      ['rating-desc', ['beta', 'alpha', 'gamma', 'delta']],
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
    store.applyFilters({ searchQuery: 'acme', selectedCategories: ['Computers'], maxPrice: 1200 });
    equal(ids(block), ['alpha']);
    store.clearFilters();
    store.setSort('name-desc');
    equal(ids(block), ['gamma', 'delta', 'beta', 'alpha']);
    equal(block.querySelector('select').value, 'name-desc');
    equal(control.calls, 1);
  }],
  ['comparison limits allow deselection and synchronize two blocks', async (use) => {
    const result = await ready(await use());
    const second = result.mount('EUR');
    const check = (block, id) => block.querySelector(`[data-product-id="${id}"] input`);
    ['alpha', 'beta', 'gamma'].forEach((id) => check(result.block, id).click());
    equal(result.store.getState().comparisonIds, ['alpha', 'beta', 'gamma']);
    assert(check(result.block, 'delta').disabled);
    assert(check(second, 'delta').disabled);
    assert(check(second, 'alpha').checked && !check(second, 'alpha').disabled);
    check(result.block, 'delta').click();
    equal(result.store.getState().comparisonIds.length, 3);
    check(second, 'alpha').click();
    assert(!check(result.block, 'alpha').checked && !check(result.block, 'delta').disabled);
    result.store.applyFilters({ searchQuery: 'no matches' });
    equal(result.store.getState().comparisonIds, ['beta', 'gamma']);
    equal(result.control.calls, 1);
  }],
  ['currency is authored per block without conversion', async (use) => {
    const result = await ready(await use());
    [undefined, 'INR', 'usd', 'EUR', 'not-a-currency'].forEach((currency) => {
      const block = currency === undefined ? result.block : result.mount(currency);
      const options = ['INR', 'usd', 'EUR'].includes(currency)
        ? { style: 'currency', currency: currency.toUpperCase() } : {};
      const text = block.querySelector('[data-product-id="alpha"] .product-listing-price');
      equal(text.textContent, new Intl.NumberFormat('en', options).format(1200));
      equal(block.querySelectorAll('.product-listing-authored > div').length, 1);
    });
    equal(result.store.getState().products[0].price, 1200);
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
    assert(result.block.querySelector('[role="status"]').textContent.includes('match your filters'));
    equal(ids(result.block), []);
  }],
  ['missing and broken images have fallbacks and valid images have alt text', async (use) => {
    const { block } = await ready(await use());
    const valid = block.querySelector('[data-product-id="alpha"] img');
    equal(valid.alt, 'Alpha Laptop');
    valid.loading = 'eager';
    const missing = block.querySelector('[data-product-id="delta"]');
    missing.querySelector('img').loading = 'eager';
    await waitFor(() => valid.complete && valid.naturalWidth > 0);
    await waitFor(() => !missing.querySelector('img'));
    assert(!missing.querySelector('.product-listing-image-fallback').hidden);
    assert(block.querySelector('[data-product-id="gamma"] .product-listing-image-fallback'));
  }],
  ['relative image URLs resolve against the catalogue and text stays inert', async (use) => {
    const { block } = await ready(await use([{
      id: 'safe',
      name: '<img src=x onerror=alert(1)>',
      image: './photo.png',
      description: '<script>danger()</script>',
    }]));
    const image = block.querySelector('img');
    assert(image.src.endsWith('/data/photo.png'));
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
    equal(
      result.block.querySelector('[data-product-id="alpha"] .product-listing-price').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1200),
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
    equal(ids(block).length, 3);
    equal(result.control.calls, 1);
  }],
];

async function runTests() {
  const results = document.getElementById('test-results');
  const summary = { passed: 0, failed: 0, failures: [] };
  await tests.reduce(async (previous, [name, run]) => {
    await previous;
    const frames = [];
    const use = async (...args) => {
      const result = await fixture(...args);
      frames.push(result.frame);
      return result;
    };
    const result = node('li');
    try {
      await run(use);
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
