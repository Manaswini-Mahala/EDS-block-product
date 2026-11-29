const source = new URLSearchParams(window.location.search).get('source') || 'local';
const one = source === 'dummyjson' ? '1' : 'one';
const two = source === 'dummyjson' ? '2' : 'two';
const three = source === 'dummyjson' ? '3' : 'three';
const four = source === 'dummyjson' ? '4' : 'four';

const records = [
  {
    id: one,
    name: 'Portable Computer',
    brand: 'Acme',
    price: 1200,
    rating: 4.5,
    availability: true,
    description: 'Travel workstation',
    specifications: source === 'dummyjson'
      ? { Warranty: '1 year', Shipping: '3 days' }
      : { Memory: '16GB', Weight: '1kg', Blank: '' },
  },
  {
    id: two,
    name: 'Desk Display',
    price: 300,
    rating: 0,
    availability: false,
    specifications: source === 'dummyjson'
      ? { SKU: 'API-2', Warranty: '2 years', 'Return policy': '30 days' }
      : { Resolution: '4K', Memory: '8GB', toString: 'Custom value' },
  },
  { id: three, name: 'Travel Adapter', price: 0 },
  { id: four, name: 'Minimal Device' },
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

function ids(block) {
  return [...block.querySelectorAll('[data-remove-id]')].map((button) => button.dataset.removeId);
}

async function tick() {
  await new Promise((resolve) => { setTimeout(resolve, 0); });
}

async function resize(frame, width) {
  frame.style.width = `${width}px`;
  await new Promise((resolve) => {
    frame.contentWindow.requestAnimationFrame(() => {
      frame.contentWindow.requestAnimationFrame(resolve);
    });
  });
}

async function fixture(options = {}) {
  const frame = document.createElement('iframe');
  frame.title = 'Isolated product comparison test';
  frame.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:900px';
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  frame.src = `./product-listing.html?fixture&source=${source}`;
  document.body.append(frame);
  await loaded;
  try {
    const result = await frame.contentWindow.setupListing(options.records || records, options);
    const comparison = await result.mountComparison(options.config);
    if (!['error', 'pending'].includes(options.mode)) {
      await result.store.initialize();
      await result.waitForPrices();
    }
    return { ...result, comparison, frame };
  } catch (error) {
    frame.remove();
    throw error;
  }
}

const tests = [
  ['mobile stacks products with labeled attributes, maintains focus and avoids overflow', async (use) => {
    const result = await use();
    [one, two, three].forEach((id) => result.store.setComparisonSelected(id, true));
    result.comparison.querySelector(`[data-remove-id="${two}"]`).focus();
    await resize(result.frame, 320);
    assert(!result.comparison.querySelector('table'), 'Mobile table was not replaced');
    equal(result.comparison.querySelectorAll('article').length, 3);
    equal(result.comparison.ownerDocument.activeElement.dataset.removeId, two);
    equal(
      [...result.comparison.querySelectorAll('article')].map((article) => article.getAttribute('aria-label')),
      ['Portable Computer', 'Desk Display', 'Travel Adapter'],
    );
    result.comparison.querySelectorAll('article').forEach((article) => {
      equal(article.querySelectorAll('dt').length, 8);
      equal(article.querySelectorAll('dd').length, 8);
    });
    const root = result.comparison.ownerDocument.documentElement;
    assert(root.scrollWidth <= root.clientWidth, `Overflow: ${root.scrollWidth} > ${root.clientWidth}`);
    await resize(result.frame, 1100);
    assert(result.comparison.querySelector('table'), 'Desktop table was not restored');
    equal(result.comparison.querySelectorAll('article').length, 0);
    equal(result.comparison.ownerDocument.activeElement.dataset.removeId, two);
  }],
  ['group and section association isolates currency, not shared comparison selection', async (use) => {
    const result = await use({ currency: 'EUR', config: { 'Discovery group': 'special' } });
    result.store.setComparisonSelected(one, true);
    const price = () => result.comparison.querySelector('[data-attribute="price"] td').textContent;
    equal(price(), '$1,200.00');
    result.mount('USD', 'special');
    await result.waitForPrices();
    equal(price(), new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(1200));
    const other = await result.mountComparison();
    equal(ids(other), [one]);
    equal(
      other.querySelector('[data-attribute="price"] td').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080),
    );
    const section = result.comparison.ownerDocument.createElement('div');
    section.className = 'section';
    result.comparison.closest('.section').after(section);
    section.append(result.comparison.parentElement);
    await tick();
    await result.waitForPrices();
    equal(price(), '$1,200.00');
    equal(ids(result.comparison), [one]);
    equal(result.control.calls, 1);
  }],
  ['comparison stays outside the filter/listing sidebar and survives their removal', async (use) => {
    const result = await use({ currency: 'EUR' });
    const filter = await result.mountFilter({ Layout: 'Sidebar' });
    const pair = filter.closest('.product-discovery-pair');
    assert(pair && pair.contains(result.block));
    assert(!pair.contains(result.comparison));
    equal(pair.children.length, 2);
    result.store.setComparisonSelected(one, true);
    filter.remove();
    await tick();
    equal(ids(result.comparison), [one]);
    assert(result.comparison.querySelector('[data-attribute="price"] td').textContent.includes('1,080'));
  }],
  ['safe text, relative and broken media, long values, and missing brand use consistent fallbacks', async (use) => {
    const result = await use({
      records: [
        {
          id: one,
          name: '<img src=x onerror=alert(1)>',
          image: './absent.png',
          specifications: { [source === 'dummyjson' ? 'Warranty' : 'Detail']: 'Long'.repeat(150) },
        },
        { id: two, name: 'Second', description: '<script>bad()</script>' },
      ],
    });
    result.store.setComparisonSelected(one, true);
    result.store.setComparisonSelected(two, true);
    assert(!result.comparison.querySelector('script'));
    assert(result.comparison.querySelector('.product-comparison-name').textContent.includes('<img'));
    equal(result.comparison.querySelector('.product-comparison-brand').textContent, 'Not available');
    const image = result.comparison.querySelector('img');
    if (image) {
      equal(image.src, new URL('../data/absent.png', window.location.href).href);
      equal(image.alt, '<img src=x onerror=alert(1)>');
      image.dispatchEvent(new result.frame.contentWindow.Event('error'));
    }
    assert(!result.comparison.querySelector('img'));
    assert(!result.comparison.querySelector('.product-comparison-image-fallback').hidden);
    await resize(result.frame, 320);
    const root = result.comparison.ownerDocument.documentElement;
    assert(root.scrollWidth <= root.clientWidth);
    await resize(result.frame, 1100);
    assert(root.scrollWidth <= root.clientWidth);
  }],
  ['empty and malformed authoring, duplicate configuration, and fresh redecoration are safe', async (use) => {
    const result = await use({ currency: 'EUR' });
    const doc = result.comparison.ownerDocument;
    const rows = ['different', 'default'].map((value) => {
      const row = doc.createElement('div');
      [' Discovery group ', value].forEach((text) => {
        const cell = doc.createElement('div');
        cell.textContent = text;
        row.append(cell);
      });
      return row;
    });
    const malformed = doc.createElement('div');
    const cell = doc.createElement('div');
    cell.textContent = 'Discovery group';
    malformed.append(cell);
    result.comparison.replaceChildren(...rows, malformed);
    await result.redecorateComparison(result.comparison);
    result.store.setComparisonSelected(one, true);
    equal(result.comparison.querySelectorAll('[data-remove-id]').length, 1);
    equal(result.comparison.querySelector('.product-comparison-authored').textContent, 'Discovery group');
    equal(
      result.comparison.querySelector('[data-attribute="price"] td').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080),
    );
    result.comparison.replaceChildren();
    await result.redecorateComparison(result.comparison);
    equal(ids(result.comparison), [one]);
    const remove = result.comparison.querySelector('button');
    remove.focus();
    remove.click();
    assert(doc.activeElement === result.comparison.querySelector('.product-comparison-status'));
  }],
  ['empty, single, and three-product states follow the shared selection and limit', async (use) => {
    const result = await use();
    assert(result.comparison.querySelector('.product-comparison-status').textContent.includes('Select up to 3'));
    equal(ids(result.comparison), []);
    result.store.setComparisonSelected(two, true);
    assert(result.comparison.querySelector('.product-comparison-status').textContent.includes('Select another'));
    result.store.setComparisonSelected(one, true);
    result.store.setComparisonSelected(three, true);
    equal(ids(result.comparison), [two, one, three]);
    let rejected = false;
    try { result.store.setComparisonSelected(four, true); } catch { rejected = true; }
    assert(rejected);
    equal(ids(result.comparison), [two, one, three]);
    equal(result.control.calls, 1);
  }],
  ['listing selections and comparison removals synchronize all consumers and release a slot', async (use) => {
    const result = await use();
    const second = await result.mountComparison();
    const check = (id) => result.block.querySelector(`[data-product-id="${id}"] input`);
    [one, two, three].forEach((id) => check(id).click());
    equal(ids(second), [one, two, three]);
    assert(check(four).disabled);
    const remove = result.comparison.querySelector(`[data-remove-id="${two}"]`);
    remove.focus();
    remove.click();
    equal(result.store.getState().comparisonIds, [one, three]);
    equal(ids(second), [one, three]);
    assert(!check(two).checked && !check(four).disabled);
    equal(result.comparison.ownerDocument.activeElement.dataset.removeId, three);
    result.store.clearComparison();
    equal(ids(result.comparison), []);
  }],
  ['filters and sorting do not change comparison content or steal focus', async (use) => {
    const result = await use();
    result.store.setComparisonSelected(one, true);
    result.store.setComparisonSelected(two, true);
    const remove = result.comparison.querySelector('button');
    remove.focus();
    result.store.applyFilters({ searchQuery: 'no matches', maxPrice: 0 });
    result.store.setSort('name-desc');
    equal(ids(result.comparison), [one, two]);
    assert(result.comparison.ownerDocument.activeElement === remove);
    equal(result.control.calls, 1);
  }],
  ['attribute union is dynamic and safely handles missing, blank, zero, false and inherited keys', async (use) => {
    const result = await use();
    result.store.setComparisonSelected(one, true);
    result.store.setComparisonSelected(two, true);
    result.store.setComparisonSelected(three, true);
    const table = result.comparison.querySelector('table');
    assert(table && table.querySelectorAll('thead th[scope="col"]').length === 4);
    equal(
      [...table.querySelectorAll('tbody tr')].map((row) => row.dataset.attribute),
      ['price', 'rating', 'availability', 'description', ...(source === 'dummyjson'
        ? ['spec:Warranty', 'spec:Shipping', 'spec:SKU', 'spec:Return policy']
        : ['spec:Memory', 'spec:Weight', 'spec:Resolution', 'spec:toString'])],
    );
    const values = (key) => [...table.querySelector(`[data-attribute="${key}"]`).querySelectorAll('td')]
      .map((cell) => cell.textContent);
    equal(
      values(source === 'dummyjson' ? 'spec:Warranty' : 'spec:Memory'),
      source === 'dummyjson' ? ['1 year', '2 years', 'Not available']
        : ['16GB', '8GB', 'Not available'],
    );
    equal(
      values(source === 'dummyjson' ? 'spec:Return policy' : 'spec:toString'),
      source === 'dummyjson' ? ['Not available', '30 days', 'Not available']
        : ['Not available', 'Custom value', 'Not available'],
    );
    equal(values('rating'), ['4.5 out of 5', '0 out of 5', 'Not available']);
    equal(values('availability'), ['In stock', 'Out of stock', 'Not available']);
    equal(values('price'), ['$1,200.00', '$300.00', '$0.00']);
    result.store.clearComparison();
    result.store.setComparisonSelected(four, true);
    equal(result.comparison.querySelectorAll('tbody tr').length, 0);
    assert(result.comparison.textContent.includes('Minimal Device'));
  }],
  ['authored defaults follow the unique listing and ambiguity falls back to actual USD', async (use) => {
    const result = await use({ currency: 'EUR' });
    result.store.setComparisonSelected(one, true);
    const price = () => result.comparison.querySelector('[data-attribute="price"] td').textContent;
    equal(price(), new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080));
    const second = result.mount('USD');
    await result.waitForPrices();
    equal(price(), '$1,200.00');
    assert(result.comparison.querySelector('.product-comparison-feedback').textContent.includes('Discovery group'));
    second.remove();
    await tick();
    await result.waitForPrices();
    assert(price().includes(new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080)));
    result.block.remove();
    await tick();
    await result.waitForPrices();
    equal(price(), '$1,200.00');
    const invalid = result.mount('invalid-currency');
    await result.waitForPrices();
    equal(price(), '$1,200.00');
    invalid.remove();
    await tick();
    result.mount();
    await result.waitForPrices();
    equal(price(), '$1,200.00');
  }],
  ['comparison-first decoration shares the catalogue and receives later listing currency', async (use) => {
    const result = await use({ noListing: true });
    result.store.setComparisonSelected(one, true);
    equal(result.comparison.querySelector('[data-attribute="price"] td').textContent, '$1,200.00');
    result.mount('INR');
    await result.waitForPrices();
    equal(
      result.comparison.querySelector('[data-attribute="price"] td').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(108000),
    );
    equal(result.control.calls, 1);
  }],
  ['removal unsubscribes and redecoration reconnects without duplicating controls', async (use) => {
    const result = await use();
    result.store.setComparisonSelected(one, true);
    await result.redecorateComparison(result.comparison);
    equal(ids(result.comparison), [one]);
    const wrapper = result.comparison.parentElement;
    result.comparison.remove();
    await tick();
    result.store.setComparisonSelected(two, true);
    equal(ids(result.comparison), [one]);
    wrapper.append(result.comparison);
    await result.redecorateComparison(result.comparison);
    equal(ids(result.comparison), [one, two]);
    equal(result.control.calls, 1);
  }],
  ['loading and failure do not trigger independent fetches or automatic retries', async (use) => {
    const pending = await use({ mode: 'pending' });
    equal(pending.comparison.getAttribute('aria-busy'), 'true');
    equal(pending.control.calls, 1);
    pending.control.finish();
    await pending.store.initialize();
    equal(pending.comparison.getAttribute('aria-busy'), 'false');
    const failed = await use({ mode: 'error' });
    await tick();
    equal(failed.control.calls, 1);
    assert(failed.comparison.querySelector('.product-comparison-status').textContent.includes('retry'));
    failed.control.mode = 'success';
    failed.block.querySelector('.product-listing-retry').click();
    await failed.store.initialize();
    failed.store.setComparisonSelected(one, true);
    equal(ids(failed.comparison), [one]);
    equal(failed.control.calls, 2);
  }],
];

async function runTests() {
  const summary = { passed: 0, failed: 0, failures: [] };
  const list = document.getElementById('test-results');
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
    list.append(row);
  }, Promise.resolve());
  window.testResults = summary;
  document.title = `${summary.passed} passed, ${summary.failed} failed`;
}

if (new URLSearchParams(window.location.search).has('preview')) {
  document.getElementById('test-results').remove();
  document.querySelector('h1').textContent = 'Product Discovery';
  const section = document.querySelector('main > .section');
  const { default: decorateFilter } = await import('../blocks/advanced-search-filter/advanced-search-filter.js');
  const { default: decorateListing } = await import('../blocks/product-listing/product-listing.js');
  const { default: decorateComparison } = await import('../blocks/product-comparison/product-comparison.js');
  const blocks = [
    ['advanced-search-filter', 'Find products', decorateFilter],
    ['product-listing', 'Products', decorateListing],
    ['product-comparison', 'Compare products', decorateComparison],
  ];
  blocks.forEach(([name, title, decorate]) => {
    const wrapper = document.createElement('div');
    wrapper.className = `${name}-wrapper`;
    const block = document.createElement('div');
    block.className = name;
    const row = document.createElement('div');
    const cell = document.createElement('div');
    const heading = document.createElement('h2');
    heading.textContent = title;
    cell.append(heading);
    row.append(cell);
    block.append(row);
    if (name === 'advanced-search-filter') {
      const config = document.createElement('div');
      ['Layout', 'Sidebar'].forEach((text) => {
        const value = document.createElement('div');
        value.textContent = text;
        config.append(value);
      });
      block.append(config);
    }
    wrapper.append(block);
    section.append(wrapper);
    decorate(block);
  });
} else {
  await runTests();
}
