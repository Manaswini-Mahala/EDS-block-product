/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export default async function runHeaderJourney(browser, { origin = 'http://localhost:4173' } = {}) {
  let assertions = 0;
  const results = [];
  const errors = [];
  const navHTML = `<div><p><a href="/"><span class="icon icon-store"></span>TechStore</a></p></div>
    <div><ul><li><a href="/">Home</a></li><li><a href="/test/header.html">Products</a></li>
    <li>Categories<ul><li><a href="#laptops">Laptops</a></li>
    <li><a href="#phones">Phones</a></li></ul></li><li><a href="/compare">Compare</a></li>
    <li><a href="/recommendations">Recommendations</a></li></ul></div>
    <div><p><a href="#search"><span class="icon icon-search"></span>Search</a>
    <a href="#wishlist"><span class="icon icon-heart"></span>Wishlist</a>
    <a href="#account"><span class="icon icon-user"></span>Account</a></p>
    <p><strong><a href="#signin">Sign In</a></strong></p></div>`;
  const key = (source) => `product-discovery.commerce.v2.${source}`;
  const payload = (source, cart) => JSON.stringify({
    version: 2,
    source,
    cart: cart.map((entry) => ({ ...entry, referenceUnitPriceMinor: null })),
    wishlistIds: [],
    savedForLaterIds: [],
  });
  function assert(condition, message) {
    assertions += 1;
    if (!condition) throw new Error(message);
  }
  const setup = await browser.newContext();
  const fixtureResponse = await setup.request.get(`${origin}/test/header.html`);
  assert(fixtureResponse.ok(), 'Header fixture must be served');
  const fixture = await fixtureResponse.text();
  const catalogueResponse = await setup.request.get(`${origin}/data/products.json`);
  const catalogue = await catalogueResponse.json();
  const records = catalogue.filter((product) => product.availability).slice(0, 2);
  const apiRecords = records.map((product, index) => ({
    id: index + 1,
    title: product.name,
    category: product.category,
    brand: product.brand,
    description: product.description,
    price: product.price,
    stock: 250,
    thumbnail: `${origin}/icons/search.svg`,
    images: [`${origin}/icons/search.svg`],
  }));
  await setup.close();

  async function scenario(options, action) {
    const {
      source = 'dummyjson', path = '/test/header.html', metadata = source,
      delayed = false, saved = {}, readFailure = false, writeFailure = false,
      missingNav = false, networkFailure = false,
      nav = navHTML,
    } = options;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));
    const requests = [];
    let release;
    const pending = delayed ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
    const metadataValues = metadata === null ? [] : [].concat(metadata);
    const html = fixture.replace(
      / {4}<meta name="custom-meta-key" content="product-source">\s*<meta name="custom-meta-value" content="dummyjson">/,
      metadataValues.map((value) => `<meta name="custom-meta-key" content="product-source">
        <meta name="custom-meta-value" content="${value}">`).join('\n'),
    );
    await context.addInitScript(({ values, failRead, failWrite }) => {
      Object.entries(values).forEach(([name, value]) => localStorage.setItem(name, value));
      const read = Storage.prototype.getItem;
      const write = Storage.prototype.setItem;
      window.headerStorageReads = [];
      window.headerStorageWrites = [];
      Storage.prototype.getItem = function getItem(name) {
        if (name.startsWith('product-discovery.commerce.')) {
          window.headerStorageReads.push(name);
          if (failRead) throw new Error('Fixture storage read failure');
        }
        return read.call(this, name);
      };
      Storage.prototype.setItem = function setItem(name, value) {
        if (name.startsWith('product-discovery.commerce.')) {
          window.headerStorageWrites.push(name);
          if (failWrite) throw new Error('Fixture storage write failure');
        }
        return write.call(this, name, value);
      };
    }, { values: saved, failRead: readFailure, failWrite: writeFailure });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin && route.request().isNavigationRequest()) {
        await route.fulfill({ contentType: 'text/html', body: html });
      } else if (url.pathname === '/data/products.json' || url.hostname === 'dummyjson.com') {
        requests.push(url.href);
        await pending;
        if (networkFailure) await route.fulfill({ status: 503, body: 'Fixture unavailable' });
        else if (url.hostname === 'dummyjson.com') {
          assert(url.href === 'https://dummyjson.com/products?limit=0&skip=0', 'Complete API endpoint only');
          await route.fulfill({
            json: {
              products: apiRecords, total: 2, skip: 0, limit: 2,
            },
          });
        } else await route.fulfill({ json: records });
      } else if (url.pathname === '/nav.plain.html') {
        await route.fulfill({ contentType: 'text/html', body: missingNav ? '' : nav });
      } else if (url.pathname === '/footer.plain.html') {
        await route.fulfill({ contentType: 'text/html', body: '<div><p>Fixture footer</p></div>' });
      } else if (url.pathname.startsWith('/.rum/') || url.hostname.endsWith('.aem.live')) {
        await route.fulfill({ status: 204 });
      } else await route.continue();
    });
    try {
      await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.header[data-block-status="loaded"] .nav-cart');
      await action({
        page,
        context,
        requests,
        release,
        ids: source === 'local' ? records.map((product) => String(product.id)) : ['1', '2'],
      });
      results.push(options.label);
    } catch (error) {
      throw new Error(`${options.label}: ${error.message}`, { cause: error });
    } finally {
      release?.();
      await context.close();
    }
  }

  async function ready(page) {
    await page.waitForSelector('.nav-cart[data-cart-status="ready"]');
  }
  async function quantity(page, value) {
    const label = `Shopping cart, ${value} ${value === 1 ? 'item' : 'items'}`;
    assert(await page.locator('.nav-cart').getAttribute('aria-label') === label, label);
    assert(
      await page.locator('.nav-cart-count').textContent() === (value > 99 ? '99+' : String(value)),
      'Badge must display the summed quantity',
    );
    assert(await page.locator('.nav-cart-count').isVisible(), 'Ready badge must be visible');
  }
  async function mutate(page, method, args = []) {
    return page.evaluate(async ({ name, values }) => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return store[name](...values);
    }, { name: method, values: args });
  }

  for (const source of ['local', 'dummyjson']) {
    await scenario({ source, delayed: true, label: `${source}: shared loading and commerce` }, async ({
      page, requests, release, ids,
    }) => {
      assert(await page.locator('.nav-cart').getAttribute('data-cart-status') === 'loading', 'Pending badge status');
      assert(!await page.locator('.nav-cart-count').isVisible(), 'No fabricated loading zero');
      assert(await page.evaluate(async () => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const first = store.initialize();
        const second = store.initialize();
        return first === second;
      }), 'Concurrent initialize calls must return the same promise');
      assert(requests.length === 1, 'Only one in-flight catalogue request');
      assert(await page.evaluate(() => window.headerStorageReads.length) === 0, 'No early hydration read');
      release();
      await ready(page);
      await quantity(page, 0);
      assert(await page.evaluate(() => window.headerStorageReads.length) === 3, 'Read absent v3, v2 and v1');
      await mutate(page, 'addToCart', [ids[0], 1]);
      await quantity(page, 1);
      await mutate(page, 'addToCart', [ids[0], 2]);
      await mutate(page, 'addToCart', [ids[1], 4]);
      await quantity(page, 7);
      await mutate(page, 'setCartQuantity', [ids[0], 6]);
      await quantity(page, 10);
      await mutate(page, 'setCartQuantity', [ids[0], 2]);
      await quantity(page, 6);
      await mutate(page, 'removeFromCart', [ids[1]]);
      await quantity(page, 2);
      await mutate(page, 'setCartQuantity', [ids[0], 120]);
      await quantity(page, 120);
      assert(await page.locator('.nav-cart-status').textContent() === 'Shopping cart, 120 items', 'Live quantity announcement');
      const other = key(source === 'local' ? 'dummyjson' : 'local');
      assert(await page.evaluate((name) => localStorage.getItem(name), other) === null, 'Other source storage untouched');
      await page.reload();
      await ready(page);
      await quantity(page, 120);
      assert(requests.length === 2, 'Reload makes exactly one new catalogue request');
      assert(await page.evaluate(() => window.headerStorageReads.length) === 1, 'Reload hydrates once');
      await mutate(page, 'clearCart');
      await quantity(page, 0);
      const destination = source === 'local' ? '/local/cart' : '/cart';
      assert(await page.locator('.nav-cart').getAttribute('href') === destination, 'Cart destination is exact');
    });
  }

  await scenario({ label: 'responsive navigation and lifecycle' }, async ({ page, requests }) => {
    await ready(page);
    const buttonMetrics = await page.locator('.nav-action[href="#signin"]').evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        font: style.fontSize,
        weight: style.fontWeight,
        radius: style.borderRadius,
        gap: style.gap,
        height: node.getBoundingClientRect().height,
      };
    });
    assert(buttonMetrics.font === '14px' && buttonMetrics.weight === '600', 'Shared command type');
    assert(buttonMetrics.radius === '6px' && buttonMetrics.gap === '8px', 'Shared command shape');
    assert(buttonMetrics.height >= 44, 'Header command hit area');
    assert(await page.locator('.nav-cart').evaluate((node) => {
      const box = node.getBoundingClientRect();
      return box.width === 44 && box.height === 44;
    }), 'Cart retains icon-only hit area');
    assert(await page.locator('a[aria-current="page"]').textContent() === 'Products', 'Active authored link');
    assert(await page.locator('.nav-action[href="#signin"]').getAttribute('href') === '#signin', 'Authored action destination preserved');
    const dropdown = page.locator('.nav-drop > button');
    await dropdown.press('Enter');
    assert(await dropdown.getAttribute('aria-expanded') === 'true', 'Native dropdown Enter');
    await page.keyboard.press('Escape');
    assert(await dropdown.getAttribute('aria-expanded') === 'false', 'Desktop Escape closes dropdown');
    assert(await dropdown.evaluate((node) => node === document.activeElement), 'Dropdown Escape focus');
    await dropdown.press('Space');
    await page.locator('#outside').focus();
    assert(await dropdown.getAttribute('aria-expanded') === 'false', 'Focus outside closes dropdown');
    for (const width of [320, 375, 768, 900, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(resolve); }));
      const toggle = page.locator('.nav-hamburger button');
      assert(await toggle.isVisible() === (width < 900), `${width}px hamburger breakpoint`);
      assert(await page.locator('.nav-cart').isVisible(), `${width}px cart reachable`);
      assert(await page.locator('.nav-brand a').isVisible(), `${width}px authored brand visible`);
      assert(await page.locator('.nav-brand a').evaluate((link) => {
        const bounds = link.getBoundingClientRect();
        return bounds.top >= 0 && bounds.bottom <= 64
          && bounds.left >= 0 && bounds.right <= window.innerWidth;
      }), `${width}px brand stays in the header bar`);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px no overflow`);
      const geometry = await page.locator('nav').evaluate((nav) => {
        const controls = [...nav.querySelectorAll('a, button')].filter((node) => node.getClientRects().length);
        return controls.every((first, index) => controls.slice(index + 1).every((second) => {
          if (first.contains(second) || second.contains(first)) return true;
          const firstBox = first.getBoundingClientRect();
          const secondBox = second.getBoundingClientRect();
          const horizontal = Math.min(firstBox.right, secondBox.right)
            - Math.max(firstBox.left, secondBox.left);
          const vertical = Math.min(firstBox.bottom, secondBox.bottom)
            - Math.max(firstBox.top, secondBox.top);
          return horizontal <= 1 || vertical <= 1;
        }));
      });
      assert(geometry, `${width}px header controls do not overlap`);
      if (width < 900) {
        await page.evaluate(() => { document.body.style.overflowY = 'scroll'; });
        await toggle.press('Enter');
        assert(await toggle.getAttribute('aria-expanded') === 'true', 'Mobile menu opens once');
        assert(await page.evaluate(() => document.body.style.overflowY) === 'hidden', 'Mobile scroll lock');
        assert(await page.locator('.nav-action[href="#signin"]').isVisible(), 'Secondary tools reachable in menu');
        await page.keyboard.press('Escape');
        assert(await toggle.evaluate((node) => node === document.activeElement), 'Mobile Escape focus');
        assert(await page.evaluate(() => document.body.style.overflowY) === 'scroll', 'Restore original body overflow');
      }
    }
    await page.setViewportSize({ width: 375, height: 900 });
    assert(await page.evaluate(async () => {
      const { default: decorate } = await import(new URL('/blocks/header/header.js', window.location.href).href);
      const block = document.querySelector('.header');
      await decorate(block);
      await decorate(block);
      return block.querySelectorAll('nav').length === 1;
    }), 'Repeated decoration preserves one nav');
    await page.locator('.nav-hamburger button').press('Space');
    assert(await page.locator('nav').getAttribute('aria-expanded') === 'true', 'Repeated decoration has one listener');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => document.querySelector('nav').getAttribute('aria-expanded') !== 'true');
    assert(await page.evaluate(() => document.body.style.overflowY) === 'scroll', 'Resize restores scroll');
    await page.evaluate(() => {
      window.detachedHeader = document.querySelector('.header');
      window.detachedHeader.remove();
    });
    await mutate(page, 'addToCart', ['1', 2]);
    assert(
      await page.evaluate(() => window.detachedHeader.querySelector('.nav-cart-count').textContent) === '0',
      'Detached header no longer receives snapshots',
    );
    await page.evaluate(async () => {
      document.querySelector('header').append(window.detachedHeader);
      const { default: decorate } = await import(new URL('/blocks/header/header.js', window.location.href).href);
      await decorate(window.detachedHeader);
    });
    await quantity(page, 2);
    assert(await page.evaluate(async () => {
      const { default: decorate } = await import(new URL('/blocks/header/header.js', window.location.href).href);
      const block = document.querySelector('.header');
      block.replaceChildren();
      const first = decorate(block);
      const second = decorate(block);
      const same = first === second;
      await first;
      return same && block.querySelectorAll('nav').length === 1;
    }), 'Concurrent replacement decoration shares one operation');
    await quantity(page, 2);
    assert(requests.length === 1, 'Lifecycle never refetches a ready catalogue');
    await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      window.replacedCart = document.querySelector('.nav-cart');
      document.querySelector('.nav-wrapper').remove();
      store.addToCart('1', 1);
    });
    assert(
      await page.evaluate(() => window.replacedCart.getAttribute('aria-label')) === 'Shopping cart, 2 items',
      'Wrapper removal disconnects the old subscription',
    );
    await page.evaluate(async () => {
      const { default: decorate } = await import(new URL('/blocks/header/header.js', window.location.href).href);
      await decorate(document.querySelector('.header'));
    });
    await quantity(page, 3);
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: `${tmpdir()}/eds-header-${width}.png`, fullPage: false });
    }
  });

  await scenario({
    label: 'authored dropdown link and cart action',
    nav: navHTML.replace('<li>Categories<ul>', '<li><a href="#categories">Categories</a><ul>')
      .replace('<p><strong>', '<p><strong><a href="/cart">Cart</a></strong></p><p><strong>'),
  }, async ({ page }) => {
    await ready(page);
    assert(await page.locator('.nav-drop > a').getAttribute('href') === '#categories', 'Dropdown link destination preserved');
    assert(await page.locator('button a').count() === 0, 'No links nested in native buttons');
    const toggle = page.locator('.nav-drop-toggle');
    assert(await toggle.getAttribute('aria-label') === 'Toggle Categories submenu', 'Separate disclosure has a name');
    await toggle.press('Space');
    assert(await toggle.getAttribute('aria-expanded') === 'true', 'Linked label disclosure remains keyboard operable');
    assert(await page.locator('.nav-cart').count() === 1, 'Authored cart reused once');
    assert(
      !await page.locator('.nav-cart').evaluate((link) => link.classList.contains('nav-action')),
      'Cart does not retain Sign In action styling',
    );
  });

  await scenario({ delayed: true, label: 'removal before hydration completes' }, async ({ page, release }) => {
    await page.evaluate(() => {
      window.pendingCart = document.querySelector('.nav-cart');
      document.querySelector('.header').remove();
    });
    release();
    await page.waitForFunction(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return store.getState().status === 'ready';
    });
    assert(
      await page.evaluate(() => window.pendingCart.getAttribute('data-cart-status')) === 'loading',
      'Late hydration cannot update a removed header',
    );
  });

  for (const metadata of [null, 'unsupported', ['local', 'dummyjson']]) {
    await scenario({ metadata, label: `unconfigured page ${JSON.stringify(metadata)}` }, async ({ page, requests }) => {
      assert(await page.locator('.nav-cart').getAttribute('data-cart-status') === 'unavailable', 'Unconfigured badge unavailable');
      assert(requests.length === 0, 'Header does not select a storefront fallback');
    });
  }

  for (const metadata of [null, '', 'local', 'DummyJSON', ' dummyjson ', ['dummyjson', 'dummyjson']]) {
    await scenario({ path: '/cart', metadata, label: `cart rejects ${JSON.stringify(metadata)}` }, async ({ page, requests }) => {
      assert(await page.locator('.nav-cart').getAttribute('data-cart-status') === 'unavailable', 'Cart rejects invalid source');
      assert(!await page.locator('.nav-cart-count').isVisible(), 'Invalid cart does not show zero');
      assert(requests.length === 0, 'Invalid cart never selects a fallback catalogue');
      assert(await page.evaluate(() => window.headerStorageReads.length) === 0, 'Invalid cart never hydrates');
    });
  }
  await scenario({
    path: '/cart',
    saved: {
      [key('dummyjson')]: payload('dummyjson', [{ productId: '1', quantity: 3 }]),
      [key('local')]: payload('local', [{ productId: '1', quantity: 9 }]),
    },
    label: 'explicit DummyJSON cart hydration',
  }, async ({ page, requests }) => {
    await ready(page);
    await quantity(page, 3);
    assert(requests.length === 1, 'Cart uses one selected catalogue');
    assert(await page.evaluate(() => window.headerStorageReads[0]) === key('dummyjson'), 'Cart reads only DummyJSON persistence');
    assert(
      await page.evaluate((name) => JSON.parse(localStorage.getItem(name)).cart[0].quantity, key('local')) === 9,
      'Cart does not consume or change overlapping Local IDs',
    );
  });
  for (const path of ['/product', '/product?productId=1&source=local', '/product?productId=1&source=dummyjson&extra=x']) {
    await scenario({ path, label: `invalid PDP ${path}` }, async ({ page, requests }) => {
      assert(await page.locator('.nav-cart').getAttribute('data-cart-status') === 'unavailable', 'Invalid PDP badge unavailable');
      assert(requests.length === 0, 'Header preserves PDP zero-fetch validation');
    });
  }
  for (const source of ['local', 'dummyjson']) {
    const id = source === 'local' ? records[0].id : '1';
    await scenario({
      source,
      path: `/product?productId=${encodeURIComponent(id)}&source=${source}`,
      label: `${source}: validated PDP context`,
    }, async ({ page, requests }) => {
      await ready(page);
      await quantity(page, 0);
      assert(requests.length === 1, 'Header reuses validated PDP initialization');
    });
  }
  for (const options of [
    { saved: { [key('dummyjson')]: '{bad' }, label: 'corrupt persistence' },
    { readFailure: true, label: 'storage read failure' },
    { writeFailure: true, label: 'storage write failure' },
    { missingNav: true, label: 'missing nav fallback' },
  ]) {
    await scenario(options, async ({ page }) => {
      await ready(page);
      await quantity(page, 0);
      await mutate(page, 'addToCart', ['1', 2]);
      await quantity(page, 2);
    });
  }
  await scenario({ networkFailure: true, label: 'catalogue failure' }, async ({ page }) => {
    await page.waitForSelector('.nav-cart[data-cart-status="unavailable"]');
    assert(!await page.locator('.nav-cart-count').isVisible(), 'Catalogue error does not fabricate zero');
    assert(await page.evaluate(() => window.headerStorageReads.length) === 0, 'Failed catalogue never hydrates');
  });
  assert(errors.length === 0, `No page errors: ${errors.join('; ')}`);
  return { assertions, scenarios: results, errors };
}

const entryURL = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
const directEntry = process.platform === 'win32'
  ? import.meta.url.toLowerCase() === entryURL.toLowerCase() : import.meta.url === entryURL;
if (directEntry) {
  const require = createRequire(import.meta.url);
  const playwright = await import(pathToFileURL(require.resolve(process.argv[2] || 'playwright')).href);
  const { chromium } = playwright.default || playwright;
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    process.stdout.write(`${JSON.stringify(await runHeaderJourney(browser), null, 2)}\n`);
  } finally {
    await browser.close();
  }
}
