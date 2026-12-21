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
    if (options.now) frame.contentWindow.Date.now = options.now;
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
  ['Event Bus: reverse decoration routes mobile requests by scope and restores focus', async (use) => {
    const result = await use({ noListing: true });
    const filter = await result.mountFilter();
    const isolated = await result.mountFilter({ 'Discovery group': 'isolated' });
    const listing = result.mount();
    const doc = listing.ownerDocument;
    result.store.setComparisonSelected(one, true);
    result.store.setComparisonSelected(two, true);
    await result.waitForPrices();
    await resize(result.frame, 375);
    const filterTrigger = listing.querySelector('.product-listing-filter-action');
    assert(!filterTrigger.disabled);
    filterTrigger.focus();
    filterTrigger.click();
    assert(filter.querySelector('.advanced-search-filter-dialog').open);
    assert(!isolated.querySelector('.advanced-search-filter-dialog').open);
    filter.querySelector('.advanced-search-filter-close').click();
    await tick();
    assert(doc.activeElement === filterTrigger);
    const comparisonTrigger = listing.querySelector('.product-listing-comparison-action');
    assert(!comparisonTrigger.hidden);
    comparisonTrigger.focus();
    comparisonTrigger.click();
    const dialog = result.comparison.querySelector('.product-comparison-dialog');
    assert(dialog.open);
    assert(dialog.contains(doc.activeElement));
    result.comparison.querySelector('.product-comparison-close').click();
    await tick();
    assert(!dialog.open);
    assert(doc.activeElement === comparisonTrigger);
    const parent = result.comparison.parentElement;
    result.comparison.remove();
    await tick();
    assert(comparisonTrigger.hidden);
    parent.append(result.comparison);
    await result.redecorateComparison(result.comparison);
    await result.redecorateComparison(result.comparison);
    equal(result.comparison.querySelectorAll('.product-comparison-dialog').length, 1);
    comparisonTrigger.click();
    assert(dialog.open);
    result.comparison.querySelector('.product-comparison-close').click();
  }],
  ['heading typography and spacing match discovery components at all widths', async (use) => {
    const result = await use();
    const { comparison, frame } = result;
    const doc = comparison.ownerDocument;
    const filter = await result.mountFilter();
    const heading = comparison.querySelector('.product-comparison-heading');
    const siblingHeadings = [result.block, filter].map((block, index) => {
      const title = doc.createElement('h2');
      title.textContent = index ? 'Advanced Search & Filter' : 'Product Listing';
      if (!index) title.className = 'product-listing-heading';
      block.prepend(title);
      return title;
    });
    const typography = (node) => {
      const style = frame.contentWindow.getComputedStyle(node);
      return ['fontFamily', 'fontSize', 'fontWeight', 'color', 'lineHeight', 'letterSpacing']
        .map((property) => style[property]);
    };
    await [320, 375, 768, 900, 1024, 1280].reduce(async (previous, width) => {
      await previous;
      await resize(frame, width);
      siblingHeadings.forEach((title) => equal(typography(heading), typography(title)));
      const style = frame.contentWindow.getComputedStyle(comparison);
      equal(style.paddingTop, width < 1065 ? '0px' : style.getPropertyValue('--product-space-l').trim());
      const description = comparison.querySelector('.product-comparison-status');
      const descriptionStyle = frame.contentWindow.getComputedStyle(description);
      equal(descriptionStyle.marginTop, style.getPropertyValue('--product-space-xs').trim());
      equal(descriptionStyle.marginBottom, style.getPropertyValue('--product-space-m').trim());
      equal(comparison.querySelector('.product-comparison-panel').hidden, width < 1065);
      result.store.setComparisonSelected(one, true);
      if (width < 1065) {
        comparison.querySelector('.product-comparison-expand').click();
        assert(comparison.querySelector('dialog').open);
      }
      assert(heading.getBoundingClientRect().height > 0);
      assert(description.getBoundingClientRect().top >= heading.getBoundingClientRect().bottom);
      const table = comparison.querySelector('table');
      assert(table.getBoundingClientRect().top >= description.getBoundingClientRect().bottom);
      equal(table.querySelector('.product-comparison-name').tagName, 'H3');
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
      result.store.clearComparison();
      assert(!comparison.querySelector('table'));
    }, Promise.resolve());
  }],
  ['comparison removal uses the shared outline command conventions', async (use) => {
    const result = await use();
    result.store.setComparisonSelected(one, true);
    const button = result.comparison.querySelector('[data-remove-id]');
    const style = result.frame.contentWindow.getComputedStyle(button);
    equal(style.paddingTop, '8px');
    equal(style.paddingRight, '12px');
    equal(style.borderTopWidth, '1px');
    equal(style.borderRadius, '6px');
    equal(style.fontSize, '14px');
    equal(style.fontWeight, '500');
    equal(style.color, 'rgb(133, 0, 223)');
    assert(button.getBoundingClientRect().height >= 44);
    button.click();
    equal(result.store.getState().comparisonIds, []);
  }],
  ['one product-column table retains focus and associations through responsive scrolling', async (use) => {
    const result = await use();
    [one, two, three].forEach((id) => result.store.setComparisonSelected(id, true));
    const { comparison, frame } = result;
    const doc = comparison.ownerDocument;
    const table = comparison.querySelector('table');
    const headers = [...table.querySelectorAll('thead th')];
    const region = comparison.querySelector('.product-comparison-content');
    const remove = comparison.querySelector(`[data-remove-id="${two}"]`);
    equal(headers.map((cell) => cell.dataset.productId), [one, two, three]);
    equal(headers.map((cell) => cell.scope), ['col', 'col', 'col']);
    assert(table.querySelector('caption').textContent.includes('Selected products'));
    equal(region.tabIndex, 0);
    equal(region.getAttribute('aria-label'), 'Selected product comparison');
    remove.focus();
    await [320, 375, 768, 900, 1024, 1280].reduce(async (previous, width) => {
      await previous;
      await resize(frame, width);
      if (width === 320) {
        comparison.querySelector('.product-comparison-expand').click();
        assert(comparison.querySelector('dialog').open);
        remove.focus();
      }
      assert(comparison.querySelector('table') === table);
      assert(comparison.querySelector(`[data-remove-id="${two}"]`) === remove);
      assert(doc.activeElement === (width < 1065 ? remove : region));
      equal(comparison.querySelectorAll('article, dl').length, 0);
      equal(table.querySelectorAll('thead th').length, 3);
      equal(new Set(headers.map((cell) => cell.getBoundingClientRect().top)).size, 1);
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
      if (width < 660) assert(region.scrollWidth > region.clientWidth);
      table.querySelectorAll('tbody th').forEach((cell) => {
        equal(cell.colSpan, 3);
        assert(Math.abs(cell.getBoundingClientRect().width
          - table.getBoundingClientRect().width) < 1);
      });
      table.querySelectorAll('tr[data-attribute]').forEach((row) => {
        const cells = [...row.children];
        equal(cells.length, 3);
        equal(cells.map((cell) => cell.tagName), ['TD', 'TD', 'TD']);
        equal(cells.map((cell) => cell.dataset.productId), [one, two, three]);
        const label = row.previousElementSibling;
        equal(label.dataset.label, row.dataset.attribute);
        equal(label.children.length, 1);
        cells.forEach((cell, index) => {
          const associations = cell.getAttribute('headers').split(' ');
          equal(associations, [
            headers[index].id,
            row.parentElement.firstElementChild.firstElementChild.id,
            label.firstElementChild.id,
          ]);
          associations.forEach((id) => assert(doc.getElementById(id)));
          assert(Math.abs(cell.getBoundingClientRect().left
            - headers[index].getBoundingClientRect().left) < 1);
          assert(Math.abs(cell.getBoundingClientRect().width
            - headers[index].getBoundingClientRect().width) < 1);
        });
      });
      region.scrollLeft = region.scrollWidth;
      const bounds = region.getBoundingClientRect();
      table.querySelectorAll('.product-comparison-sticky-label').forEach((label) => {
        const rect = label.getBoundingClientRect();
        assert(rect.left >= bounds.left && rect.right <= bounds.right + 1);
      });
      region.scrollLeft = 0;
    }, Promise.resolve());
    equal(result.control.calls, 1);
  }],
  ['groups and sections share homepage currency and comparison selection', async (use) => {
    const result = await use({ currency: 'EUR', config: { 'Discovery group': 'special' } });
    result.store.setComparisonSelected(one, true);
    const price = () => result.comparison.querySelector('.product-comparison-price').textContent;
    equal(price(), new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080));
    result.mount('USD', 'special');
    await result.waitForPrices();
    equal(price(), new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080));
    const other = await result.mountComparison();
    equal(ids(other), [one]);
    equal(
      other.querySelector('.product-comparison-price').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080),
    );
    const section = result.comparison.ownerDocument.createElement('div');
    section.className = 'section';
    result.comparison.closest('.section').after(section);
    section.append(result.comparison.parentElement);
    await tick();
    await result.waitForPrices();
    equal(price(), new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080));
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
    assert(result.comparison.querySelector('.product-comparison-price').textContent.includes('1,080'));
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
      result.comparison.querySelector('.product-comparison-price').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080),
    );
    result.comparison.replaceChildren();
    await result.redecorateComparison(result.comparison);
    equal(ids(result.comparison), [one]);
    const remove = result.comparison.querySelector('[data-remove-id]');
    remove.focus();
    remove.click();
    assert(doc.activeElement === result.comparison.querySelector('.product-comparison-status'));
  }],
  ['empty, single, and three-product states follow the shared selection and limit', async (use) => {
    const result = await use();
    const { comparison } = result;
    const heading = comparison.querySelector('.product-comparison-heading');
    const description = comparison.querySelector('.product-comparison-status');
    const verify = (count) => {
      equal(heading.tagName, 'H2');
      equal(heading.textContent, 'Product Comparison');
      assert(heading.getBoundingClientRect().height > 0);
      equal(description.textContent, count
        ? 'Select up to 3 products using Compare in the Product Listing.'
        : 'Select products to compare their features and specifications.');
      equal(Boolean(comparison.querySelector('table')), Boolean(count));
      if (!count) {
        equal(result.frame.contentWindow.getComputedStyle(
          comparison.querySelector('.product-comparison-content'),
        ).display, 'none');
      }
    };
    equal(description.getAttribute('role'), 'status');
    equal(description.getAttribute('aria-atomic'), 'true');
    verify(0);
    equal(ids(result.comparison), []);
    result.store.setComparisonSelected(two, true);
    verify(1);
    result.store.setComparisonSelected(one, true);
    verify(2);
    result.store.setComparisonSelected(three, true);
    verify(3);
    equal(ids(result.comparison), [two, one, three]);
    let rejected = false;
    try { result.store.setComparisonSelected(four, true); } catch { rejected = true; }
    assert(rejected);
    equal(ids(result.comparison), [two, one, three]);
    [two, one, three].forEach((id, index) => {
      const remove = comparison.querySelector(`[data-remove-id="${id}"]`);
      remove.focus();
      remove.click();
      verify(2 - index);
    });
    assert(comparison.ownerDocument.activeElement === description);
    equal(result.control.calls, 1);
  }],
  ['listing selections and comparison removals synchronize all consumers and release a slot', async (use) => {
    const result = await use();
    const second = await result.mountComparison();
    const check = (id) => result.block.querySelector(`[data-product-id="${id}"] input`);
    [one, two, three].forEach((id) => check(id).click());
    equal(ids(second), [one, two, three]);
    const headerIds = [...result.comparison.ownerDocument.querySelectorAll('.product-comparison [id]')]
      .map((node) => node.id);
    equal(new Set(headerIds).size, headerIds.length);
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
    const remove = result.comparison.querySelector('[data-remove-id]');
    remove.focus();
    assert(result.comparison.ownerDocument.activeElement === remove);
    result.store.applyFilters({ searchQuery: 'no matches', maxPrice: 0 });
    result.store.setSort('name-desc');
    await Promise.resolve();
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
    assert(table && table.querySelectorAll('thead th[scope="col"]').length === 3);
    equal([...table.tBodies].map((body) => body.dataset.section), source === 'dummyjson'
      ? ['Summary', 'Other Specifications']
      : ['Summary', 'Performance', 'Display', 'Other Specifications']);
    equal(
      [...table.querySelectorAll('tr[data-attribute]')].map((row) => row.dataset.attribute),
      ['rating', 'availability', 'description', ...(source === 'dummyjson'
        ? ['spec:Warranty', 'spec:Shipping', 'spec:SKU', 'spec:Return policy']
        : ['spec:Memory', 'spec:Resolution', 'spec:Weight', 'spec:toString'])],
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
    equal(
      [...table.querySelectorAll('.product-comparison-price')].map((price) => price.textContent),
      ['$1,200.00', '$300.00', '$0.00'],
    );
    assert(!table.querySelector('tbody [data-attribute="price"]'));
    result.store.clearComparison();
    result.store.setComparisonSelected(four, true);
    equal(result.comparison.querySelectorAll('tbody tr').length, 0);
    assert(result.comparison.textContent.includes('Minimal Device'));
    equal(result.comparison.querySelector('.product-comparison-price').textContent, 'Not available');
  }],
  ['presentation grouping keeps exact supplied keys and omits empty sections', async (use) => {
    const specifications = source === 'dummyjson'
      ? { Warranty: '1 year', SKU: 'API-1' }
      : {
        ' RAM ': '8GB',
        processor: 'CPU',
        'Release Date': '2026-01-01',
        screen: '',
        Novel: 'Original',
      };
    const result = await use({
      records: [
        { id: one, name: 'First', specifications },
        { id: two, name: 'Second' },
      ],
    });
    result.store.setComparisonSelected(one, true);
    result.store.setComparisonSelected(two, true);
    const table = result.comparison.querySelector('table');
    equal([...table.tBodies].map((body) => body.dataset.section), source === 'dummyjson'
      ? ['Other Specifications'] : ['Summary', 'Performance', 'Other Specifications']);
    equal(table.querySelectorAll('thead th').length, 2);
    table.querySelectorAll('tbody th').forEach((cell) => equal(cell.colSpan, 2));
    const key = source === 'dummyjson' ? 'spec:Warranty' : 'spec: RAM ';
    const values = [...table.querySelector(`[data-attribute="${key}"]`).children];
    equal(values.map((cell) => cell.textContent), source === 'dummyjson'
      ? ['1 year', 'Not available'] : ['8GB', 'Not available']);
    assert(!table.querySelector('[data-label="spec:screen"]'));
    equal(result.control.calls, 1);
  }],
  ['listing registration, ambiguity and removal never replace homepage currency', async (use) => {
    const result = await use({ currency: 'EUR' });
    result.store.setComparisonSelected(one, true);
    const price = () => result.comparison.querySelector('.product-comparison-price').textContent;
    const expected = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080);
    equal(price(), expected);
    const second = result.mount('USD');
    await result.waitForPrices();
    equal(price(), expected);
    assert(result.comparison.querySelector('.product-comparison-feedback').textContent.includes('Discovery group'));
    second.remove();
    await tick();
    await result.waitForPrices();
    assert(price().includes(new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(1080)));
    result.block.remove();
    await tick();
    await result.waitForPrices();
    equal(price(), expected);
    const invalid = result.mount('invalid-currency');
    await result.waitForPrices();
    equal(price(), expected);
    invalid.remove();
    await tick();
    result.mount();
    await result.waitForPrices();
    equal(price(), expected);
  }],
  ['comparison-first decoration resolves homepage currency without a listing', async (use) => {
    const result = await use({ noListing: true, homeCurrency: 'INR' });
    result.store.setComparisonSelected(one, true);
    await result.waitForPrices();
    const expected = new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(108000);
    equal(result.comparison.querySelector('.product-comparison-price').textContent, expected);
    result.mount('INR');
    await result.waitForPrices();
    equal(
      result.comparison.querySelector('.product-comparison-price').textContent,
      new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(108000),
    );
    equal(result.control.calls, 1);
    equal(result.control.configurationCalls, 1);
  }],
  ['expiry between price reads discards obsolete tables through failure and recovery', async (use) => {
    let clock = Date.now();
    const result = await use({ noListing: true, homeCurrency: 'EUR', now: () => clock });
    const {
      comparison, frame, store, control,
    } = result;
    const win = frame.contentWindow;
    const pricing = result.context.getDiscoveryPricing(comparison.ownerDocument);
    const prices = () => [...comparison.querySelectorAll('.product-comparison-price')]
      .map((node) => node.textContent);
    store.setComparisonSelected(one, true);
    store.setComparisonSelected(two, true);
    await result.waitForPrices();
    equal(prices(), ['\u20ac1,080.00', '\u20ac270.00']);
    const { fetch } = win;
    let rejectConfiguration;
    win.fetch = (input, ...args) => {
      if (new URL(input, win.location.href).pathname === '/index.plain.html') {
        return new Promise((resolve, reject) => { rejectConfiguration = reject; });
      }
      return fetch(input, ...args);
    };
    const format = pricing.formatPrice;
    let reads = 0;
    pricing.formatPrice = (...args) => {
      reads += 1;
      if (reads === 2) clock += 86400001;
      return format(...args);
    };
    try {
      store.setComparisonSelected(three, true);
    } finally {
      pricing.formatPrice = format;
    }
    equal(pricing.getSnapshot().status, 'loading');
    equal(comparison.querySelectorAll('table').length, 1);
    equal(prices(), Array(3).fill('Loading price...'));
    await tick();
    rejectConfiguration(new Error('Configuration unavailable'));
    await tick();
    equal(pricing.getSnapshot().status, 'error');
    equal(comparison.querySelectorAll('table').length, 1);
    equal(prices(), Array(3).fill('Price unavailable'));
    win.fetch = fetch;
    control.currency = 'GBP';
    pricing.refresh();
    await result.waitForPrices();
    equal(pricing.getSnapshot().targetCurrency, 'GBP');
    equal(comparison.querySelectorAll('table').length, 1);
    equal(prices(), ['\u00a3900.00', '\u00a3225.00', '\u00a30.00']);
    equal(control.calls, 1);
  }],
  ['removal unsubscribes and redecoration reconnects without duplicating controls', async (use) => {
    const result = await use();
    const heading = result.comparison.querySelector('.product-comparison-heading');
    result.store.setComparisonSelected(one, true);
    await result.redecorateComparison(result.comparison);
    equal(result.comparison.querySelectorAll('.product-comparison-heading').length, 1);
    assert(result.comparison.querySelector('.product-comparison-heading') === heading);
    equal(ids(result.comparison), [one]);
    const wrapper = result.comparison.parentElement;
    result.comparison.remove();
    await tick();
    result.store.setComparisonSelected(two, true);
    equal(ids(result.comparison), [one]);
    wrapper.append(result.comparison);
    await result.redecorateComparison(result.comparison);
    equal(result.comparison.querySelectorAll('.product-comparison-heading').length, 1);
    assert(result.comparison.querySelector('.product-comparison-heading') === heading);
    equal(ids(result.comparison), [one, two]);
    equal(result.control.calls, 1);
  }],
  ['loading and failure do not trigger independent fetches or automatic retries', async (use) => {
    const pending = await use({ mode: 'pending' });
    equal(pending.comparison.getAttribute('aria-busy'), 'true');
    equal(pending.comparison.querySelector('.product-comparison-heading').textContent, 'Product Comparison');
    equal(
      pending.comparison.querySelector('.product-comparison-status').textContent,
      'Select products to compare their features and specifications.',
    );
    assert(pending.comparison.querySelector('.product-comparison-feedback').textContent.includes('Loading'));
    equal(pending.control.calls, 1);
    pending.control.finish();
    await pending.store.initialize();
    equal(pending.comparison.getAttribute('aria-busy'), 'false');
    const failed = await use({ mode: 'error' });
    await tick();
    equal(failed.control.calls, 1);
    equal(
      failed.comparison.querySelector('.product-comparison-status').textContent,
      'Select products to compare their features and specifications.',
    );
    assert(failed.comparison.querySelector('.product-comparison-feedback').textContent.includes('retry'));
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
  const only = new URLSearchParams(window.location.search).get('only');
  const selected = only ? tests.filter(([name]) => name.includes(only)) : tests;
  await selected.reduce(async (previous, [name, run]) => {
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
