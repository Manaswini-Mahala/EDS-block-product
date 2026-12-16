import decorate from '../blocks/hero-banner/hero-banner.js';

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function assert(condition, message = 'Assertion failed') {
  if (!condition) throw new Error(message);
}

function equal(actual, expected) {
  assert(actual === expected, `Expected ${expected}, received ${actual}`);
}

function fixture({ picture = true, image = true } = {}) {
  const block = element('div');
  block.className = 'hero-banner';
  let visual;
  let bitmap;
  let source;
  if (image) {
    const canvas = element('canvas');
    canvas.width = 20;
    canvas.height = 20;
    canvas.getContext('2d').fillRect(0, 0, 20, 20);
    bitmap = element('img');
    bitmap.src = canvas.toDataURL('image/png');
    bitmap.alt = 'Original authored alternative';
    bitmap.width = 20;
    bitmap.height = 20;
    if (picture) {
      visual = element('picture');
      source = element('source');
      source.media = '(min-width: 900px)';
      source.srcset = bitmap.src;
      visual.append(source, bitmap);
    } else visual = bitmap;
    const row = element('div');
    const cell = element('div');
    cell.append(visual);
    row.append(cell);
    block.append(row);
  }
  const row = element('div');
  const cell = element('div');
  const heading = element('h2', 'A reusable authored heading');
  const description = element('p', 'An authored description.');
  cell.append(heading, description);
  row.append(cell);
  block.append(row);
  document.getElementById('fixture').append(block);
  return {
    block, visual, bitmap, source, heading, description,
  };
}

const tests = [
  ['a successfully decoded authored picture remains visible on desktop', async () => {
    const result = fixture();
    await result.bitmap.decode();
    decorate(result.block);
    assert(!result.block.querySelector('.hero-banner-media').hidden);
    assert(result.bitmap.naturalWidth > 0);
  }],
  ['responsive layouts grow for long copy, hide mobile decoration, and avoid viewport overflow', async () => {
    const frame = element('iframe');
    frame.title = 'Isolated hero banner layout test';
    frame.style.cssText = 'position:fixed;left:-10000px;width:1200px;height:900px';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    frame.src = './hero-banner.html?fixture';
    document.body.append(frame);
    await loaded;
    try {
      const result = frame.contentWindow.heroBannerFixture();
      await result.bitmap.decode();
      frame.contentWindow.decorateHeroBanner(result.block);
      const media = result.block.querySelector('.hero-banner-media');
      const initialHeight = result.block.getBoundingClientRect().height;
      assert(frame.contentWindow.getComputedStyle(media).display !== 'none');
      result.heading.textContent = 'LongHeading'.repeat(35);
      result.description.textContent = 'A longer authored description with wrapping content. '.repeat(20);
      await new Promise((resolve) => { frame.contentWindow.requestAnimationFrame(resolve); });
      assert(result.block.getBoundingClientRect().height > initialHeight);
      const validate = () => {
        const root = frame.contentDocument.documentElement;
        assert(root.scrollWidth <= root.clientWidth, `Overflow: ${root.scrollWidth} > ${root.clientWidth}`);
        const content = result.block.querySelector('.hero-banner-content').getBoundingClientRect();
        const banner = result.block.getBoundingClientRect();
        assert(content.bottom <= banner.bottom && content.right <= banner.right);
      };
      validate();
      const visual = media.getBoundingClientRect();
      const content = result.block.querySelector('.hero-banner-content').getBoundingClientRect();
      assert(content.right < visual.left, 'Desktop visual overlaps the text');
      await [768, 390, 320, 640].reduce(async (previous, width) => {
        await previous;
        frame.style.width = `${width}px`;
        await new Promise((resolve) => {
          frame.contentWindow.requestAnimationFrame(() => {
            frame.contentWindow.requestAnimationFrame(resolve);
          });
        });
        validate();
        equal(frame.contentWindow.getComputedStyle(media).display === 'none', width < 600);
      }, Promise.resolve());
    } finally {
      frame.remove();
    }
  }],
  ['white text has sufficient contrast against every built-in gradient endpoint', async () => {
    const luminance = (channels) => channels.map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    }).reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const base = [[67, 3, 155], [100, 0, 188], [148, 0, 223]];
    const overlays = [[156, 0, 219], [192, 0, 236]];
    base.forEach((color) => {
      const colors = [color, ...overlays.map((overlay) => color.map(
        (channel, index) => channel * 0.6 + overlay[index] * 0.4,
      ))];
      colors.forEach((channels) => {
        assert(1.05 / (luminance(channels) + 0.05) >= 4.5, 'Insufficient text contrast');
      });
    });
  }],
  ['preserves the authored picture, sources, dimensions and content nodes', async () => {
    const result = fixture();
    const { srcset } = result.source;
    decorate(result.block);
    assert(result.block.querySelector('picture') === result.visual);
    assert(result.block.querySelector('source') === result.source);
    equal(result.source.srcset, srcset);
    assert(result.block.querySelector('img') === result.bitmap);
    equal(result.bitmap.getAttribute('width'), '20');
    equal(result.bitmap.getAttribute('height'), '20');
    equal(result.bitmap.alt, '');
    equal(result.visual.parentElement.getAttribute('aria-hidden'), 'true');
    assert(result.block.querySelector('h2') === result.heading);
    assert(result.block.querySelector('p') === result.description);
    assert(result.heading.closest('.hero-banner-content'));
  }],
  ['supports a plain image without manufacturing a replacement picture', async () => {
    const result = fixture({ picture: false });
    decorate(result.block);
    assert(!result.block.querySelector('picture'));
    assert(result.block.querySelector('img') === result.bitmap);
    equal(result.bitmap.alt, '');
  }],
  ['keeps rich text, heading levels and links accessible', async () => {
    const result = fixture();
    const emphasis = element('strong', 'Important details');
    const link = element('a', 'Read more');
    link.href = '#details';
    result.description.append(emphasis, link);
    decorate(result.block);
    assert(result.block.querySelector('strong') === emphasis);
    assert(result.block.querySelector('a') === link);
    assert(!result.heading.closest('[aria-hidden="true"]'));
    assert(!link.closest('[aria-hidden="true"]'));
    link.focus();
    assert(document.activeElement === link);
  }],
  ['authored CTA uses shared button metrics without changing ordinary links', async () => {
    const result = fixture();
    const action = element('a', 'Explore products');
    action.href = '#products';
    action.className = 'button primary';
    const link = element('a', 'Details');
    link.href = '#details';
    result.description.append(action, link);
    decorate(result.block);
    const style = getComputedStyle(action);
    equal(style.fontSize, '14px');
    equal(style.fontWeight, '600');
    equal(style.borderRadius, '6px');
    equal(style.paddingTop, '8px');
    equal(style.paddingRight, '12px');
    equal(style.backgroundColor, 'rgb(133, 0, 223)');
    assert(!link.classList.contains('button'));
    action.focus();
    assert(document.activeElement === action);
  }],
  ['handles missing images and empty blocks without inventing copy', async () => {
    const result = fixture({ image: false });
    decorate(result.block);
    assert(!result.block.querySelector('.hero-banner-media'));
    equal(result.heading.textContent, 'A reusable authored heading');
    const empty = element('div');
    decorate(empty);
    equal(empty.textContent, '');
    equal(empty.querySelectorAll('.hero-banner-content').length, 1);
  }],
  ['retains mixed image-row text, extra cells and additional authored images', async () => {
    const result = fixture();
    const extra = element('div', 'Unexpected but retained authored content');
    result.block.firstElementChild.append(extra);
    const another = element('img');
    another.alt = 'Informative inline image';
    result.description.append(another);
    decorate(result.block);
    assert(result.block.contains(extra));
    equal(another.alt, 'Informative inline image');
    assert(another.closest('.hero-banner-content'));
    const bare = element('div');
    const image = element('img');
    bare.append(image, element('h3', 'Unexpected direct content'));
    decorate(bare);
    assert(bare.querySelector('img') === image);
    equal(bare.querySelector('h3').textContent, 'Unexpected direct content');
  }],
  ['image failure leaves the authored picture intact and hides only the decorative media', async () => {
    const result = fixture();
    decorate(result.block);
    result.bitmap.dispatchEvent(new Event('error'));
    assert(result.block.querySelector('.hero-banner-media').hidden);
    assert(result.block.querySelector('picture') === result.visual);
    assert(result.block.contains(result.heading));
  }],
  ['multiple instances and repeated or fresh decoration do not duplicate content', async () => {
    const first = fixture();
    const second = fixture();
    decorate(first.block);
    decorate(second.block);
    decorate(first.block);
    equal(first.block.querySelectorAll('.hero-banner-content').length, 1);
    equal(first.block.querySelectorAll('.hero-banner-media').length, 1);
    first.block.remove();
    document.getElementById('fixture').append(first.block);
    decorate(first.block);
    assert(first.block.querySelector('picture') === first.visual);
    first.block.replaceChildren(element('h3', 'Fresh authored content'));
    decorate(first.block);
    equal(first.block.querySelector('h3').textContent, 'Fresh authored content');
    equal(first.block.querySelectorAll('.hero-banner-content').length, 1);
    assert(second.block.querySelector('picture') === second.visual);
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
  window.heroBannerFixture = fixture;
  window.decorateHeroBanner = decorate;
  document.querySelector('.default-content-wrapper').remove();
} else if (parameters.has('preview')) {
  document.querySelector('.default-content-wrapper').remove();
  const result = fixture();
  result.heading.replaceWith(element('h1', 'Product Discovery'));
  result.description.textContent = 'Find, compare, and get AI-powered recommendations for the right products.';
  const imageUrl = 'https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=800&q=85';
  result.bitmap.src = imageUrl;
  result.source.srcset = imageUrl;
  decorate(result.block);
  document.title = 'Hero Banner Preview';
} else {
  await runTests();
}
