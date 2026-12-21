import createProductCard from '../components/product-card/product-card.js';

const product = Object.freeze({
  id: 'standalone',
  name: 'Standalone product',
  description: 'A product rendered without a discovery block or global page stylesheet.',
  category: 'Example',
  brand: 'Fixture',
  image: new URL('../icons/cart.svg', import.meta.url).href,
  price: 10,
  rating: 4.5,
  availability: true,
  sourceCurrency: 'USD',
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(condition) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('Timed out waiting for standalone cards.');
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
}

function card(presentation, options = {}, value = product) {
  return createProductCard(value, {
    document,
    source: 'local',
    presentation,
    priceText: '$10.00',
    rootTag: 'article',
    imageLoading: 'eager',
    ...options,
  });
}

const fixture = document.getElementById('fixture');
const views = [];
function mount(presentation, options, value) {
  const view = card(presentation, options, value);
  views.push(view);
  fixture.append(view.element);
  return view;
}

const tests = [
  ['all presets render independently with only documented shared styles', async () => {
    const sheets = [...document.styleSheets].map((sheet) => new URL(sheet.href).pathname);
    assert(
      sheets.length === 3 && sheets.includes('/components/product-card/product-card.css')
      && sheets.includes('/styles/tokens.css') && sheets.includes('/styles/components.css'),
      'No Listing, discovery-block or global page CSS.',
    );
    const full = mount('full');
    const summary = mount('summary');
    const recommendation = mount('recommendation');
    assert(full.element.closest('.product-listing, .related-products, .ai-product-recommendation')
      === null, 'Rendered outside discovery blocks.');
    assert(getComputedStyle(full.element).display === 'grid', 'Full layout is component-owned.');
    assert(
      getComputedStyle(full.element).gridTemplateRows !== 'subgrid',
      'Standalone cards own their grid tracks.',
    );
    assert(getComputedStyle(summary.element).borderTopStyle === 'solid', 'Summary border.');
    assert(
      getComputedStyle(summary.element.querySelector('h3')).fontSize === '16px',
      'Summary typography is independent of page headings.',
    );
    assert(
      getComputedStyle(recommendation.element).fontSize === '14px'
      && getComputedStyle(recommendation.element.querySelector('h3')).fontSize
        === getComputedStyle(recommendation.element).getPropertyValue('--ds-font-size-heading-s').trim(),
      'Recommendation typography is component-owned.',
    );
    assert(
      !recommendation.element.querySelector('a, button, input'),
      'Recommendation does not gain business controls.',
    );
    assert(
      full.link.getAttribute('href') === '/product?productId=standalone&source=local',
      'Existing source-aware navigation.',
    );
    assert(summary.element.querySelector('.ds-rating').getAttribute('aria-label')
      === 'Rating: 4.5 out of 5', 'Accessible rating.');
  }],
  ['multiple instances preserve callbacks, focus, updates and listener cleanup', async () => {
    let additions = 0;
    let comparisons = 0;
    const first = mount('full', {
      onAdd(id, button, link) {
        assert(id === product.id && button === first.element.querySelector('button')
          && link === first.link, 'Existing Add callback arguments.');
        additions += 1;
      },
      onCompare() { comparisons += 1; },
    });
    const second = mount('full', { onAdd() { additions += 10; } });
    const button = first.element.querySelector('button');
    const checkbox = first.element.querySelector('input');
    button.focus();
    assert(document.activeElement === button, 'Native button focus.');
    first.update({ priceText: '$12.00', layout: 'list', added: true });
    assert(
      document.activeElement === button && first.element.querySelector('button') === button,
      'Updates preserve focused controls.',
    );
    assert(
      first.element.querySelector('.product-card-view-price').textContent === '$12.00',
      'Controlled price text update.',
    );
    assert(getComputedStyle(button.querySelector('.product-card-view-add-success')).display
      === 'flex', 'Added feedback.');
    button.click();
    checkbox.click();
    second.element.querySelector('button').click();
    assert(additions === 11 && comparisons === 1, 'Independent instances.');
    first.disconnect();
    button.click();
    checkbox.click();
    assert(additions === 11 && comparisons === 1, 'Listeners removed on disconnect.');
    first.connect();
    first.connect();
    button.click();
    assert(additions === 12, 'Reconnect is idempotent.');
    first.update({ addDisabled: true, comparisonDisabled: true });
    button.click();
    checkbox.click();
    assert(additions === 12 && comparisons === 1, 'Native disabled controls.');
  }],
  ['full and summary retain visible, accessible broken-image fallbacks', async () => {
    const broken = { ...product, image: '/missing-product-card-image.png' };
    const full = mount('full', {}, broken);
    const summary = mount('summary', {}, broken);
    await waitFor(() => !full.element.querySelector('img')
      && summary.element.querySelector('img').hidden);
    [full, summary].forEach((view) => {
      const fallback = view.element.querySelector('.product-card-view-image-fallback');
      assert(
        !fallback.hidden && getComputedStyle(fallback).display === 'grid',
        'Visible image fallback.',
      );
      assert(view.link.textContent === product.name, 'Product accessible name survives failure.');
      assert(
        view.element.querySelector('.product-card-view-media').getBoundingClientRect().height > 0,
        'Media reserves its own height.',
      );
    });
  }],
  ...[280, 768, 1120].map((width) => [
    `all presets and list layout fit a ${width}px viewport without parent sizing rules`,
    async () => {
      const frame = document.createElement('iframe');
      frame.title = `${width}px standalone component viewport`;
      frame.width = String(width);
      frame.height = '800';
      frame.src = './product-card.html?frame';
      fixture.append(frame);
      await waitFor(() => frame.contentDocument?.body?.dataset.ready === 'true');
      const doc = frame.contentDocument;
      const host = doc.querySelector('main');
      const frameViews = ['full', 'summary', 'recommendation', 'full'].map((presentation, index) => {
        const view = card(presentation, {
          document: doc,
          layout: index === 3 ? 'list' : 'grid',
          ...(presentation === 'full' ? { onAdd() {}, onCompare() {} } : {}),
        }, { ...product, name: 'LongUnbrokenProductName'.repeat(8) });
        host.append(view.element);
        views.push(view);
        if (presentation === 'recommendation') view.element.querySelector('img').width = 1600;
        return view;
      });
      await waitFor(() => frameViews.every((view) => {
        const image = view.element.querySelector('img');
        return image?.complete && image.naturalWidth > 0;
      }));
      frameViews.forEach((view) => {
        const root = view.element;
        assert(root.scrollWidth <= root.clientWidth + 1, 'No card overflow.');
        const boundary = root.getBoundingClientRect();
        [...root.querySelectorAll('img, button, input, a')].forEach((node) => {
          const box = node.getBoundingClientRect();
          assert(
            box.left >= boundary.left - 1 && box.right <= boundary.right + 1,
            'Media, links and controls remain inside the card.',
          );
        });
      });
      assert(doc.documentElement.scrollWidth <= width, 'No viewport overflow.');
      const list = frameViews[3].element;
      const description = list.querySelector('.product-card-view-description');
      assert(frame.contentWindow.getComputedStyle(description).display
        === (width < 450 ? 'none' : 'block'), 'Existing compact-list responsive rule.');
    },
  ]),
];

if (new URLSearchParams(window.location.search).has('frame')) {
  document.querySelector('main').replaceChildren();
  document.body.dataset.ready = 'true';
} else {
  const results = { passed: 0, failed: 0, failures: [] };
  await tests.reduce(async (previous, [name, run]) => {
    await previous;
    const result = document.createElement('li');
    try {
      await run();
      results.passed += 1;
      result.textContent = `PASS: ${name}`;
    } catch (error) {
      results.failed += 1;
      results.failures.push({ name, message: error.message });
      result.textContent = `FAIL: ${name}: ${error.message}`;
    } finally {
      views.splice(0).forEach((view) => view.disconnect());
      fixture.replaceChildren();
    }
    document.getElementById('test-results').append(result);
  }, Promise.resolve());
  window.testResults = results;
  document.title = `${results.passed} passed, ${results.failed} failed`;
  const preview = document.getElementById('preview');
  preview.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:16px';
  const keyboardResult = document.createElement('p');
  keyboardResult.id = 'keyboard-result';
  keyboardResult.textContent = 'Use Tab, Space and Enter to check native controls and focus.';
  let additions = 0;
  let comparisons = 0;
  const keyboardStatus = () => {
    const focused = document.activeElement;
    const visible = focused instanceof HTMLElement && focused.matches(':focus-visible')
      && getComputedStyle(focused).outlineStyle === 'solid';
    keyboardResult.textContent = `${visible ? 'PASS' : 'FAIL'}: keyboard focus ring; Add: ${additions}; Compare: ${comparisons}`;
  };
  const examples = ['full', 'summary', 'recommendation'].map((presentation) => card(
    presentation,
    presentation === 'full' ? {
      onAdd() { additions += 1; keyboardStatus(); },
      onCompare() { comparisons += 1; keyboardStatus(); },
    } : {},
  ));
  preview.append(keyboardResult, ...examples.map((view) => view.element));
  preview.addEventListener('keyup', keyboardStatus);
  window.addEventListener('pagehide', () => {
    examples.forEach((view) => view.disconnect());
  }, { once: true });
}
