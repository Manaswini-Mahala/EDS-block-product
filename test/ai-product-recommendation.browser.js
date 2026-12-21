import decorate from '../blocks/ai-product-recommendation/ai-product-recommendation.js';

const authored = [
  'Find the right product for you',
  "Tell us what you're looking for...",
  'Search',
  'Try filters like',
  'Under \u20b910,000',
  'High performance',
  'Best value for money',
  'For students',
];

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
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

function fixture(values = authored) {
  const block = element('div');
  block.className = 'ai-product-recommendation';
  values.forEach((value) => {
    const row = element('div');
    row.append(element('div', value));
    block.append(row);
  });
  document.getElementById('fixture').append(block);
  return block;
}

const tests = [
  ['blank positional rows, extra cells and many suggestions do not invent or shift content', async () => {
    const suggestions = Array.from({ length: 24 }, (unused, index) => `Suggestion ${index + 1}`);
    const block = fixture(['', '', 'An authored action', '', ...suggestions]);
    block.children[4].append(element('div', 'Extra authored cell'));
    decorate(block);
    assert(!block.querySelector('h2, input, p'));
    equal(block.querySelector('button').textContent, 'An authored action');
    equal(block.querySelectorAll('li').length, 24);
    equal(block.querySelector('li').textContent, 'Suggestion 1 Extra authored cell');
    equal(block.querySelectorAll('li[role="button"][tabindex="0"]').length, 24);
  }],
  ['desktop, tablet, mobile and long authored values remain contained and responsive', async () => {
    const frame = element('iframe');
    frame.title = 'Isolated recommendation UI layout test';
    frame.style.cssText = 'position:fixed;left:-10000px;width:1280px;height:900px';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    frame.src = './ai-product-recommendation.html?fixture';
    document.body.append(frame);
    await loaded;
    try {
      const block = frame.contentWindow.recommendationFixture();
      frame.contentWindow.decorateRecommendation(block);
      const field = block.querySelector('.ai-product-recommendation-field');
      const button = block.querySelector('button');
      const suggestions = block.querySelector('.ai-product-recommendation-suggestions');
      const validate = () => {
        const root = frame.contentDocument.documentElement;
        assert(root.scrollWidth <= root.clientWidth, `Overflow: ${root.scrollWidth} > ${root.clientWidth}`);
        const parent = block.getBoundingClientRect();
        [field, button, suggestions, ...block.querySelectorAll('li')].forEach((node) => {
          const box = node.getBoundingClientRect();
          assert(box.right <= parent.right + 1 && box.bottom <= parent.bottom + 1, 'Content exceeds block');
        });
      };
      validate();
      assert(field.getBoundingClientRect().right <= button.getBoundingClientRect().left);
      assert(button.getBoundingClientRect().right <= suggestions.getBoundingClientRect().left);
      block.querySelector('h2').textContent = 'LongHeading'.repeat(35);
      button.textContent = 'LongAction'.repeat(25);
      block.querySelectorAll('li').forEach((chip) => { chip.textContent = 'LongSuggestion'.repeat(20); });
      const list = block.querySelector('ul');
      Array.from({ length: 16 }, (unused, index) => index).forEach((index) => {
        const chip = frame.contentDocument.createElement('li');
        chip.textContent = `Additional long suggestion ${index + 1}`;
        list.append(chip);
      });
      await [1280, 768, 390, 320, 640].reduce(async (previous, width) => {
        await previous;
        frame.style.width = `${width}px`;
        await new Promise((resolve) => {
          frame.contentWindow.requestAnimationFrame(() => {
            frame.contentWindow.requestAnimationFrame(resolve);
          });
        });
        validate();
        if (width < 600) {
          assert(field.getBoundingClientRect().bottom <= button.getBoundingClientRect().top);
        }
      }, Promise.resolve());
    } finally {
      frame.remove();
    }
  }],
  ['text and input boundary colors meet contrast requirements', async () => {
    const luminance = (color) => color.map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    }).reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const contrast = (first, second) => (Math.max(luminance(first), luminance(second)) + 0.05)
      / (Math.min(luminance(first), luminance(second)) + 0.05);
    const block = fixture();
    decorate(block);
    const field = block.querySelector('.ai-product-recommendation-field');
    const border = getComputedStyle(field).borderTopColor.match(/\d+/g).map(Number);
    [[236, 211, 255], [232, 220, 255], [223, 208, 255], [255, 255, 255]]
      .forEach((background) => {
        assert(contrast([33, 9, 61], background) >= 4.5);
        assert(contrast(border, background) >= 3);
      });
    assert(contrast([255, 255, 255], [133, 0, 223]) >= 4.5);
    assert(contrast([74, 50, 100], [255, 255, 255]) >= 4.5);
  }],
  ['renders authored labels and keyboard-accessible suggestions without a form', async () => {
    const block = fixture();
    decorate(block);
    equal(block.querySelector('h2').textContent, authored[0]);
    equal(block.querySelector('input').placeholder, authored[1]);
    equal(block.querySelector('button').textContent, authored[2]);
    equal(block.querySelector('.ai-product-recommendation-suggestions p').textContent, authored[3]);
    equal([...block.querySelectorAll('li')].map((chip) => chip.textContent), authored.slice(4));
    assert(!block.querySelector('form'));
    assert(!block.querySelector('li button, li a'));
    equal(block.querySelectorAll('li[role="button"][tabindex="0"]').length, 4);
    equal(block.querySelector('.ai-product-recommendation-results').getAttribute('aria-live'), 'polite');
  }],
  ['input and query-dependent button have accessible names and keyboard focus', async () => {
    const block = fixture();
    decorate(block);
    const input = block.querySelector('input');
    const button = block.querySelector('button');
    equal(input.getAttribute('aria-label'), authored[1]);
    equal(button.type, 'button');
    assert(button.disabled);
    input.value = 'student';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    equal(button.getAttribute('aria-disabled'), 'false');
    assert(!button.disabled);
    const style = getComputedStyle(button);
    equal(style.fontSize, '14px');
    equal(style.fontWeight, '500');
    equal(style.paddingTop, '8px');
    equal(style.paddingRight, '12px');
    equal(style.borderRadius, '6px');
    equal(style.cursor, 'pointer');
    input.focus();
    assert(document.activeElement === input);
    button.focus();
    assert(document.activeElement === button);
    block.querySelectorAll('[aria-hidden="true"]').forEach((icon) => {
      assert(!icon.querySelector('button, input, a'));
    });
  }],
  ['typing stays local; Enter, Search and suggestions reuse the shared catalogue', async () => {
    const frame = element('iframe');
    frame.title = 'Isolated recommendation interaction test';
    frame.style.cssText = 'width:1100px;height:900px';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    const source = new URLSearchParams(window.location.search).get('source') || 'local';
    frame.src = `./product-listing.html?fixture&source=${source}`;
    document.body.append(frame);
    await loaded;
    try {
      const win = frame.contentWindow;
      const result = await win.setupListing([
        { id: source === 'local' ? 'one' : '1', name: 'Student laptop', price: 20 },
        {
          id: source === 'local' ? 'two' : '2', name: 'Desk lamp', price: 10, description: 'Student desk',
        },
      ], { noListing: true });
      const block = await result.mountRecommendation([
        ...authored.slice(0, 4), 'student under $25', ...authored.slice(5),
      ]);
      const originalUrl = win.location.href;
      const waitForCards = (count) => result.waitFor(
        () => block.querySelectorAll('article').length === count
          && !block.querySelector('.ai-product-recommendation-loading'),
        `Recommendations did not reach ${count} cards`,
      );
      const input = block.querySelector('input');
      input.value = 'student';
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
      equal(result.control.calls, 0);
      input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitForCards(2);
      input.value = 'laptop';
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
      block.querySelector('button').click();
      await waitForCards(1);
      equal(block.querySelector('h3').textContent, 'Student laptop');
      block.querySelector('li').click();
      await waitForCards(2);
      equal(result.control.calls, 1);
      equal(result.control.unexpected, []);
      equal(input.value, 'student under $25');
      equal(win.location.href, originalUrl);
      equal(block.querySelectorAll('input').length, 1);
      equal(block.querySelectorAll('ul').length, 1);
      equal(block.querySelector('[aria-live]').getAttribute('aria-live'), 'polite');
      assert(!block.querySelector('form'));
    } finally {
      frame.remove();
    }
  }],
  ['empty and optional content remains absent without invented fallback copy', async () => {
    const empty = fixture([]);
    decorate(empty);
    equal(empty.textContent, '');
    assert(!empty.querySelector('input, button, h2, ul'));
    const partial = fixture(['', '', '', '', 'One authored suggestion', '']);
    decorate(partial);
    equal(partial.textContent, 'One authored suggestion');
    assert(!partial.querySelector('input, button, h2, p'));
    const headingOnly = fixture(['An authored heading']);
    decorate(headingOnly);
    equal(headingOnly.querySelector('input').placeholder, '');
    equal(headingOnly.querySelector('input').getAttribute('aria-label'), 'An authored heading');
    assert(!headingOnly.querySelector('button, ul'));
  }],
  ['preserves authored heading semantics and treats configuration text safely', async () => {
    const block = fixture(['', '<img src=x onerror=alert(1)>', 'Search', 'Try', '<script>bad()</script>']);
    const heading = element('h3');
    const emphasis = element('em', 'An authored heading');
    heading.append(emphasis);
    block.firstElementChild.firstElementChild.append(heading);
    decorate(block);
    assert(block.querySelector('h3') === heading);
    assert(block.querySelector('em') === emphasis);
    equal(block.querySelector('input').placeholder, '<img src=x onerror=alert(1)>');
    equal(block.querySelector('li').textContent, '<script>bad()</script>');
    assert(!block.querySelector('script, img'));
  }],
  ['multiple instances, repeated decoration and fresh authoring remain independent', async () => {
    const first = fixture();
    const second = fixture(['Another heading', 'Another placeholder', 'Another action']);
    decorate(first);
    decorate(second);
    first.querySelector('input').value = 'Local input value';
    decorate(first);
    equal(first.querySelectorAll('input').length, 1);
    equal(first.querySelector('input').value, 'Local input value');
    equal(second.querySelector('input').value, '');
    first.replaceChildren();
    decorate(first);
    equal(first.textContent, '');
    equal(second.querySelector('h2').textContent, 'Another heading');
  }],
];

async function runTests() {
  const summary = { passed: 0, failed: 0, failures: [] };
  const results = document.getElementById('test-results');
  await tests.reduce(async (previous, [name, run]) => {
    await previous;
    const row = element('li');
    try {
      await run();
      summary.passed += 1;
      row.textContent = `PASS: ${name}`;
    } catch (error) {
      summary.failed += 1;
      summary.failures.push({ name, message: error.message });
      row.textContent = `FAIL: ${name}: ${error.message}`;
    } finally {
      document.getElementById('fixture').replaceChildren();
    }
    results.append(row);
  }, Promise.resolve());
  window.testResults = summary;
  document.title = `${summary.passed} passed, ${summary.failed} failed`;
}

const parameters = new URLSearchParams(window.location.search);
if (parameters.has('fixture')) {
  document.querySelector('.default-content-wrapper').remove();
  window.recommendationFixture = fixture;
  window.decorateRecommendation = decorate;
} else if (parameters.has('preview')) {
  document.querySelector('.default-content-wrapper').remove();
  decorate(fixture());
  document.title = 'AI Product Recommendation UI Preview';
} else {
  await runTests();
}
