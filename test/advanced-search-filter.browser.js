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

async function input(control, value) {
  control.value = value;
  control.dispatchEvent(new control.ownerDocument.defaultView.Event('input', { bubbles: true }));
  await Promise.resolve();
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

async function selectOption(block, value) {
  const control = [...block.querySelectorAll('input[type="checkbox"]')]
    .find((checkbox) => checkbox.value === value);
  assert(control, `Missing checkbox ${value}`);
  control.click();
  await Promise.resolve();
}

async function applyCriteria(result, criteria) {
  result.store.applyFilters(criteria);
  await Promise.resolve();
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
  if (options.filters) await applyCriteria(result, options.filters);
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

async function resize(result, width) {
  result.frame.style.width = `${width}px`;
  const win = result.frame.contentWindow;
  await new Promise((resolve) => {
    win.requestAnimationFrame(() => { win.requestAnimationFrame(resolve); });
  });
}

function optionRecords(count = 6) {
  return Array.from({ length: count }, (unused, index) => ({
    ...records[0], id: String(index + 10), category: `Category ${index}`, brand: `Brand ${index}`,
  }));
}

function desktopTrigger(filter, key) {
  return filter.querySelector(`[data-filter-group="${key}"] .advanced-search-filter-expand`);
}

function desktopDialog(filter) {
  return filter.querySelector('.advanced-search-filter-options-dialog');
}

async function verifyColumnKeyboard(result, choices) {
  const visual = [...choices].sort((first, second) => {
    const before = first.getBoundingClientRect();
    const after = second.getBoundingClientRect();
    return Math.abs(before.left - after.left) > 1
      ? before.left - after.left : before.top - after.top;
  });
  assert(visual.every((control, index) => control === choices[index]));
  if (!window.pressFilterKey) return;
  visual[0].focus();
  await visual.slice(1).reduce(async (previous, control) => {
    await previous;
    await window.pressFilterKey('Tab');
    assert(result.frame.contentDocument.activeElement === control);
  }, Promise.resolve());
  await visual.slice(0, -1).reverse().reduce(async (previous, control) => {
    await previous;
    await window.pressFilterKey('Shift+Tab');
    assert(result.frame.contentDocument.activeElement === control);
  }, Promise.resolve());
}

const tests = [
  ['applied filters stay below desktop controls and retain nodes through mobile transitions', async (use) => {
    const result = await use({ records: optionRecords(20), config: { Layout: 'Sidebar' } });
    const { filter } = result;
    const panel = filter.querySelector('.advanced-search-filter-panel');
    const controls = filter.querySelector('.advanced-search-filter-controls');
    const applied = filter.querySelector('.advanced-search-filter-applied');
    const clear = filter.querySelector('.advanced-search-filter-clear');
    const original = [...controls.querySelectorAll('input')];
    const anchors = [filter.querySelector('.advanced-search-filter-authored'),
      filter.querySelector('.advanced-search-filter-search'), controls];
    const tops = anchors.map((element) => element.getBoundingClientRect().top);
    assert(applied.parentElement === panel && controls.nextElementSibling === applied);
    await applyCriteria(result, {
      selectedCategories: optionRecords(20).map((product) => product.category),
      selectedBrands: optionRecords(20).map((product) => product.brand),
    });
    equal(anchors.map((element) => element.getBoundingClientRect().top), tops);
    const chips = [...applied.querySelectorAll('[data-filter-key]')];
    equal(chips.length, 40);
    assert(new Set(chips.map((chip) => chip.getBoundingClientRect().top)).size > 1);
    assert(applied.scrollWidth <= applied.clientWidth);
    await applyCriteria(result, { selectedCategories: ['Category 0'], selectedBrands: [] });
    equal(anchors.map((element) => element.getBoundingClientRect().top), tops);
    const last = applied.querySelector('[data-filter-key]');
    last.focus();
    const win = result.frame.contentWindow;
    const focusedTops = anchors.map((element) => element.getBoundingClientRect().top + win.scrollY);
    last.click();
    await Promise.resolve();
    assert(result.frame.contentDocument.activeElement === clear);
    equal(anchors.map((element) => element.getBoundingClientRect().top + win.scrollY), focusedTops);
    await resize(result, 375);
    assert(applied.parentElement === filter && !clear.hidden);
    result.block.querySelector('.product-listing-filter-action').click();
    const mobile = filter.querySelector('.advanced-search-filter-dialog');
    equal(mobile.querySelectorAll('.advanced-search-filter-reset').length, 1);
    const footerButton = mobile.querySelector('.advanced-search-filter-reset');
    const footerStyle = result.frame.contentWindow.getComputedStyle(footerButton);
    equal(footerStyle.fontWeight, '500');
    equal(footerStyle.paddingTop, '8px');
    equal(footerStyle.paddingRight, '16px');
    assert(footerButton.getBoundingClientRect().height >= 48);
    assert(!mobile.querySelector('.advanced-search-filter-dialog-header .advanced-search-filter-reset'));
    assert(mobile.contains(controls));
    await applyCriteria(result, {
      selectedCategories: optionRecords(20).map((product) => product.category),
      selectedBrands: optionRecords(20).map((product) => product.brand),
    });
    await [320, 375, 768].reduce(async (previous, width) => {
      await previous;
      await resize(result, width);
      mobile.querySelectorAll('.advanced-search-filter-navigation button').forEach((button) => {
        const style = win.getComputedStyle(button);
        const available = button.clientWidth - parseFloat(style.paddingLeft)
          - parseFloat(style.paddingRight);
        equal(button.getBoundingClientRect().height, 56);
        button.querySelectorAll('span').forEach((label) => {
          equal(win.getComputedStyle(label).whiteSpace, 'nowrap');
          assert(label.getBoundingClientRect().width <= available);
        });
      });
    }, Promise.resolve());
    await resize(result, 1065);
    assert(!mobile.open && controls.nextElementSibling === applied);
    assert(original.every((control, index) => controls.querySelectorAll('input')[index] === control));
    await resize(result, 375);
    result.block.querySelector('.product-listing-filter-action').click();
    filter.querySelector('.advanced-search-filter-close').click();
    assert(controls.parentElement === panel && applied.parentElement === filter);
    clear.click();
    await Promise.resolve();
    equal(result.store.getState().selectedCategories, []);
    equal(filter.querySelectorAll('.advanced-search-filter-applied').length, 1);
  }],
  ['desktop uneven alphabet groups stack continuously without grid-row gaps', async (use) => {
    const counts = [2, 4, 1, 6, 2, 3, 1, 4, 2, 1, 3, 2];
    const categories = counts.flatMap((count, index) => Array.from(
      { length: count },
      (unused, option) => `${String.fromCharCode(65 + index)} option ${option}`,
    ));
    const products = categories.map((category, index) => ({
      ...records[0], id: String(index + 10), category,
    }));
    const result = await use({ records: products });
    desktopTrigger(result.filter, 'category').click();
    const dialog = desktopDialog(result.filter);
    const sections = [...dialog.querySelectorAll('.advanced-search-filter-letter-group')];
    equal(sections.map((section) => section.querySelector('h3').textContent), [...'ABCDEFGHIJKL']);
    const first = sections[0].getBoundingClientRect();
    const second = sections[1].getBoundingClientRect();
    equal(first.left, second.left);
    const { marginBottom } = result.frame.contentWindow.getComputedStyle(sections[0]);
    const spacing = parseFloat(marginBottom);
    assert(Math.abs(second.top - first.bottom - spacing) <= 1, 'B follows A with normal spacing');
    sections.forEach((section) => {
      equal(new Set([...section.querySelectorAll('input')]
        .map((control) => Math.round(control.getBoundingClientRect().left))).size, 1);
    });
    const choices = [...dialog.querySelectorAll('input[type="checkbox"]')];
    await verifyColumnKeyboard(result, choices);
    assert(!dialog.querySelector('nav, .advanced-search-filter-alphabet'));
  }],
  ['desktop oversized groups continue in visual and native keyboard column order', async (use) => {
    const result = await use({ records: optionRecords(70) });
    await resize(result, 1065);
    desktopTrigger(result.filter, 'category').click();
    const dialog = desktopDialog(result.filter);
    const headings = [...dialog.querySelectorAll('h3')];
    equal(headings[0].textContent, 'C');
    assert(headings.length > 1);
    assert(headings.slice(1).every((heading) => heading.textContent === 'C (continued)'));
    const choices = [...dialog.querySelectorAll('input[type="checkbox"]')];
    equal(choices.length, 70);
    equal(new Set(choices.map((control) => control.value)).size, 70);
    await verifyColumnKeyboard(result, choices);
    const area = dialog.querySelector('.advanced-search-filter-all-options');
    assert(area.scrollHeight > area.clientHeight);
    assert(area.scrollWidth <= area.clientWidth);
  }],
  ['desktop search matches only normalized complete-label prefixes in the open group', async (use) => {
    const categories = [' skin-care ', 'Hair Care', 'Apple', 'Samsung', 'Body Care', 'skin-tone'];
    const brands = [' Apple ', 'Samsung', 'Apparel', 'Acme', 'Other', 'Sony'];
    const products = categories.map((category, index) => ({
      ...records[0], id: String(index + 10), category, brand: brands[index],
    }));
    const result = await use({ records: products });
    desktopTrigger(result.filter, 'category').click();
    const dialog = desktopDialog(result.filter);
    const search = dialog.querySelector('input[type="search"]');
    const choices = [...dialog.querySelectorAll('input[type="checkbox"]')];
    await selectOption(dialog, 'skin-care');
    const snapshot = result.store.getState();
    const ids = listingIds(result.block);
    const cases = [
      ['skin', ['skin-care', 'skin-tone']],
      ['  SkIn  ', ['skin-care', 'skin-tone']],
      ['kin', []], ['care', []], ['-care', []],
      ['app', ['Apple']], ['sams', ['Samsung']], ['hair c', ['Hair Care']],
    ];
    cases.forEach(([query, expected]) => {
      input(search, query);
      const visible = choices.filter((control) => !control.parentElement.hidden);
      equal(visible.map((control) => control.value), expected);
      equal(dialog.querySelector('.advanced-search-filter-options-empty').hidden, expected.length > 0);
      assert(result.store.getState() === snapshot);
      equal(listingIds(result.block), ids);
      assert(choices.find((control) => control.value === 'skin-care').checked);
    });
    input(search, '  ');
    assert(choices.every((control) => !control.parentElement.hidden));
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].every((control, index) => control === choices[index]));
    desktopTrigger(result.filter, 'brand').click();
    input(search, 'skin');
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].every((control) => control.parentElement.hidden));
    input(search, ' APP ');
    equal([...dialog.querySelectorAll('input[type="checkbox"]')]
      .filter((control) => !control.parentElement.hidden).map((control) => control.value).sort(), ['Apparel', 'Apple']);
    equal(result.store.getState().selectedCategories, ['skin-care']);
    equal(result.store.getState().selectedBrands, []);
    equal(result.control.calls, 1);
  }],
  ['desktop alphabet groups include every deduplicated option and exact catalogue counts', async (use) => {
    const categories = ['9 Other', 'Alpha', 'Zeta', '\u00c9clair', 'Beta', ' alpha ', undefined];
    const products = categories.map((category, index) => ({
      ...records[0], id: String(index + 10), category,
    }));
    const result = await use({ records: products });
    const trigger = desktopTrigger(result.filter, 'category');
    const inline = [...trigger.parentElement.querySelectorAll('input[type="checkbox"]')];
    trigger.click();
    const dialog = desktopDialog(result.filter);
    const choices = [...dialog.querySelectorAll('input[type="checkbox"]')];
    equal(choices.length, 5);
    equal(new Set(choices.map((control) => control.value.toLowerCase())).size, 5);
    inline.slice(0, 3).forEach((control) => {
      equal(choices.filter((choice) => choice.value === control.value).length, 1);
    });
    equal(inline.filter((control) => !control.parentElement.hidden).length, 3);
    equal([...dialog.querySelectorAll('h3')].map((heading) => heading.textContent), ['#', 'A', 'B', 'E', 'Z']);
    choices.forEach((control) => {
      equal(
        control.parentElement.querySelector('.advanced-search-filter-option-count').textContent,
        control.value === 'Alpha' ? '(2)' : '(1)',
      );
    });
    await selectOption(dialog, 'Alpha');
    equal(listingIds(result.block).length, 2);
    equal(choices.find((control) => control.value === 'Zeta').parentElement
      .querySelector('.advanced-search-filter-option-count').textContent, '(1)');
    equal(result.control.calls, 1);
  }],
  ['desktop popup search preserves nodes, shared criteria and hidden selections', async (use) => {
    const result = await use({ records: optionRecords(12) });
    const trigger = desktopTrigger(result.filter, 'category');
    trigger.click();
    const dialog = desktopDialog(result.filter);
    const search = dialog.querySelector('input[type="search"]');
    const choices = [...dialog.querySelectorAll('input[type="checkbox"]')];
    const snapshot = result.store.getState();
    const ids = listingIds(result.block);
    input(search, 'CATEGORY 11');
    assert(result.store.getState() === snapshot, 'Popup search never publishes filter State');
    equal(listingIds(result.block), ids);
    equal(choices.filter((control) => !control.parentElement.hidden).map((control) => control.value), ['Category 11']);
    await selectOption(dialog, 'Category 11');
    input(search, 'no such option');
    assert(choices.find((control) => control.value === 'Category 11').checked);
    assert(!dialog.querySelector('.advanced-search-filter-options-empty').hidden);
    assert(!dialog.querySelector('nav, .advanced-search-filter-alphabet'));
    await applyCriteria(result, { selectedCategories: ['Category 3'] });
    assert(choices.find((control) => control.value === 'Category 3').checked);
    input(search, '');
    assert(dialog.querySelector('.advanced-search-filter-options-empty').hidden);
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].every((control, index) => control === choices[index]));
    equal(result.filter.querySelector('.advanced-search-filter-search input').value, '');
    input(search, 'Category 3');
    dialog.querySelector('.advanced-search-filter-options-close').click();
    trigger.click();
    equal(search.value, '');
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].find((control) => control.value === 'Category 3').checked);
    input(search, 'Category 3');
    desktopTrigger(result.filter, 'brand').click();
    equal(search.value, '');
    equal(search.placeholder, 'Search Brands');
    equal(result.store.getState().selectedCategories, ['Category 3']);
    equal(result.control.calls, 1);
  }],
  ['desktop continuous columns preserve visual and native keyboard reading order', async (use) => {
    const products = optionRecords(60).map((product, index) => ({
      ...product, category: `${String.fromCharCode(65 + (index % 26))} option ${index}`,
    }));
    const result = await use({ records: products });
    desktopTrigger(result.filter, 'category').click();
    const dialog = desktopDialog(result.filter);
    const area = dialog.querySelector('.advanced-search-filter-all-options');
    const header = dialog.querySelector('.advanced-search-filter-options-header');
    const win = result.frame.contentWindow;
    const columns = area.querySelector('.advanced-search-filter-option-columns');
    equal(win.getComputedStyle(columns).columnWidth, '200px');
    assert(!header.querySelector('nav'));
    equal(header.querySelectorAll('input, button').length, 2);
    const choices = [...area.querySelectorAll('input')];
    await verifyColumnKeyboard(result, choices);
    const positions = new Set(
      choices.map((control) => Math.round(control.getBoundingClientRect().left)),
    );
    assert(positions.size >= 3);
    const snapshot = result.store.getState();
    const pageScroll = win.scrollY;
    const headerTop = header.getBoundingClientRect().top;
    area.scrollTop = area.scrollHeight;
    choices.at(-1).focus();
    assert(area.scrollTop > 0);
    equal(win.scrollY, pageScroll);
    equal(header.getBoundingClientRect().top, headerTop);
    assert(result.store.getState() === snapshot);
    input(dialog.querySelector('input[type="search"]'), 'option 59');
    assert(choices.every((control) => control.parentElement.hidden));
    assert(!dialog.querySelector('.advanced-search-filter-options-empty').hidden);
  }],
  ['desktop View all opens every option immediately and preserves selections', async (use) => {
    await [1, 3, 5].reduce(async (previous, count) => {
      await previous;
      const products = Array.from({ length: count }, (unused, index) => ({
        ...records[0], id: String(index + 10), category: `Category ${index}`, brand: `Brand ${index}`,
      }));
      const result = await use({ records: products });
      const availability = result.filter.querySelector('[data-filter-group="availability"]');
      equal(availability.querySelectorAll('input[type="checkbox"]').length, 2);
      assert(!availability.querySelector('.advanced-search-filter-expand'));
      const groups = [...result.filter.querySelectorAll(
        '[data-filter-group="category"] > .advanced-search-filter-options, [data-filter-group="brand"] > .advanced-search-filter-options',
      )];
      equal(groups.length, 2);
      await groups.reduce(async (previousGroup, options) => {
        await previousGroup;
        const labels = [...options.children];
        const expand = options.parentElement.querySelector('.advanced-search-filter-expand');
        equal(labels.filter((label) => !label.hidden).length, Math.min(3, count));
        equal(expand.hidden, count <= 3);
        if (count > 3) {
          const dialog = result.filter.querySelector('.advanced-search-filter-options-dialog');
          expand.focus();
          expand.click();
          assert(dialog.open);
          equal(dialog.dataset.filterGroup, options.parentElement.dataset.filterGroup);
          equal(expand.textContent, 'View all');
          const choices = [...dialog.querySelectorAll('input[type="checkbox"]')];
          equal(choices.length, count);
          assert(choices.every((choice) => choice.getClientRects().length));
          choices[4].click();
          await Promise.resolve();
          equal(listingIds(result.block), ['14']);
          const bounds = dialog.getBoundingClientRect();
          const anchor = options.parentElement.getBoundingClientRect();
          const top = Math.max(
            12,
            Math.min(anchor.top, result.frame.contentWindow.innerHeight - 12 - bounds.height),
          );
          assert(Math.abs(bounds.top - top) <= 1, 'Popup follows the section when chips change');
          dialog.querySelector('.advanced-search-filter-options-close').click();
          assert(!dialog.open);
          assert(result.frame.contentDocument.activeElement === expand);
          equal(labels.filter((label) => !label.hidden).length, 3);
          assert(labels[4].querySelector('input').checked);
          expand.click();
          assert(dialog.querySelectorAll('input[type="checkbox"]')[4].checked);
          dialog.querySelector('.advanced-search-filter-options-close').click();
          equal(listingIds(result.block), ['14']);
        }
      }, Promise.resolve());
    }, Promise.resolve());
  }],
  ['desktop popup supports native keyboard, outside dismissal and focus restoration', async (use) => {
    const result = await use({ records: optionRecords() });
    const win = result.frame.contentWindow;
    const doc = win.document;
    const trigger = desktopTrigger(result.filter, 'category');
    const dialog = desktopDialog(result.filter);
    const { overflow } = doc.documentElement.style;
    trigger.focus();
    if (window.pressFilterKey) await window.pressFilterKey('Enter');
    else trigger.click();
    assert(dialog.open);
    equal(dialog.getAttribute('aria-modal'), 'false');
    equal(dialog.querySelector('h2').textContent, 'Categories');
    equal(dialog.getAttribute('aria-labelledby'), dialog.querySelector('h2').id);
    equal(trigger.getAttribute('aria-controls'), dialog.id);
    equal(trigger.getAttribute('aria-haspopup'), 'dialog');
    equal(trigger.getAttribute('aria-expanded'), 'true');
    equal(dialog.querySelector('.advanced-search-filter-options-close').getAttribute('aria-label'), 'Close filter options');
    assert(!dialog.querySelector('button input, button button, label button, button a'));
    equal(doc.documentElement.style.overflow, overflow);
    const choices = [...dialog.querySelectorAll('input[type="checkbox"]')];
    assert(doc.activeElement === choices[0]);
    if (window.pressFilterKey) {
      await window.pressFilterKey('Space');
      await window.pressFilterKey('Tab');
      assert(doc.activeElement === choices[1]);
      assert(win.getComputedStyle(doc.activeElement).outlineStyle === 'solid');
      await window.pressFilterKey('Space');
      await window.pressFilterKey('Escape');
    } else {
      choices[0].click();
      choices[1].click();
      await Promise.resolve();
      dialog.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    assert(!dialog.open && doc.activeElement === trigger);
    equal(result.store.getState().selectedCategories, ['Category 0', 'Category 1']);
    trigger.click();
    await resize(result, 1100);
    assert(dialog.open, 'Reopening survives a previous native close event');
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].slice(0, 2).every((control) => control.checked));
    result.unrelated.click();
    assert(!dialog.open && doc.activeElement === trigger);
    equal(result.store.getState().selectedCategories, ['Category 0', 'Category 1']);
    equal(doc.documentElement.style.overflow, overflow);
    equal(result.control.calls, 1);
  }],
  ['switching desktop dialogs preserves Category and Brand multi-select results', async (use) => {
    const result = await use({ records: optionRecords() });
    const category = desktopTrigger(result.filter, 'category');
    const brand = desktopTrigger(result.filter, 'brand');
    const dialog = desktopDialog(result.filter);
    category.click();
    await selectOption(dialog, 'Category 4');
    await selectOption(dialog, 'Category 5');
    equal(listingIds(result.block), ['14', '15']);
    brand.click();
    await resize(result, 1100);
    assert(dialog.open && dialog.dataset.filterGroup === 'brand');
    equal(result.filter.querySelectorAll('.advanced-search-filter-options-dialog[open]').length, 1);
    equal(category.getAttribute('aria-expanded'), 'false');
    equal(brand.getAttribute('aria-expanded'), 'true');
    equal(result.store.getState().selectedCategories, ['Category 4', 'Category 5']);
    await selectOption(dialog, 'Brand 3');
    await selectOption(dialog, 'Brand 5');
    equal(result.store.getState().selectedBrands, ['Brand 3', 'Brand 5']);
    equal(listingIds(result.block), ['15']);
    category.click();
    await resize(result, 1100);
    assert(dialog.open && dialog.dataset.filterGroup === 'category');
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].slice(4).every((control) => control.checked));
    await selectOption(dialog, 'Category 5');
    equal(result.store.getState().selectedCategories, ['Category 4']);
    equal(result.store.getState().selectedBrands, ['Brand 3', 'Brand 5']);
    equal(listingIds(result.block), []);
    dialog.querySelector('.advanced-search-filter-options-close').click();
    equal(result.store.getState().selectedCategories, ['Category 4']);
    equal(result.store.getState().selectedBrands, ['Brand 3', 'Brand 5']);
    brand.click();
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].filter((control) => control.checked).length === 2);
    equal(dialog.querySelectorAll('input[type="checkbox"]').length, 6, 'All options remain available with no results');
    equal(result.control.calls, 1);
  }],
  ['desktop dialog synchronizes external selections, chips and clear-all without a draft store', async (use) => {
    const result = await use({
      records: optionRecords(),
      filters: { selectedCategories: ['Category 4'], selectedBrands: ['Brand 4'] },
    });
    const category = desktopTrigger(result.filter, 'category');
    const dialog = desktopDialog(result.filter);
    category.click();
    assert(dialog.querySelectorAll('input[type="checkbox"]')[4].checked);
    assert(result.frame.contentDocument.activeElement === dialog.querySelectorAll('input[type="checkbox"]')[4]);
    await applyCriteria(result, { selectedCategories: ['Category 0', 'Category 4'] });
    assert(dialog.querySelectorAll('input[type="checkbox"]')[0].checked && dialog.querySelectorAll('input[type="checkbox"]')[4].checked);
    const inline = category.parentElement.querySelectorAll('input');
    assert(inline[0].checked && inline[4].checked);
    equal(listingIds(result.block), ['14']);
    result.filter.querySelector('[data-filter-key="category:Category 4"]').click();
    await Promise.resolve();
    equal(result.store.getState().selectedCategories, ['Category 0']);
    equal(result.store.getState().selectedBrands, ['Brand 4']);
    category.click();
    assert(dialog.querySelectorAll('input[type="checkbox"]')[0].checked && !dialog.querySelectorAll('input[type="checkbox"]')[4].checked);
    result.store.setSort('name-desc');
    result.store.setComparisonSelected('10', true);
    result.filter.querySelector('.advanced-search-filter-clear').click();
    await Promise.resolve();
    equal(result.store.getState().selectedCategories, []);
    equal(result.store.getState().selectedBrands, []);
    equal(result.store.getState().sort, 'name-desc');
    equal(result.store.getState().comparisonIds, ['10']);
    category.click();
    assert([...dialog.querySelectorAll('input[type="checkbox"]')].every((control) => !control.checked));
    equal(dialog.querySelectorAll('input[type="checkbox"]').length, 6);
    equal(result.control.calls, 1);
  }],
  ['long desktop option lists scroll independently with readable contained labels', async (use) => {
    const products = optionRecords(70).map((product) => ({
      ...product, category: `${product.category} ${'LongOptionLabel'.repeat(8)}`,
    }));
    const result = await use({ records: products });
    const win = result.frame.contentWindow;
    const trigger = desktopTrigger(result.filter, 'category');
    trigger.click();
    const dialog = desktopDialog(result.filter);
    const area = dialog.querySelector('.advanced-search-filter-all-options');
    equal(area.querySelectorAll('input').length, 70);
    assert(area.scrollHeight > area.clientHeight);
    equal(win.getComputedStyle(area).overflowY, 'auto');
    equal(win.getComputedStyle(dialog).backgroundColor, 'rgb(255, 255, 255)');
    assert(win.getComputedStyle(dialog).boxShadow !== 'none');
    const pageScroll = win.scrollY;
    const closeTop = dialog.querySelector('.advanced-search-filter-options-close').getBoundingClientRect().top;
    area.scrollTop = area.scrollHeight;
    [...area.querySelectorAll('input')].at(-1).focus();
    assert(area.scrollTop > 0);
    equal(win.scrollY, pageScroll);
    equal(dialog.querySelector('.advanced-search-filter-options-close').getBoundingClientRect().top, closeTop);
    assert(area.scrollWidth <= area.clientWidth);
    [...area.querySelectorAll('input')].forEach((control) => {
      assert(control.tabIndex >= 0 && !control.disabled && !control.parentElement.hidden);
    });
    dialog.querySelector('.advanced-search-filter-options-close').click();
    assert(result.frame.contentDocument.activeElement === trigger);
  }],
  ['desktop dialog anchors nearby, flips at the right edge and clamps within the viewport', async (use) => {
    const result = await use({ records: optionRecords(6), config: { Layout: 'Sidebar' } });
    const win = result.frame.contentWindow;
    const doc = win.document;
    const category = desktopTrigger(result.filter, 'category');
    const dialog = desktopDialog(result.filter);
    category.click();
    let anchor = category.parentElement.getBoundingClientRect();
    let bounds = dialog.getBoundingClientRect();
    assert(Math.abs(bounds.left - anchor.right - 8) <= 1);
    assert(Math.abs(bounds.top - anchor.top) <= 1);
    await [1065, 1100, 1280].reduce(async (previous, width) => {
      await previous;
      await resize(result, width);
      bounds = dialog.getBoundingClientRect();
      assert(dialog.open);
      assert(bounds.left >= 12 && bounds.right <= doc.documentElement.clientWidth - 11);
      assert(bounds.top >= 12 && bounds.bottom <= win.innerHeight - 11);
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
    }, Promise.resolve());
    dialog.querySelector('.advanced-search-filter-options-close').click();
    result.filter.style.cssText = 'position:fixed;right:12px;top:20px;width:260px';
    category.click();
    anchor = category.parentElement.getBoundingClientRect();
    bounds = dialog.getBoundingClientRect();
    assert(bounds.right <= anchor.left - 7, 'Popup flips to the left when the right side cannot fit');
    dialog.querySelector('.advanced-search-filter-options-close').click();
    result.filter.style.top = `${win.innerHeight - 360}px`;
    category.click();
    bounds = dialog.getBoundingClientRect();
    assert(bounds.top >= 12 && bounds.bottom <= win.innerHeight - 11);
    equal(result.store.getState().selectedCategories, []);
    equal(result.control.calls, 1);
  }],
  ['desktop-to-mobile transitions preserve selections and the original mobile controls', async (use) => {
    const result = await use({ records: optionRecords(), config: { Layout: 'Sidebar' } });
    const controls = result.filter.querySelector('.advanced-search-filter-controls');
    const originalInputs = [...controls.querySelectorAll('input')];
    desktopTrigger(result.filter, 'category').click();
    await selectOption(desktopDialog(result.filter), 'Category 4');
    await [320, 375, 768].reduce(async (previous, width) => {
      await previous;
      await resize(result, width);
      assert(!desktopDialog(result.filter).open);
      assert([...result.filter.querySelectorAll('.advanced-search-filter-expand')].every((button) => button.hidden));
      result.block.querySelector('.product-listing-filter-action').click();
      const mobile = result.filter.querySelector('.advanced-search-filter-dialog');
      assert(mobile.open && mobile.contains(controls));
      result.filter.querySelector('[data-group="category"]').click();
      const category = controls.querySelector('[data-filter-group="category"]');
      assert([...category.querySelectorAll('input')].every((control) => !control.parentElement.hidden));
      assert(category.querySelectorAll('input')[4].checked);
      assert([...controls.querySelectorAll('input')].every((control, index) => control === originalInputs[index]));
      result.filter.querySelector('.advanced-search-filter-close').click();
    }, Promise.resolve());
    await resize(result, 1065);
    desktopTrigger(result.filter, 'category').click();
    assert(desktopDialog(result.filter).querySelectorAll('input[type="checkbox"]')[4].checked);
    equal(result.store.getState().selectedCategories, ['Category 4']);
    equal(result.control.calls, 1);
  }],
  ['desktop popup ownership and cleanup remain safe across instances and redecoration', async (use) => {
    const result = await use({ records: optionRecords(), config: { 'Discovery group': 'first' } });
    const second = await result.mountFilter({ 'Discovery group': 'second' });
    const firstTrigger = desktopTrigger(result.filter, 'category');
    const secondTrigger = desktopTrigger(second, 'brand');
    firstTrigger.click();
    await selectOption(desktopDialog(result.filter), 'Category 4');
    secondTrigger.click();
    assert(!desktopDialog(result.filter).open && desktopDialog(second).open);
    equal(firstTrigger.getAttribute('aria-expanded'), 'false');
    await selectOption(desktopDialog(second), 'Brand 5');
    equal(result.store.getState().selectedCategories, ['Category 4']);
    equal(result.store.getState().selectedBrands, ['Brand 5']);
    firstTrigger.click();
    assert(!desktopDialog(second).open && desktopDialog(result.filter).open);
    const parent = result.filter.parentElement;
    const removed = desktopDialog(result.filter);
    result.filter.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert(!removed.open);
    parent.append(result.filter);
    await result.redecorateFilter(result.filter);
    await result.redecorateFilter(result.filter);
    firstTrigger.click();
    assert(desktopDialog(result.filter).open);
    equal(result.filter.querySelectorAll('.advanced-search-filter-options-dialog').length, 1);
    assert(desktopDialog(result.filter).querySelectorAll('input[type="checkbox"]')[4].checked);
    result.filter.replaceChildren();
    await result.redecorateFilter(result.filter);
    assert(!removed.open);
    equal(result.store.getState().selectedCategories, ['Category 4']);
    equal(result.store.getState().selectedBrands, ['Brand 5']);
    equal(result.control.calls, 1);
  }],
  ['mobile panel reuses controls, applies immediately and restores focus and scrolling', async (use) => {
    const products = Array.from({ length: 6 }, (unused, index) => ({
      ...records[0], id: String(index + 10), category: `Category ${index}`, brand: `Brand ${index}`,
    }));
    const result = await use({ records: products, config: { Layout: 'Sidebar' } });
    const win = result.frame.contentWindow;
    const doc = win.document;
    const controls = result.filter.querySelector('.advanced-search-filter-controls');
    const sort = result.block.querySelector('select');
    await resize(result, 375);
    const trigger = result.block.querySelector('.product-listing-filter-action');
    const dialog = result.filter.querySelector('dialog');
    const { overflow } = doc.documentElement.style;
    assert(!result.block.querySelector('.product-listing-mobile-actions').hidden);
    equal(result.block.querySelectorAll('select').length, 1);
    assert(sort.closest('.product-listing-mobile-actions'));
    trigger.focus();
    trigger.click();
    assert(dialog.open && dialog.contains(controls));
    equal(dialog.querySelectorAll('.advanced-search-filter-reset').length, 1);
    assert(dialog.querySelector('.advanced-search-filter-reset').getClientRects().length);
    equal(doc.documentElement.style.overflow, 'hidden');
    assert(dialog.contains(doc.activeElement));
    if (window.pressFilterKey) {
      await window.pressFilterKey('Shift+Tab');
      assert(doc.activeElement.classList.contains('advanced-search-filter-apply'));
      await window.pressFilterKey('Tab');
      assert(doc.activeElement.classList.contains('advanced-search-filter-close'));
    }
    ['category', 'brand'].forEach((key) => {
      result.filter.querySelector(`[data-group="${key}"]`).click();
      const field = dialog.querySelector(`[data-filter-group="${key}"]`);
      const options = [...field.querySelectorAll('input[type="checkbox"]')];
      equal(options.length, 6);
      assert(options.every((checkbox) => !checkbox.parentElement.hidden));
      options[5].click();
    });
    await Promise.resolve();
    equal(result.store.getState().selectedCategories, ['Category 5']);
    equal(result.store.getState().selectedBrands, ['Brand 5']);
    equal(listingIds(result.block), ['15']);
    assert(trigger.textContent.includes('(2)'));
    result.filter.querySelector('.advanced-search-filter-apply').click();
    assert(!dialog.open && doc.activeElement === trigger);
    equal(doc.documentElement.style.overflow, overflow);
    assert(controls === result.filter.querySelector('.advanced-search-filter-controls'));
    trigger.click();
    result.filter.querySelector('[data-group="price"]').click();
    const [minimum, maximum] = controls.querySelectorAll('input[type="number"]');
    await input(minimum, '20');
    await input(maximum, '10');
    result.filter.querySelector('.advanced-search-filter-apply').click();
    assert(dialog.open && minimum.getAttribute('aria-invalid') === 'true');
    result.store.setSort('name-desc');
    result.store.setComparisonSelected('10', true);
    dialog.querySelector('.advanced-search-filter-dialog-footer button').click();
    await Promise.resolve();
    equal(result.store.getState().selectedBrands, []);
    equal(result.store.getState().selectedCategories, []);
    equal(result.store.getState().minPrice, null);
    equal(result.store.getState().sort, 'name-desc');
    equal(result.store.getState().comparisonIds, ['10']);
    if (window.pressFilterKey) await window.pressFilterKey('Escape');
    else dialog.dispatchEvent(new win.Event('cancel', { cancelable: true }));
    assert(!dialog.open && doc.activeElement === trigger);
    equal(doc.documentElement.style.overflow, overflow);
    trigger.click();
    result.filter.querySelector('.advanced-search-filter-close').click();
    assert(!dialog.open);
    equal(result.control.calls, 1);
  }],
  ['mobile group switching exposes only the selected controls without changing desktop', async (use) => {
    const result = await use({ config: { Layout: 'Sidebar' } });
    const win = result.frame.contentWindow;
    const controls = result.filter.querySelector('.advanced-search-filter-controls');
    const priceInputs = [...controls.querySelectorAll('input[type="number"]')];
    equal(priceInputs.length, 2);
    assert(priceInputs.every((control) => control.closest('[data-filter-group="price"]')));
    await [320, 375, 768].reduce(async (previous, width) => {
      await previous;
      await resize(result, width);
      result.block.querySelector('.product-listing-filter-action').click();
      ['category', 'brand', 'price', 'brand', 'category', 'price'].forEach((selected) => {
        result.filter.querySelector(`[data-group="${selected}"]`).click();
        ['category', 'brand', 'price'].forEach((key) => {
          const field = controls.querySelector(`[data-filter-group="${key}"]`);
          equal(win.getComputedStyle(field).display === 'none', key !== selected);
          field.querySelectorAll('input').forEach((control) => {
            equal(control.getClientRects().length > 0, key === selected);
          });
        });
        equal(controls.querySelectorAll('input[type="number"]').length, 2);
        priceInputs.forEach((control, index) => {
          assert(controls.querySelectorAll('input[type="number"]')[index] === control);
          equal(control.getClientRects().length > 0, selected === 'price');
        });
      });
      result.filter.querySelector('.advanced-search-filter-close').click();
    }, Promise.resolve());
    await resize(result, 1065);
    ['category', 'brand', 'price'].forEach((key) => {
      const field = controls.querySelector(`[data-filter-group="${key}"]`);
      assert(field.getClientRects().length > 0);
      assert(win.getComputedStyle(field).display !== 'none');
    });
    assert(priceInputs.every((control) => control.getClientRects().length > 0));
    equal(result.control.calls, 1);
  }],
  ['mobile resizing and removal release the modal without losing controls or state', async (use) => {
    const result = await use({ config: { Layout: 'Sidebar' } });
    const win = result.frame.contentWindow;
    const controls = result.filter.querySelector('.advanced-search-filter-controls');
    const sort = result.block.querySelector('select');
    const { overflow } = win.document.documentElement.style;
    await resize(result, 320);
    const trigger = result.block.querySelector('.product-listing-filter-action');
    trigger.click();
    await selectOption(result.filter, 'Computers');
    await resize(result, 1065);
    assert(!result.filter.querySelector('dialog').open);
    equal(win.document.documentElement.style.overflow, overflow);
    assert(controls.closest('details').open);
    assert(sort.closest('.product-listing-toolbar'));
    equal(result.store.getState().selectedCategories, ['Computers']);
    await resize(result, 768);
    trigger.click();
    assert(result.filter.querySelector('dialog').open);
    result.filter.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    equal(win.document.documentElement.style.overflow, overflow);
    assert(result.block.querySelector('.product-listing-mobile-actions').hidden);
    assert(sort.closest('.product-listing-toolbar'));
    equal(result.store.getState().selectedCategories, ['Computers']);
    equal(result.control.calls, 1);
  }],
  ['responsive boundaries preserve grid geometry, sorting and bottom-bar clearance', async (use) => {
    const products = Array.from({ length: 8 }, (unused, index) => ({
      ...records[0],
      id: String(index + 10),
      name: `Long product name ${index}`,
      image: '/icons/search.svg',
    }));
    const result = await use({
      records: products,
      pageSize: 8,
      config: { Layout: 'Sidebar' },
    });
    const win = result.frame.contentWindow;
    const doc = win.document;
    await [320, 449, 450, 768, 900, 1064, 1065, 1280].reduce(async (previous, width) => {
      await previous;
      await resize(result, width);
      win.scrollTo(0, 0);
      const bar = result.block.querySelector('.product-listing-mobile-actions');
      equal(bar.hidden, width >= 1065);
      equal(result.block.querySelectorAll('select').length, 1);
      assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
      const cards = [...result.block.querySelectorAll('.product-listing-item')];
      const list = result.block.querySelector('.product-listing-products');
      assert(list.scrollWidth <= list.clientWidth);
      let columns = 3;
      if (width < 1065) columns = width < 450 ? 1 : 2;
      const rowTops = new Set(cards.map((card) => card.getBoundingClientRect().top));
      equal(rowTops.size, Math.ceil(8 / columns));
      if (width < 1065) {
        cards.slice(columns).forEach((card, index) => {
          assert(card.getBoundingClientRect().top > cards[index].getBoundingClientRect().bottom);
        });
        assert(bar.getBoundingClientRect().bottom <= win.innerHeight + 1);
        cards.forEach((card) => {
          const media = card.querySelector('.product-listing-media').getBoundingClientRect();
          assert(Math.abs(media.width / media.height - 4 / 3) < 0.02);
        });
        win.scrollTo(0, doc.documentElement.scrollHeight);
        const last = cards[cards.length - 1].getBoundingClientRect();
        assert(last.bottom <= bar.getBoundingClientRect().top + 1);
      }
    }, Promise.resolve());
    equal(result.control.calls, 1);
  }],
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
    equal(result.filter.querySelectorAll('input[type="checkbox"]').length, 7);
    equal(result.control.calls, 2);
  }],
  ['an empty catalogue has no options and leaves the empty-result message to the listing', async (use) => {
    const result = await use({ records: [] });
    equal(result.filter.querySelectorAll('input[type="checkbox"]').length, 2);
    equal(result.filter.querySelectorAll('.advanced-search-filter-group > .advanced-search-filter-options p').length, 2);
    assert(desktopDialog(result.filter).querySelector('.advanced-search-filter-options-empty').hidden);
    equal(result.filter.querySelector('.advanced-search-filter-status').textContent, '');
    assert(result.block.querySelector('.product-listing-status').textContent.includes('No products'));
  }],
  ['every active criterion is independently removable without changing the others', async (use) => {
    const result = await use();
    await applyCriteria(result, {
      searchQuery: 'Acme',
      selectedCategories: ['Computers', 'Displays'],
      selectedBrands: ['Acme', 'Other'],
      minPrice: 0,
      maxPrice: 1200,
    });
    const keys = ['search', 'category:Computers', 'category:Displays', 'brand:Acme',
      'brand:Other', 'minPrice', 'maxPrice'];
    equal(result.filter.querySelectorAll('[data-filter-key]').length, 7);
    await keys.reduce(async (previous, key, index) => {
      await previous;
      const button = [...result.filter.querySelectorAll('[data-filter-key]')]
        .find((control) => control.dataset.filterKey === key);
      button.focus();
      button.click();
      await Promise.resolve();
      equal(result.filter.querySelectorAll('[data-filter-key]').length, 6 - index);
      assert(!result.filter.contains(button));
      assert(result.filter.contains(result.filter.ownerDocument.activeElement));
    }, Promise.resolve());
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
    await applyCriteria(result, { selectedBrands: ['Acme'], minPrice: 0, maxPrice: 1000 });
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
    await selectOption(result.filter, 'Computers');
    const panel = result.filter.querySelector('details');
    panel.open = false;
    equal(result.store.getState().selectedCategories, ['Computers']);
    equal(listingIds(result.block), [five, one]);
    result.filter.querySelector('[data-filter-key]').click();
    await Promise.resolve();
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
    await applyCriteria(result, { searchQuery: 'Portable' });
    equal(listingIds(result.block), [one]);
    assert(result.filter.querySelector('[data-filter-group="price"] legend')
      .textContent.includes('USD'));
    assert(result.unrelated.parentElement === result.unrelatedParent);
    equal(result.control.calls, 1);
  }],
  ['stacked layout and canonical USD thresholds survive listing currency replacement', async (use) => {
    const result = await use({ currency: 'EUR' });
    assert(!result.filter.closest('.product-discovery-pair'));
    await applyCriteria(result, { minPrice: 100 });
    const minimum = () => result.filter.querySelector('[data-filter-key="minPrice"]').textContent;
    assert(minimum().includes(new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(100)));
    result.block.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const legend = result.filter.querySelector('[data-filter-group="price"] legend');
    assert(!legend.textContent.includes('EUR'));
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
    equal(result.filter.querySelectorAll('.advanced-search-filter-search input').length, 1);
    equal(result.filter.querySelectorAll('.advanced-search-filter-option-search').length, 1);
    const parent = result.filter.parentElement;
    result.filter.remove();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await applyCriteria(result, { searchQuery: 'Desk' });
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
    await Promise.resolve();
    equal(result.store.getState().searchQuery, 'PORTABLE LAPTOP');
    equal(listingIds(result.block), [one]);
    equal(queries, ['', 'PORTABLE LAPTOP']);
    equal(clock.pending(), 0);
    assert(search.ownerDocument.activeElement === search);
    equal(search.value, '  PORTABLE LAPTOP  ');
    equal(result.control.calls, 1);
    unsubscribe();
    await ['Acme', 'Computers', 'workstation'].reduce(async (previous, query) => {
      await previous;
      input(search, query);
      clock.tick(300);
      await Promise.resolve();
      equal(listingIds(result.block), []);
    }, Promise.resolve());
  }],
  ['other filters and sorting apply immediately without overwriting a pending search draft', async (use) => {
    const result = await use();
    const clock = searchClock(result.frame);
    const search = result.filter.querySelector('input[type="search"]');
    input(search, '  LAPTOP  ');
    await selectOption(result.filter, 'Computers');
    equal(listingIds(result.block), [five, one]);
    await selectOption(result.filter, 'Acme');
    const [minimum, maximum] = result.filter.querySelectorAll('input[type="number"]');
    await input(minimum, '100');
    await input(maximum, '1000');
    equal(listingIds(result.block), [five]);
    result.store.setSort('rating-desc');
    result.store.setComparisonSelected(one, true);
    equal(search.value, '  LAPTOP  ');
    equal(result.store.getState().searchQuery, '');
    equal(clock.pending(), 1);
    clock.tick(300);
    await Promise.resolve();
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
    await applyCriteria(result, { searchQuery: 'Acme' });
    input(search, '');
    clock.tick(299);
    equal(result.store.getState().searchQuery, 'Acme');
    clock.tick(1);
    equal(result.store.getState().searchQuery, '');
    await Promise.resolve();
    equal(listingIds(result.block).length, 5);
    input(search, 'Travel');
    result.filter.querySelector('.advanced-search-filter-clear').click();
    await Promise.resolve();
    equal(clock.pending(), 0);
    equal(search.value, '');
    clock.tick(300);
    equal(result.store.getState().searchQuery, '');
    await applyCriteria(result, { searchQuery: 'Acme' });
    input(search, 'Portable');
    result.filter.querySelector('[data-filter-key="search"]').click();
    await Promise.resolve();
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
    await applyCriteria(result, { searchQuery: 'Desk' });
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
    await Promise.resolve();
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
    const expected = [
      'Accessories', 'Computers', 'Displays', 'Acme', 'Other', 'in-stock', 'out-of-stock',
    ];
    equal(values(), expected);
    input(result.filter.querySelector('input[type="search"]'), 'Portable');
    clock.tick(300);
    await Promise.resolve();
    equal(listingIds(result.block), [one]);
    equal(values(), expected);
  }],
  ['multi-select groups use existing OR and AND filtering', async (use) => {
    const result = await use();
    await selectOption(result.filter, 'Computers');
    await selectOption(result.filter, 'Displays');
    equal(listingIds(result.block), [two, five, one]);
    await selectOption(result.filter, 'Other');
    equal(listingIds(result.block), []);
    assert(result.block.querySelector('.product-listing-status').textContent.includes('match your filters'));
    equal(result.control.calls, 1);
  }],
  ['inclusive price bounds and invalid drafts use shared validation', async (use) => {
    const result = await use();
    const [minimum, maximum] = result.filter.querySelectorAll('input[type="number"]');
    await input(maximum, '300');
    equal(listingIds(result.block), [three, two]);
    await input(minimum, '300');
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

tests.push(
  ['availability options preserve stock rules, counts and selections', async (use) => {
    const result = await use({
      config: { Layout: 'Sidebar', 'Visible filters': 'Category, Brand, Price' },
      records: records.map((product, index) => ({
        ...product,
        ...(index === 1 ? { availability: false } : {}),
        ...(index === 2 ? { availability: true, stock: 0 } : {}),
        ...(index === 3 ? { availability: true } : {}),
        ...(index === 4 ? { stock: 5 } : {}),
      })),
    });
    const group = result.filter.querySelector('[data-filter-group="availability"]');
    const controls = group.parentElement;
    equal([...controls.children].filter((element) => element.tagName === 'FIELDSET')
      .map((element) => element.dataset.filterGroup), ['category', 'brand', 'price', 'availability']);
    equal(group.querySelector('legend').textContent, 'Availability');
    assert(!group.querySelector('button'), 'Availability must not have a View all action');
    const counts = () => [...group.querySelectorAll('.advanced-search-filter-option-count')]
      .map((badge) => badge.textContent);
    equal(counts(), ['(3)', '(2)']);
    result.store.setComparisonSelected(two, true);
    equal(listingIds(result.block), [three, two, five, one, four]);
    await selectOption(group, 'in-stock');
    equal(listingIds(result.block), [five, one, four]);
    await selectOption(group, 'out-of-stock');
    equal(listingIds(result.block), [three, two, five, one, four]);
    await selectOption(group, 'in-stock');
    equal(listingIds(result.block), [three, two]);
    await selectOption(group, 'out-of-stock');
    equal(listingIds(result.block), [three, two, five, one, four]);
    await applyCriteria(result, {
      searchQuery: 'portable',
      selectedCategories: ['Computers'],
      selectedBrands: ['Acme'],
      minPrice: 1000,
      maxPrice: 1200,
      selectedAvailability: ['in-stock'],
    });
    equal(listingIds(result.block), [one]);
    equal(counts(), ['(3)', '(2)']);
    await applyCriteria(result, { selectedAvailability: ['out-of-stock'] });
    equal(listingIds(result.block), []);
    assert(result.block.querySelector('.product-listing-status').textContent.includes('match your filters'));
    equal(result.store.getState().comparisonIds, [two]);
    equal(result.control.calls, 1);
  }],
  ['availability chips and mobile controls synchronize shared state', async (use) => {
    const result = await use({
      pageSize: 1,
      config: { Layout: 'Sidebar' },
      records: records.map((product, index) => ({
        ...product, ...(index === 1 ? { availability: false } : {}),
      })),
    });
    const group = result.filter.querySelector('[data-filter-group="availability"]');
    const choices = [...group.querySelectorAll('input')];
    result.store.setComparisonSelected(two, true);
    result.block.querySelector('[data-action="next"]').click();
    equal(result.block.querySelector('[aria-current="page"]').dataset.page, '2');
    await selectOption(group, 'in-stock');
    equal(result.block.querySelector('[aria-current="page"]').dataset.page, '1');
    const chip = result.filter.querySelector('[data-filter-key="availability:in-stock"]');
    assert(chip.textContent.includes('Availability: In stock'));
    equal(chip.getAttribute('aria-label'), 'Remove Availability: In stock');
    chip.click();
    await Promise.resolve();
    equal(result.store.getState().selectedAvailability, []);
    await selectOption(group, 'in-stock');
    await selectOption(group, 'out-of-stock');
    result.filter.querySelector('[data-filter-key="availability:out-of-stock"]').click();
    await Promise.resolve();
    equal(result.store.getState().selectedAvailability, ['in-stock']);
    result.filter.querySelector('.advanced-search-filter-clear').click();
    equal(result.store.getState().selectedAvailability, []);
    await [320, 768].reduce(async (previous, width) => {
      await previous;
      await resize(result, width);
      result.block.querySelector('.product-listing-filter-action').click();
      const dialog = result.filter.querySelector('.advanced-search-filter-dialog');
      equal(
        [...dialog.querySelectorAll('[data-group]')].map((button) => button.dataset.group),
        ['category', 'brand', 'price', 'availability'],
      );
      dialog.querySelector('[data-group="availability"]').click();
      assert(choices.every((control) => control.getClientRects().length > 0));
      assert(choices.every((control) => (
        control.parentElement.getBoundingClientRect().height >= 43.9
      )));
      choices[1].click();
      equal(result.store.getState().selectedAvailability, ['out-of-stock']);
      equal(dialog.querySelector('[data-group="availability"]').lastElementChild.textContent, '1');
      assert(dialog.scrollWidth <= dialog.clientWidth + 1, 'Mobile dialog has horizontal overflow');
      dialog.querySelector('.advanced-search-filter-reset').click();
      equal(result.store.getState().selectedAvailability, []);
      choices[0].click();
      dialog.querySelector('.advanced-search-filter-apply').click();
      assert(!dialog.open);
      await resize(result, 1065);
      assert(choices[0].checked && !choices[1].checked);
      assert([...group.querySelectorAll('input')].every((control, index) => control === choices[index]));
      result.filter.querySelector('.advanced-search-filter-clear').click();
    }, Promise.resolve());
    equal(result.store.getState().comparisonIds, [two]);
    equal(result.control.calls, 1);
  }],
  ['availability resets effective mobile batches and preserves commerce', async (use) => {
    const products = Array.from({ length: 48 }, (unused, index) => ({
      ...records[0], id: String(index + 10), stock: index % 2 ? 0 : 10,
    }));
    const result = await use({ records: products, config: { Layout: 'Sidebar' } });
    result.frame.contentWindow.IntersectionObserver = undefined;
    result.block.querySelector('.product-listing-views').lastElementChild.click();
    result.store.setComparisonSelected(products[1].id, true);
    result.store.addToCart(products[0].id, 1);
    const { cart, selectedCurrency } = result.store.getState();
    await resize(result, 375);
    const more = result.block.querySelector('.product-listing-load-more');
    assert(!more.hidden, 'Native progressive-loading fallback should be available');
    equal(listingIds(result.block).length, 8);
    more.click();
    equal(listingIds(result.block).length, 16);
    await applyCriteria(result, { selectedAvailability: ['in-stock'] });
    equal(listingIds(result.block), products.filter((product) => product.stock > 0)
      .slice(0, 8).map((product) => product.id));
    more.click();
    equal(listingIds(result.block).length, 16);
    await applyCriteria(result, { selectedAvailability: ['out-of-stock', 'in-stock'] });
    equal(listingIds(result.block), products.slice(0, 8).map((product) => product.id));
    more.click();
    await applyCriteria(result, { selectedAvailability: [] });
    equal(listingIds(result.block).length, 16, 'Both and neither must preserve the effective batch');
    await applyCriteria(result, { selectedAvailability: ['out-of-stock'] });
    equal(listingIds(result.block), products.filter((product) => product.stock === 0)
      .slice(0, 8).map((product) => product.id));
    more.click();
    result.store.clearFilters();
    await Promise.resolve();
    equal(listingIds(result.block), products.slice(0, 8).map((product) => product.id));
    equal(result.store.getState().comparisonIds, [products[1].id]);
    assert(result.store.getState().cart === cart);
    equal(result.store.getState().selectedCurrency, selectedCurrency);
    equal(result.block.dataset.view, 'list');
    equal(result.control.calls, 1);
  }],
  ['availability retains two zero-count choices for an empty catalogue', async (use) => {
    const result = await use({ records: [], config: { 'Visible filters': '' } });
    const group = result.filter.querySelector('[data-filter-group="availability"]');
    assert(!group.hidden && !group.disabled);
    equal([...group.querySelectorAll('.advanced-search-filter-option-count')]
      .map((badge) => badge.textContent), ['(0)', '(0)']);
    equal(group.querySelectorAll('input[type="checkbox"]').length, 2);
    assert(!group.querySelector('button'));
    await selectOption(group, 'out-of-stock');
    assert(result.block.querySelector('.product-listing-status').textContent.includes('No products'));
    result.filter.querySelector('.advanced-search-filter-clear').click();
    equal(result.store.getState().selectedAvailability, []);
    equal(result.control.calls, 1);
  }],
);

tests.push(
  ['Event Bus: authoritative changes update independent views exactly once', async (use) => {
    const result = await use();
    const win = result.frame.contentWindow;
    const { applicationEvents, APPLICATION_EVENTS } = result.events;
    const facts = [];
    const off = applicationEvents.subscribe(APPLICATION_EVENTS.FILTERS_CHANGED, (payload) => {
      facts.push(payload);
    });
    const counts = [0, 0, 0, 0];
    const cleanups = counts.map((unused, index) => result.subscribeDiscoveryView(() => {
      counts[index] += 1;
    }, ['products', 'status']));
    equal(counts, [1, 1, 1, 1]);
    counts.fill(0);
    const renders = [];
    const observer = new win.MutationObserver((mutations) => renders.push(...mutations));
    observer.observe(result.block, { attributes: true, attributeFilter: ['aria-busy'] });
    result.store.applyFilters({ searchQuery: 'Laptop', selectedBrands: ['Acme'] });
    equal(facts.length, 0);
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    equal(facts.length, 1);
    equal(facts[0].changedKeys, ['searchQuery', 'selectedBrands']);
    equal(facts[0].source, source);
    equal(counts, [1, 1, 1, 1]);
    equal(renders.length, 1);
    equal(result.block.querySelector('.product-listing-count').textContent, '1-2 of 2 products');
    equal(result.filter.querySelectorAll('.advanced-search-filter-active button').length, 2);
    result.store.applyFilters({ searchQuery: ' Laptop ', selectedBrands: ['Acme'] });
    try { result.store.applyFilters({ minPrice: -1 }); } catch { /* Expected invalid criteria. */ }
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    equal(facts.length, 1);
    equal(renders.length, 1);
    result.filter.querySelector('[data-filter-key="brand:Acme"]').click();
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    equal(facts[1].changedKeys, ['selectedBrands']);
    result.filter.querySelector('.advanced-search-filter-clear').click();
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    equal(facts[2].changedKeys, ['searchQuery']);
    cleanups.forEach((cleanup) => { cleanup(); cleanup(); });
    counts.fill(0);
    result.store.applyFilters({ searchQuery: 'Desk' });
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    equal(counts, [0, 0, 0, 0]);
    observer.disconnect();
    off();
  }],
  ['Event Bus: reusable count and summary render outside discovery blocks and clean up', async (use) => {
    const result = await use();
    const doc = result.frame.contentDocument;
    const win = result.frame.contentWindow;
    const { default: createResultCount } = await import('../components/result-count/result-count.js');
    const { default: createFilterSummary } = await import('../components/filter-summary/filter-summary.js');
    const { selectProducts } = await import('../scripts/selectors/product-selectors.js');
    const count = createResultCount({ document: doc });
    const summary = createFilterSummary({
      document: doc, onClear: () => result.store.clearFilters(),
    });
    const host = doc.createElement('aside');
    host.append(count.element, summary.element);
    doc.body.append(host);
    summary.connect();
    summary.connect();
    const offCount = result.subscribeDiscoveryView((snapshot) => count.update({
      status: snapshot.status, total: selectProducts(snapshot).length,
    }), ['products', 'status']);
    const offSummary = result.subscribeDiscoveryView((snapshot) => summary.update({
      items: snapshot.searchQuery ? [{
        key: 'search',
        label: `Search: ${snapshot.searchQuery}`,
        onRemove: () => result.store.applyFilters({ searchQuery: '' }),
      }] : [],
      disabled: false,
      tabIndex: 0,
    }), ['status']);
    equal(count.element.textContent, '5 products');
    result.store.applyFilters({ searchQuery: 'Laptop' });
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    equal(count.element.textContent, '2 products');
    equal(summary.active.children.length, 1);
    const standaloneStyle = win.getComputedStyle(summary.active.querySelector('button'));
    const inlineStyle = win.getComputedStyle(result.filter.querySelector('[data-filter-key="search"]'));
    ['backgroundColor', 'borderColor', 'borderRadius', 'fontWeight', 'minHeight', 'padding']
      .forEach((property) => equal(standaloneStyle[property], inlineStyle[property]));
    summary.active.querySelector('button').focus();
    summary.active.querySelector('button').click();
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    equal(result.store.getState().searchQuery, '');
    assert(doc.activeElement === summary.clear);
    result.store.applyFilters({ searchQuery: 'Desk' });
    await new Promise((resolve) => { win.setTimeout(resolve, 0); });
    summary.disconnect();
    summary.disconnect();
    summary.clear.click();
    equal(result.store.getState().searchQuery, 'Desk');
    offCount();
    offSummary();
    host.remove();
  }],
);

async function runTests() {
  const summary = { passed: 0, failed: 0, failures: [] };
  const results = document.getElementById('test-results');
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
    results.append(row);
  }, Promise.resolve());
  window.testResults = summary;
  document.title = `${summary.passed} passed, ${summary.failed} failed`;
}

if (new URLSearchParams(window.location.search).has('preview')) {
  const sourceKey = document.createElement('meta');
  sourceKey.name = 'custom-meta-key';
  sourceKey.content = 'product-source';
  const sourceValue = document.createElement('meta');
  sourceValue.name = 'custom-meta-value';
  sourceValue.content = source;
  document.head.append(sourceKey, sourceValue);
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
