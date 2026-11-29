const source = new URLSearchParams(window.location.search).get('source') || 'local';
const one = source === 'dummyjson' ? '1' : 'one';
const two = source === 'dummyjson' ? '2' : 'two';
const three = source === 'dummyjson' ? '3' : 'three';
const four = source === 'dummyjson' ? '4' : 'four';
const five = source === 'dummyjson' ? '5' : 'five';

const records = [
  {
    id: one,
    name: 'Portable Laptop',
    brand: 'Acme',
    category: 'Computers',
    price: 1200,
    rating: 4.5,
    description: 'Travel workstation',
  },
  {
    id: two, name: 'Desk Screen', brand: 'Acme', category: 'Displays', price: 300, rating: 5,
  },
  {
    id: three, name: 'Travel Adapter', brand: 'Other', category: 'Accessories', price: 0,
  },
  { id: four, name: 'Minimal' },
  {
    id: five, name: 'Another Laptop', brand: ' acme ', category: ' computers ', price: 900,
  },
];

function assert(condition, message = 'Assertion failed') {
  if (!condition) throw new Error(message);
}

function equal(actual, expected) {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
  );
}

function input(control, value) {
  control.value = value;
  control.dispatchEvent(new control.ownerDocument.defaultView.Event('input', { bubbles: true }));
}

function searchClock(frame) {
  let now = 0;
  let sequence = 0;
  const timers = new Map();
  frame.contentWindow.setTimeout = (callback, delay) => {
    sequence += 1;
    timers.set(sequence, { callback, at: now + delay });
    return sequence;
  };
  frame.contentWindow.clearTimeout = (timer) => timers.delete(timer);
  return {
    pending: () => timers.size,
    tick: (duration) => {
      now += duration;
      [...timers.entries()].sort((first, second) => first[1].at - second[1].at)
        .forEach(([timer, scheduled]) => {
          if (scheduled.at <= now && timers.delete(timer)) scheduled.callback();
        });
    },
  };
}

function listingIds(block) {
  return [...block.querySelectorAll('.product-listing-item')].map((row) => row.dataset.productId);
}

function selectOption(block, value) {
  const control = [...block.querySelectorAll('input[type="checkbox"]')]
    .find((checkbox) => checkbox.value === value);
  assert(control, `Missing checkbox ${value}`);
  control.click();
}

async function fixture(options = {}) {
  const frame = document.createElement('iframe');
  frame.title = 'Isolated filter integration test';
  frame.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:900px';
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  frame.src = `./product-listing.html?fixture&source=${source}`;
  document.body.append(frame);
  await loaded;
  frame.contentDocument.documentElement.style.scrollbarGutter = 'stable';
  const result = await frame.contentWindow.setupListing(options.records || records, options);
  if (options.filters) result.store.applyFilters(options.filters);
  const unrelated = frame.contentDocument.createElement('div');
  unrelated.className = 'unrelated-content';
  unrelated.textContent = 'Unrelated authored section content';
  frame.contentDocument.getElementById('fixture').append(unrelated);
  const unrelatedParent = unrelated.parentElement;
  const unrelatedWidth = unrelated.getBoundingClientRect().width;
  const filter = await result.mountFilter(options.config);
  const listing = result.block || result.mount(options.currency);
  if (options.mode !== 'pending' && options.mode !== 'error') {
    await result.store.initialize();
    await result.waitForPrices();
  }
  return {
    ...result, block: listing, filter, frame, unrelated, unrelatedParent, unrelatedWidth,
  };
}

const tests = [
  ['filters wait for the shared catalogue without starting another request', async (use) => {
    const result = await use({ mode: 'pending' });
    assert(result.filter.querySelector('input[type="search"]').disabled);
    assert(result.filter.querySelector('.advanced-search-filter-controls').disabled);
    assert(result.filter.querySelector('.advanced-search-filter-status').textContent.includes('Loading'));
    equal(result.control.calls, 1);
    result.control.finish();
    await result.store.initialize();
    assert(!result.filter.querySelector('input[type="search"]').disabled);
    equal(result.control.calls, 1);
  }],
  ['a failed catalogue recovers through the listing retry without independent filter fetching', async (use) => {
    const result = await use({ mode: 'error' });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    equal(result.store.getState().status, 'error');
    equal(result.control.calls, 1);
    assert(result.filter.querySelector('input[type="search"]').disabled);
    assert(result.filter.querySelector('.advanced-search-filter-status').textContent.includes('retry'));
    result.control.mode = 'success';
    const retry = [...result.block.querySelectorAll('button')]
      .find((button) => /retry|try again/i.test(button.textContent));
    assert(retry, 'Listing retry action is missing');
    retry.click();
    await result.store.initialize();
    assert(!result.filter.querySelector('input[type="search"]').disabled);
    equal(result.filter.querySelectorAll('input[type="checkbox"]').length, 5);
    equal(result.control.calls, 2);
  }],
  ['an empty catalogue has no options and leaves the empty-result message to the listing', async (use) => {
    const result = await use({ records: [] });
    equal(result.filter.querySelectorAll('input[type="checkbox"]').length, 0);
    equal(result.filter.querySelectorAll('.advanced-search-filter-options p').length, 2);
    equal(result.filter.querySelector('.advanced-search-filter-status').textContent, '');
    assert(result.block.querySelector('.product-listing-status').textContent.includes('No products'));
  }],
  ['every active criterion is independently removable without changing the others', async (use) => {
    const result = await use();
    result.store.applyFilters({
      searchQuery: 'Acme',
      selectedCategories: ['Computers', 'Displays'],
      selectedBrands: ['Acme', 'Other'],
      minPrice: 0,
      maxPrice: 1200,
    });
    const keys = ['search', 'category:Computers', 'category:Displays', 'brand:Acme',
      'brand:Other', 'minPrice', 'maxPrice'];
    equal(result.filter.querySelectorAll('[data-filter-key]').length, 7);
    keys.forEach((key, index) => {
      const button = [...result.filter.querySelectorAll('[data-filter-key]')]
        .find((control) => control.dataset.filterKey === key);
      button.focus();
      button.click();
      equal(result.filter.querySelectorAll('[data-filter-key]').length, 6 - index);
      assert(!result.filter.contains(button));
      assert(result.filter.contains(result.filter.ownerDocument.activeElement));
    });
    equal(result.store.getState().searchQuery, '');
    equal(result.store.getState().selectedCategories, []);
    equal(result.store.getState().selectedBrands, []);
    equal(result.store.getState().minPrice, null);
    equal(result.store.getState().maxPrice, null);
  }],
  ['author-hidden filters clear existing and later external selections', async (use) => {
    const result = await use({
      config: { 'Visible filters': 'Category' },
      filters: { selectedBrands: ['Other'], minPrice: 200, maxPrice: 300 },
    });
    equal(result.store.getState().selectedBrands, []);
    equal(result.store.getState().minPrice, null);
    equal(result.store.getState().maxPrice, null);
    result.store.applyFilters({ selectedBrands: ['Acme'], minPrice: 0, maxPrice: 1000 });
    equal(result.store.getState().selectedBrands, []);
    equal(result.store.getState().minPrice, null);
    equal(result.store.getState().maxPrice, null);
    equal(result.filter.querySelectorAll('[data-filter-key]').length, 0);
    equal(listingIds(result.block).length, 5);
    const hidden = [...result.filter.querySelectorAll('.advanced-search-filter-group')]
      .filter((group) => group.hidden);
    equal(hidden.length, 2);
    assert(hidden.every((group) => group.disabled));
  }],
  ['collapsing controls preserves selections and active-filter removal', async (use) => {
    const result = await use();
    selectOption(result.filter, 'Computers');
    const panel = result.filter.querySelector('details');
    panel.open = false;
    equal(result.store.getState().selectedCategories, ['Computers']);
    equal(listingIds(result.block), [five, one]);
    result.filter.querySelector('[data-filter-key]').click();
    equal(result.store.getState().selectedCategories, []);
    assert(!panel.open);
  }],
  ['sidebar moves only paired wrappers and restores their positions on removal', async (use) => {
    const result = await use({ config: { Layout: 'Sidebar' } });
    const pair = result.filter.closest('.product-discovery-pair');
    assert(pair && result.block.closest('.product-discovery-pair') === pair);
    equal(pair.children.length, 2);
    equal(pair.firstElementChild.className, 'advanced-search-filter-wrapper');
    assert(result.unrelated.parentElement === result.unrelatedParent);
    equal(result.unrelated.getBoundingClientRect().width, result.unrelatedWidth);
    assert(!pair.contains(result.unrelated));
    result.filter.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert(!result.block.closest('.product-discovery-pair'));
    assert(result.block.parentElement.parentElement === result.unrelatedParent);
    assert(result.unrelated.parentElement === result.unrelatedParent);
  }],
  ['moving a sidebar pair to another section preserves both blocks and their context', async (use) => {
    const result = await use({ config: { Layout: 'Sidebar' }, currency: 'EUR' });
    const pair = result.filter.closest('.product-discovery-pair');
    const section = result.filter.ownerDocument.createElement('div');
    section.className = 'section';
    result.unrelatedParent.after(section);
    section.append(pair);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert(result.filter.isConnected && result.block.isConnected);
    assert(result.filter.closest('.section') === section);
    assert(result.block.closest('.section') === section);
    const movedPair = result.filter.closest('.product-discovery-pair');
    assert(movedPair && movedPair === result.block.closest('.product-discovery-pair'));
    equal(movedPair.children.length, 2);
    result.store.applyFilters({ searchQuery: 'Portable' });
    equal(listingIds(result.block), [one]);
    assert(result.filter.querySelector('.advanced-search-filter-group:last-child legend')
      .textContent.includes('USD'));
    assert(result.unrelated.parentElement === result.unrelatedParent);
    equal(result.control.calls, 1);
  }],
  ['stacked layout and canonical USD thresholds survive listing currency replacement', async (use) => {
    const result = await use({ currency: 'EUR' });
    assert(!result.filter.closest('.product-discovery-pair'));
    result.store.applyFilters({ minPrice: 100 });
    const minimum = () => result.filter.querySelector('[data-filter-key="minPrice"]').textContent;
    assert(minimum().includes(new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(100)));
    result.block.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert(!result.filter.querySelector('.advanced-search-filter-group:last-child legend').textContent.includes('EUR'));
    result.mount('USD');
    await result.waitForPrices();
    assert(minimum().includes(new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(100)));
  }],
  ['duplicate filter registrations warn and disable controls', async (use) => {
    const result = await use();
    const second = await result.mountFilter();
    [result.filter, second].forEach((filter) => {
      assert(filter.querySelector('.advanced-search-filter-status').textContent.includes('Discovery group'));
      assert(filter.querySelector('.advanced-search-filter-controls').disabled);
      assert(filter.querySelector('input[type="search"]').disabled);
    });
  }],
  ['filter redecorations preserve controls and removal releases subscriptions', async (use) => {
    const result = await use();
    await result.redecorateFilter(result.filter);
    equal(result.filter.querySelectorAll('input[type="search"]').length, 1);
    const parent = result.filter.parentElement;
    result.filter.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    result.store.applyFilters({ searchQuery: 'Desk' });
    equal(result.filter.querySelector('input[type="search"]').value, '');
    parent.append(result.filter);
    await result.redecorateFilter(result.filter);
    equal(result.filter.querySelector('input[type="search"]').value, 'Desk');
    equal(result.control.calls, 1);
  }],
  ['search debounces rapid typing for 300ms and keeps existing matching and focus', async (use) => {
    const result = await use();
    const clock = searchClock(result.frame);
    const queries = [];
    const unsubscribe = result.store.subscribe((snapshot) => queries.push(snapshot.searchQuery));
    const search = result.filter.querySelector('input[type="search"]');
    search.focus();
    input(search, 'A');
    clock.tick(200);
    input(search, 'PORTABLE');
    clock.tick(200);
    input(search, '  PORTABLE LAPTOP  ');
    equal(clock.pending(), 1);
    clock.tick(299);
    equal(result.store.getState().searchQuery, '');
    equal(listingIds(result.block).length, 5);
    equal(queries, ['']);
    clock.tick(1);
    equal(result.store.getState().searchQuery, 'PORTABLE LAPTOP');
    equal(listingIds(result.block), [one]);
    equal(queries, ['', 'PORTABLE LAPTOP']);
    equal(clock.pending(), 0);
    assert(search.ownerDocument.activeElement === search);
    equal(search.value, '  PORTABLE LAPTOP  ');
    equal(result.control.calls, 1);
    unsubscribe();
    ['Acme', 'Computers', 'workstation'].forEach((query) => {
      input(search, query);
      clock.tick(300);
      equal(listingIds(result.block), []);
    });
  }],
  ['other filters and sorting apply immediately without overwriting a pending search draft', async (use) => {
    const result = await use();
    const clock = searchClock(result.frame);
    const search = result.filter.querySelector('input[type="search"]');
    input(search, '  LAPTOP  ');
    selectOption(result.filter, 'Computers');
    equal(listingIds(result.block), [five, one]);
    selectOption(result.filter, 'Acme');
    const [minimum, maximum] = result.filter.querySelectorAll('input[type="number"]');
    input(minimum, '100');
    input(maximum, '1000');
    equal(listingIds(result.block), [five]);
    result.store.setSort('rating-desc');
    result.store.setComparisonSelected(one, true);
    equal(search.value, '  LAPTOP  ');
    equal(result.store.getState().searchQuery, '');
    equal(clock.pending(), 1);
    clock.tick(300);
    equal(result.store.getState().searchQuery, 'LAPTOP');
    equal(result.store.getState().selectedCategories, ['Computers']);
    equal(result.store.getState().selectedBrands, ['Acme']);
    equal(result.store.getState().minPrice, 100);
    equal(result.store.getState().maxPrice, 1000);
    equal(listingIds(result.block), [five]);
    equal(result.control.calls, 1);
  }],
  ['clearing input is debounced while explicit reset actions cancel pending search', async (use) => {
    const result = await use();
    const clock = searchClock(result.frame);
    const search = result.filter.querySelector('input[type="search"]');
    result.store.applyFilters({ searchQuery: 'Acme' });
    input(search, '');
    clock.tick(299);
    equal(result.store.getState().searchQuery, 'Acme');
    clock.tick(1);
    equal(result.store.getState().searchQuery, '');
    equal(listingIds(result.block).length, 5);
    input(search, 'Travel');
    result.filter.querySelector('.advanced-search-filter-clear').click();
    equal(clock.pending(), 0);
    equal(search.value, '');
    clock.tick(300);
    equal(result.store.getState().searchQuery, '');
    result.store.applyFilters({ searchQuery: 'Acme' });
    input(search, 'Portable');
    result.filter.querySelector('[data-filter-key="search"]').click();
    equal(clock.pending(), 0);
    clock.tick(300);
    equal(result.store.getState().searchQuery, '');
    equal(search.value, '');
  }],
  ['external queries and disabled discovery contexts supersede pending drafts', async (use) => {
    const result = await use();
    const clock = searchClock(result.frame);
    const search = result.filter.querySelector('input[type="search"]');
    input(search, 'Travel');
    result.store.applyFilters({ searchQuery: 'Desk' });
    equal(clock.pending(), 0);
    clock.tick(300);
    equal(search.value, 'Desk');
    equal(result.store.getState().searchQuery, 'Desk');
    input(search, 'Portable');
    await result.mountFilter();
    assert(search.disabled);
    equal(clock.pending(), 0);
    clock.tick(300);
    equal(result.store.getState().searchQuery, 'Desk');
  }],
  ['removal and fresh decoration clear timers without late state changes', async (use) => {
    const result = await use();
    const clock = searchClock(result.frame);
    const parent = result.filter.parentElement;
    input(result.filter.querySelector('input[type="search"]'), 'Portable');
    equal(clock.pending(), 1);
    result.filter.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    equal(clock.pending(), 0);
    clock.tick(300);
    equal(result.store.getState().searchQuery, '');
    parent.append(result.filter);
    await result.redecorateFilter(result.filter);
    const search = result.filter.querySelector('input[type="search"]');
    equal(search.value, '');
    input(search, 'Desk');
    await result.redecorateFilter(result.filter);
    equal(clock.pending(), 1);
    result.filter.replaceChildren();
    await result.redecorateFilter(result.filter);
    equal(clock.pending(), 0);
    clock.tick(300);
    equal(result.store.getState().searchQuery, '');
    equal(result.filter.querySelector('input[type="search"]').value, '');
  }],
  ['listing pagination resets only when the debounced query is applied', async (use) => {
    const result = await use({ pageSize: 1 });
    const clock = searchClock(result.frame);
    result.store.setComparisonSelected(one, true);
    result.block.querySelector('[data-action="next"]').click();
    equal(result.block.querySelector('[aria-current="page"]').dataset.page, '2');
    input(result.filter.querySelector('input[type="search"]'), 'Desk');
    clock.tick(299);
    equal(result.block.querySelector('[aria-current="page"]').dataset.page, '2');
    clock.tick(1);
    equal(result.block.querySelector('[aria-current="page"]').dataset.page, '1');
    equal(listingIds(result.block), [two]);
    equal(result.store.getState().comparisonIds, [one]);
    equal(result.control.calls, 1);
  }],
  ['catalogue options are normalized, deduplicated and never shrink with results', async (use) => {
    const result = await use();
    const clock = searchClock(result.frame);
    const values = () => [...result.filter.querySelectorAll('input[type="checkbox"]')]
      .map((control) => control.value);
    equal(values(), ['Accessories', 'Computers', 'Displays', 'Acme', 'Other']);
    input(result.filter.querySelector('input[type="search"]'), 'Portable');
    clock.tick(300);
    equal(listingIds(result.block), [one]);
    equal(values(), ['Accessories', 'Computers', 'Displays', 'Acme', 'Other']);
  }],
  ['multi-select groups use existing OR and AND filtering', async (use) => {
    const result = await use();
    selectOption(result.filter, 'Computers');
    selectOption(result.filter, 'Displays');
    equal(listingIds(result.block), [two, five, one]);
    selectOption(result.filter, 'Other');
    equal(listingIds(result.block), []);
    assert(result.block.querySelector('.product-listing-status').textContent.includes('match your filters'));
    equal(result.control.calls, 1);
  }],
  ['inclusive price bounds and invalid drafts use shared validation', async (use) => {
    const result = await use();
    const [minimum, maximum] = result.filter.querySelectorAll('input[type="number"]');
    input(maximum, '300');
    equal(listingIds(result.block), [three, two]);
    input(minimum, '300');
    equal(listingIds(result.block), [two]);
    input(minimum, '400');
    equal(result.store.getState().minPrice, 300);
    equal(minimum.getAttribute('aria-invalid'), 'true');
    assert(result.filter.querySelector('.advanced-search-filter-error').textContent);
    input(minimum, '-1');
    equal(result.store.getState().minPrice, 300);
    input(minimum, '0');
    equal(result.store.getState().minPrice, 0);
    assert(!minimum.hasAttribute('aria-invalid'));
  }],
  ['external state updates controls and Clear All preserves sort and comparison', async (use) => {
    const result = await use();
    result.store.setSort('name-desc');
    result.store.setComparisonSelected(one, true);
    result.store.applyFilters({ searchQuery: 'Acme', selectedBrands: ['Other'], minPrice: 0 });
    equal(result.filter.querySelector('input[type="search"]').value, 'Acme');
    assert([...result.filter.querySelectorAll('input[type="checkbox"]')]
      .find((control) => control.value === 'Other').checked);
    result.filter.querySelector('.advanced-search-filter-clear').click();
    equal(result.store.getState().searchQuery, '');
    equal(result.store.getState().selectedBrands, []);
    equal(result.store.getState().sort, 'name-desc');
    equal(result.store.getState().comparisonIds, [one]);
  }],
  ['price bounds remain explicitly USD in both decoration orders', async (use) => {
    await [false, true].reduce(async (previous, noListing) => {
      await previous;
      const result = await use({ noListing, currency: 'INR' });
      assert(result.filter.querySelector('fieldset legend').textContent);
      const legends = [...result.filter.querySelectorAll('legend')].map((legend) => legend.textContent);
      assert(legends.includes('Price range (USD)'));
    }, Promise.resolve());
  }],
  ['authored content and configuration labels are preserved safely', async (use) => {
    const result = await use({
      config: {
        'Search placeholder': 'Search our catalogue',
        'Category label': 'Product types',
        'Brand label': 'Manufacturers',
        'Price label': 'Budget',
      },
    });
    equal(result.filter.querySelector('h2').textContent, 'Find products');
    assert(result.filter.querySelector('.advanced-search-filter-authored p').textContent.includes('authored'));
    equal(result.filter.querySelector('input[type="search"]').placeholder, 'Search our catalogue');
    ['Product types', 'Manufacturers', 'Budget (USD)'].forEach((text) => {
      assert([...result.filter.querySelectorAll('legend')].some((legend) => legend.textContent === text));
    });
  }],
];

async function runTests() {
  const summary = { passed: 0, failed: 0, failures: [] };
  const results = document.getElementById('test-results');
  await tests.reduce(async (previous, [name, run]) => {
    await previous;
    const frames = [];
    const controls = [];
    const use = async (options) => {
      const result = await fixture(options);
      frames.push(result.frame);
      controls.push(result.control);
      return result;
    };
    const row = document.createElement('li');
    try {
      await run(use);
      controls.forEach((control) => {
        equal(control.unexpected, []);
        assert(control.requests.every((url) => url === control.expectedUrl));
      });
      summary.passed += 1;
      row.textContent = `PASS: ${name}`;
    } catch (error) {
      summary.failed += 1;
      summary.failures.push({ name, message: error.message });
      row.textContent = `FAIL: ${name}: ${error.message}`;
    } finally {
      frames.forEach((frame) => frame.remove());
    }
    results.append(row);
  }, Promise.resolve());
  window.testResults = summary;
  document.title = `${summary.passed} passed, ${summary.failed} failed`;
}

if (new URLSearchParams(window.location.search).has('preview')) {
  document.getElementById('test-results').remove();
  const section = document.querySelector('main > .section');
  const { default: decorateFilter } = await import('../blocks/advanced-search-filter/advanced-search-filter.js');
  const { default: decorateListing } = await import('../blocks/product-listing/product-listing.js');
  ['advanced-search-filter', 'product-listing'].forEach((name) => {
    const wrapper = document.createElement('div');
    wrapper.className = `${name}-wrapper`;
    const block = document.createElement('div');
    block.className = name;
    wrapper.append(block);
    section.append(wrapper);
    if (name === 'advanced-search-filter') {
      const row = document.createElement('div');
      ['Layout', 'Sidebar'].forEach((text) => {
        const cell = document.createElement('div');
        cell.textContent = text;
        row.append(cell);
      });
      block.append(row);
      decorateFilter(block);
    } else {
      decorateListing(block);
    }
  });
} else {
  await runTests();
}
