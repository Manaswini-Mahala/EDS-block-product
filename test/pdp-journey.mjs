/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const blockNames = ['product-image-gallery', 'product-information', 'product-actions',
  'product-tabs', 'related-products'];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export default async function runPDPJourney(browser, {
  origin = 'http://localhost:4173',
} = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  context.setDefaultTimeout(15000);
  context.setDefaultNavigationTimeout(15000);
  let page = await context.newPage();
  const errors = [];
  const requests = [];
  const enrichmentRequests = [];
  const configurationRequests = [];
  const rateRequests = [];
  const consoleErrors = [];
  const failedRequests = [];
  const httpErrors = [];
  let source = 'local';
  function observePage(target) {
    target.on('pageerror', (error) => errors.push(error.message));
    target.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    target.on('requestfailed', (request) => {
      failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`);
    });
    target.on('response', (response) => {
      if (response.status() >= 400) httpErrors.push(`${response.status()} ${response.url()}`);
    });
    target.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/index.plain.html') configurationRequests.push({ source, url: url.href });
      if (url.hostname === 'api.frankfurter.dev') rateRequests.push({ source, url: url.href });
      if (url.pathname === '/data/product-enrichment.json') {
        enrichmentRequests.push({ source, url: url.href });
      }
      if (url.pathname === '/data/products.json' || url.hostname === 'dummyjson.com') {
        requests.push({ source, url: url.href });
      }
    });
  }
  observePage(page);
  context.on('page', observePage);
  const listingResponse = await context.request.get(`${origin}/test/pdp-journey-listing.html`);
  const productResponse = await context.request.get(`${origin}/test/pdp-journey-product.html`);
  assert(listingResponse.ok() && productResponse.ok(), 'Journey HTML fixtures must be served');
  const listingHTML = (await listingResponse.text()).replace(
    '</main>',
    '<div><div class="product-comparison"><div><div></div></div></div></div></main>',
  );
  const productHTML = await productResponse.text();
  const cartResponse = await context.request.get(`${origin}/test/header.html`);
  assert(cartResponse.ok(), 'Explicit DummyJSON cart fixture must be served');
  const cartHTML = (await cartResponse.text()).replace(/<main>.*<\/main>/s, '<main><div></div></main>');
  const catalogueResponse = await context.request.get(`${origin}/data/products.json`);
  assert(catalogueResponse.ok(), 'Existing catalogue fixture must be available');
  const catalogue = await catalogueResponse.json();
  const enrichmentResponse = await context.request.get(`${origin}/data/product-enrichment.json`);
  assert(enrichmentResponse.ok(), 'Authored enrichment JSON must be served');
  const enrichment = await enrichmentResponse.json();
  const records = [
    {
      ...catalogue[0], id: '001 &/+ item', image: '/icons/search.svg', price: 10,
    },
    {
      ...catalogue[1], id: '1', image: '/icons/search.svg', price: 20,
    },
    {
      ...catalogue.find((product) => product.availability === false),
      image: '/icons/search.svg',
      category: catalogue[0].category,
      price: 30,
    },
    { ...catalogue[1], image: '/icons/search.svg', price: 40 },
    ...catalogue.slice(2, 6).map((product, index) => ({
      ...product, image: '/icons/search.svg', price: (index + 5) * 10,
    })),
  ];
  const apiRecords = records.map((product, index) => ({
    id: index + 1,
    title: product.name,
    category: product.category,
    brand: product.brand,
    description: product.description,
    price: product.price,
    rating: product.rating,
    stock: product.availability ? 8 : 0,
    thumbnail: `${origin}/icons/search.svg`,
    images: [`${origin}/icons/search.svg`, `${origin}/icons/search.svg?second`],
    sku: `JOURNEY-${index + 1}`,
  }));
  apiRecords.push({
    id: 78,
    title: 'Apple MacBook Pro 14 Inch Space Grey',
    brand: 'Apple',
    category: 'laptops',
    description: "The MacBook Pro 14 Inch in Space Grey is a powerful and sleek laptop, featuring Apple's M1 Pro chip for exceptional performance and a stunning Retina display.",
    stock: 4,
    thumbnail: `${origin}/icons/search.svg`,
    images: [`${origin}/icons/search.svg`, `${origin}/icons/search.svg?second`],
    sku: 'LAP-APP-APP-078',
    warrantyInformation: '3 year warranty',
    shippingInformation: 'Ships in 2 weeks',
    returnPolicy: '90 days return policy',
  });
  const routeRequests = async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const local = url.origin === origin;
    if (local && url.pathname === '/index.plain.html') {
      await route.fulfill({
        contentType: 'text/html',
        headers: { 'cache-control': 'max-age=60, must-revalidate' },
        body: '<meta name="custom-meta-key" content="product-source">'
          + '<meta name="custom-meta-value" content="dummyjson">'
          + '<img src="/test/currency-must-stay-inert.png" onerror="window.currencyMarkupExecuted=true">'
          + '<script>window.currencyMarkupExecuted=true</script>'
          + '<div class="product-listing" data-currency-config-only>'
          + '<div><div>Currency</div><div>INR</div></div></div>',
      });
    } else if (url.hostname === 'api.frankfurter.dev') {
      await route.fulfill({
        json: ['INR', 'EUR', 'GBP'].map((quote, index) => ({
          date: new Date().toISOString().slice(0, 10),
          base: 'USD',
          quote,
          rate: [90, 0.9, 0.75][index],
        })),
      });
    } else if (local && request.isNavigationRequest() && url.pathname === '/cart') {
      await route.fulfill({ contentType: 'text/html', body: cartHTML });
    } else if (local && request.isNavigationRequest()
      && ['/product', '/test/pdp-journey-listing.html'].includes(url.pathname)) {
      const html = url.pathname === '/product' ? productHTML : listingHTML;
      await route.fulfill({
        contentType: 'text/html',
        body: html.replace(
          'name="custom-meta-value" content="local"',
          `name="custom-meta-value" content="${source}"`,
        ),
      });
    } else if (local && url.pathname === '/data/product-enrichment.json') {
      assert(source === 'dummyjson', 'Local documents never request enrichment');
      await route.fulfill({ json: enrichment });
    } else if (local && url.pathname === '/data/products.json') {
      await route.fulfill({ json: records });
    } else if (url.hostname === 'dummyjson.com' && url.pathname === '/products') {
      assert(url.search === '?limit=0&skip=0', 'Only the approved complete API endpoint is allowed');
      await route.fulfill({
        json: {
          products: apiRecords, total: apiRecords.length, skip: 0, limit: apiRecords.length,
        },
      });
    } else if (local && url.pathname === '/nav.plain.html') {
      await route.fulfill({
        contentType: 'text/html',
        body: '<div><p>Journey</p></div><div><ul><li><a href="/test/pdp-journey-listing.html">Products</a></li></ul></div><div></div>',
      });
    } else if (local && url.pathname === '/footer.plain.html') {
      await route.fulfill({ contentType: 'text/html', body: '<div><p>Journey fixture</p></div>' });
    } else if ((local && url.pathname.startsWith('/.rum/'))
      || (!local && url.hostname.endsWith('.aem.live'))) {
      await route.fulfill({ status: 204 });
    } else {
      await route.continue();
    }
  };
  await context.route('**/*', routeRequests);
  const results = [];
  const documents = [];
  let phase = 'fixture setup';
  const storageKey = (value) => `product-discovery.commerce.v2.${value}`;

  function productURL(id, token = source) {
    const url = new URL('/product', origin);
    url.searchParams.set('productId', id);
    url.searchParams.set('source', token);
    return url.href;
  }

  async function snapshot() {
    return page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      const ownerURL = new URL('/scripts/controllers/product-discovery-context.js', window.location.href);
      const owner = await import(ownerURL.href);
      const detail = owner.getProductDetailContext().getSnapshot();
      return {
        status: detail.status,
        product: detail.product,
        source: store.getProductSourceSelection(),
        cart: store.getState().cart,
        wishlistIds: store.getState().wishlistIds,
        same: detail.product === store.getState().products.find(
          (product) => product.id === detail.product?.id,
        ),
      };
    });
  }

  async function headerCart(state) {
    await page.waitForSelector('.nav-cart[data-cart-status="ready"]');
    const total = state.cart.reduce((sum, entry) => sum + entry.quantity, 0);
    assert(
      await page.locator('.nav-cart').getAttribute('aria-label')
        === `Shopping cart, ${total} ${total === 1 ? 'item' : 'items'}`,
      'Header must show the shared total, not the current PDP quantity',
    );
    assert(
      await page.locator('.nav-cart-count').textContent() === String(total),
      'Header badge must restore all product quantities',
    );
  }

  async function loaded(status, id) {
    await page.waitForFunction(
      ({ names, expected }) => names.every((name) => {
        const block = document.querySelector(`main .${name}`);
        return block?.dataset.blockStatus === 'loaded' && block.dataset.productStatus === expected;
      }) && [...document.querySelectorAll('main .section, header .block, footer .block')]
        .every((node) => (node.dataset.sectionStatus || node.dataset.blockStatus) === 'loaded'),
      { names: blockNames, expected: status },
    );
    if (status === 'ready') {
      await page.waitForFunction(async () => {
        const owner = await import(new URL('/scripts/controllers/product-discovery-context.js', window.location.href).href);
        return owner.getDiscoveryPricing().getSnapshot().status === 'ready';
      });
    }
    const state = await snapshot();
    assert(state.status === status, `Expected ${status}, received ${state.status}`);
    if (status === 'ready') await headerCart(state);
    if (status !== 'ready') {
      for (const name of blockNames) {
        assert(
          !await page.locator(`.${name} [class$="-content"]`).isVisible(),
          `${name} must not expose product content for ${status}`,
        );
      }
      return state;
    }
    assert(state.product.id === id && state.source.source === source && state.source.explicit
      && state.same, 'Every ready page must resolve the exact original product and locked source');
    const rendered = await page.evaluate(() => {
      const text = (selector) => document.querySelector(selector).textContent;
      return {
        title: text('.product-information-name'),
        price: text('.product-information-price'),
        inert: !window.currencyMarkupExecuted
          && !document.querySelector('[data-currency-config-only]'),
        information: {
          badge: text('.product-information-badge'),
          subtitle: text('.product-information-subtitle'),
          demonstration: !document.querySelector('.product-information-demonstration').hidden,
          countHidden: document.querySelector('.product-information-review-count').hidden,
          comparisonHidden: document.querySelector('.product-information-comparison').hidden,
          summaries: [...document.querySelectorAll('.product-information-summary')]
            .map((node) => [node.dataset.specificationKey, node.querySelector('dd').textContent]),
          summaryMetadata: [...document.querySelectorAll('.product-information-summary')]
            .map((node) => [node.querySelector('svg').dataset.icon, node.querySelector('dt').textContent]),
          features: [...document.querySelectorAll('.product-information-features li')]
            .map((node) => node.textContent),
          reviewDisabled: document.querySelector('.product-information-write-review')
            .getAttribute('aria-disabled'),
          reviewDestination: document.querySelector('.product-information-write-review')
            .getAttribute('href'),
          reviewLater: text('.product-information-review-later'),
          stockNode: Boolean(document.querySelector('.product-information-availability')),
          decorativeIcons: [...document.querySelectorAll('.product-information-summary svg, '
            + '.product-information-features svg')].every((icon) => (
            icon.getAttribute('aria-hidden') === 'true' && icon.getAttribute('focusable') === 'false'
          )),
        },
        actions: {
          availability: text('.product-actions-availability'),
          policies: [...document.querySelectorAll('.product-actions-policy')]
            .map((node) => [node.querySelector('dt').textContent, node.querySelector('dd').textContent]),
          policiesHidden: document.querySelector('.product-actions-policies').hidden,
          policyIcons: [...document.querySelectorAll('.product-actions-policy-icon')]
            .map((icon) => icon.dataset.icon),
          policiesAccessible: [...document.querySelectorAll('.product-actions-policy')]
            .every((node) => getComputedStyle(node.querySelector('dt')).clipPath === 'inset(50%)'
              && node.querySelector('svg').getAttribute('aria-hidden') === 'true'
              && node.querySelector('svg').getAttribute('focusable') === 'false'),
        },
        imageAlt: document.querySelector('.product-image-gallery-main-image').alt,
        details: text('.product-tabs-content'),
        candidates: [...document.querySelectorAll('.related-products-card')]
          .map((node) => ({
            id: node.dataset.productId,
            name: node.querySelector('a').textContent,
            href: node.querySelector('a').href,
            rating: node.querySelector('.related-products-rating')?.getAttribute('aria-label'),
            price: node.querySelector('.related-products-price').textContent,
          })),
      };
    });
    assert(
      rendered.title === state.product.name && rendered.imageAlt.startsWith(state.product.name),
      'Information and Gallery must render the selected product',
    );
    const display = (amount) => (Number.isFinite(amount)
      ? new Intl.NumberFormat('en', { style: 'currency', currency: 'INR' }).format(amount * 90)
      : 'Price unavailable');
    assert(rendered.price === display(state.product.price), 'Information uses authoritative INR');
    assert(rendered.inert, 'Configuration HTML must never execute or enter the document');
    const { information } = rendered;
    assert(
      !information.stockNode && information.decorativeIcons,
      'Information has decorative highlights and no purchase availability node',
    );
    let expectedAvailability = 'Availability not provided.';
    if (state.product.availability === false || state.product.stock === 0) {
      expectedAvailability = 'Out of stock';
    } else if (state.product.stock !== undefined) {
      expectedAvailability = `In stock (${state.product.stock} available)`;
    } else if (state.product.availability === true) expectedAvailability = 'In stock';
    assert(
      rendered.actions.availability === expectedAvailability,
      'Only Actions reports the selected product purchase availability',
    );
    const expectedPolicies = [['Delivery', state.product.delivery?.text],
      ['Warranty', state.product.warranty], ['Return policy', state.product.returnPolicy]]
      .filter(([, value]) => value?.trim());
    assert(
      JSON.stringify(rendered.actions.policies) === JSON.stringify(expectedPolicies)
      && rendered.actions.policiesHidden === (expectedPolicies.length === 0),
      'Actions policies must preserve only supplied wording',
    );
    const policyKinds = { Delivery: 'truck', Warranty: 'shield', 'Return policy': 'return' };
    assert(
      rendered.actions.policiesAccessible
      && JSON.stringify(rendered.actions.policyIcons)
        === JSON.stringify(expectedPolicies.map(([label]) => policyKinds[label])),
      'Policy icons must retain visually hidden accessible category labels',
    );
    assert(
      information.badge === (state.product.badge || '')
      && information.subtitle === (state.product.subtitle || ''),
      'Information identity additions must come only from the selected product',
    );
    const expectedSummaries = state.product.specificationHighlights
      ? state.product.specificationHighlights.map((entry) => [entry.key, entry.value])
      : (state.product.specificationHighlightKeys || [])
        .filter((key) => state.product.specifications?.[key]?.trim()).slice(0, 4)
        .map((key) => [key, state.product.specifications[key]]);
    assert(
      JSON.stringify(information.summaries) === JSON.stringify(expectedSummaries),
      'Information must preserve only supplied summary keys, values, order and limits',
    );
    if (state.product.specificationHighlights) {
      const metadata = state.product.specificationHighlights.map(
        ({ icon, label }) => [icon, label],
      );
      assert(
        JSON.stringify(information.summaryMetadata)
        === JSON.stringify(metadata),
        'Structured icons and labels must be exactly authored, including demonstration entries',
      );
    }
    const expectedFeatures = (state.product.highlights || [])
      .filter((text) => text.trim()).slice(0, 3);
    assert(
      JSON.stringify(information.features) === JSON.stringify(expectedFeatures),
      'Information must not invent or pad feature bullets',
    );
    if (state.product.reviewCount === undefined) {
      assert(information.countHidden, 'Missing counts must not be inferred from sample reviews');
    }
    if (state.product.originalPrice === undefined
      || state.product.pdpContentProvenance?.kind === 'demonstration') {
      assert(information.comparisonHidden, 'Missing or demonstration originals are not comparisons');
    }
    if (state.product.pdpContentProvenance?.kind === 'demonstration') {
      assert(information.demonstration, 'Demo merchandising must be visibly distinguished');
    }
    assert(information.reviewDisabled === null && information.reviewDestination === null
      && information.reviewLater === '', 'Review action stays on the current product page');
    for (const [label, value] of Object.entries(state.product.specifications || {})) {
      assert(
        rendered.details.includes(label) && rendered.details.includes(value),
        'Details must render the selected product specifications',
      );
    }
    const expected = (source === 'local' ? records : apiRecords)
      .filter((product) => String(product.id) !== id && state.product.category?.trim()
        && product.category?.trim().toLowerCase() === state.product.category.trim().toLowerCase())
      .slice(0, 6);
    assert(rendered.candidates.length === expected.length, 'Related category matches must be complete');
    expected.forEach((product, index) => {
      const candidate = rendered.candidates[index];
      assert(candidate.price === display(product.price), 'Related cards use authoritative INR');
      assert(
        candidate.id === String(product.id)
        && candidate.name === (product.name || product.title)
        && candidate.href === productURL(String(product.id)),
        'Related cards must preserve expected category order, identity and source URL',
      );
      assert(
        candidate.rating === (Number.isFinite(product.rating)
          ? `Rating: ${product.rating} out of 5` : undefined),
        'Related cards display only supplied ratings',
      );
    });
    return state;
  }

  async function documentStep(label, action, { id, status = 'ready', count = 1 } = {}) {
    phase = `${source}: ${label}`;
    await page.waitForLoadState('networkidle');
    const start = requests.length;
    const enrichmentStart = enrichmentRequests.length;
    const configurationStart = configurationRequests.length;
    await action();
    const state = await loaded(status, id);
    assert(requests.length - start === count, `${label}: expected ${count} catalogue requests`);
    const enrichmentCount = enrichmentRequests.length - enrichmentStart;
    assert(
      enrichmentCount === (source === 'dummyjson' ? count : 0),
      `${label}: enrichment is separate and requested only once by valid DummyJSON documents`,
    );
    const expectedEndpoint = source === 'local' ? `${origin}/data/products.json`
      : 'https://dummyjson.com/products?limit=0&skip=0';
    assert(
      requests.slice(start).every((request) => request.url === expectedEndpoint),
      `${label}: only the configured catalogue may be requested`,
    );
    documents.push({
      source,
      label,
      status,
      catalogueRequests: count,
      enrichmentRequests: enrichmentCount,
      configurationRequests: configurationRequests.length - configurationStart,
    });
    return state;
  }

  async function listing(action) {
    phase = `${source}: listing`;
    await page.waitForLoadState('networkidle');
    const start = requests.length;
    const enrichmentStart = enrichmentRequests.length;
    await action();
    await page.waitForFunction(() => document.querySelector(
      '.product-listing[data-block-status="loaded"] .product-listing-link',
    ));
    await page.waitForFunction(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return store.getState().status === 'ready';
    });
    await page.waitForFunction(() => document.querySelector('.product-listing-price')
      ?.textContent === '\u20b9900.00');
    await page.locator('.product-listing input[type="checkbox"]').first().check();
    await page.waitForFunction(() => document.querySelector('.product-comparison-price')
      ?.textContent === '\u20b9900.00');
    assert(requests.length - start === 1, 'Listing must load only one catalogue');
    assert(
      enrichmentRequests.length - enrichmentStart === (source === 'dummyjson' ? 1 : 0),
      'Listing reads enrichment independently only for DummyJSON',
    );
    const selection = await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return store.getProductSourceSelection();
    });
    assert(selection.source === source && selection.explicit, 'Listing must lock matching metadata');
    documents.push({
      source, label: 'listing', status: 'ready', catalogueRequests: 1,
    });
  }

  async function activate(link, url) {
    await link.focus();
    await page.waitForLoadState('networkidle');
    await Promise.all([page.waitForURL(url), link.press('Enter')]);
  }

  async function commerce(id, quantity, wished) {
    const state = await snapshot();
    await headerCart(state);
    assert(
      (state.cart.find((entry) => entry.productId === id)?.quantity || 0) === quantity,
      'Cart must contain the expected quantity for the exact current ID',
    );
    assert(state.wishlistIds.includes(id) === wished, 'Wishlist membership must match the exact ID');
    assert(
      await page.locator('.product-actions-cart').textContent() === `In cart: ${quantity}`,
      'Actions must display restored cart quantity',
    );
    assert(await page.locator('.product-actions-wishlist').getAttribute('aria-pressed')
      === String(wished), 'Actions must display restored wishlist membership');
    return state;
  }

  async function carouselNavigation() {
    const total = await page.locator('.related-products-card').count();
    const next = page.locator('.related-products-next');
    const previous = page.locator('.related-products-previous');
    const range = page.locator('.related-products-range');
    const calls = requests.length;
    if (total <= 2) {
      assert(!await next.isVisible(), 'Carousel controls are hidden when all products fit');
      return;
    }
    assert(await previous.isDisabled(), 'A new PDP starts at the beginning of its carousel');
    for (let start = 0; start < total; start += 2) {
      if (start) await next.press(start === 2 ? 'Enter' : 'Space');
      await page.waitForFunction(() => {
        const row = document.querySelector('.related-products-card:not([inert])');
        const list = document.querySelector('.related-products-list');
        return Math.abs(row.getBoundingClientRect().left - list.getBoundingClientRect().left) < 2;
      });
      assert(
        await range.textContent() === `Products ${start + 1}\u2013${Math.min(start + 2, total)} of ${total}`,
        'Native arrows advance by two products in catalogue order',
      );
      assert(await page.locator('.related-products-card[inert] a').evaluateAll(
        (links) => links.every((link) => link.tabIndex === -1),
      ), 'Offscreen product links cannot receive keyboard focus');
    }
    assert(await next.isDisabled(), 'The final page cannot wrap');
    while (!await previous.isDisabled()) await previous.press('Enter');
    assert(
      await range.textContent() === `Products 1\u20132 of ${total}`,
      'Previous returns to the first product pair',
    );
    assert(requests.length === calls, 'Carousel navigation never requests another catalogue');
  }

  async function layout() {
    await page.setViewportSize({ width: 1280, height: 900 });
    await carouselNavigation();
    for (const width of [320, 360, 768, 900, 1099, 1100, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => {
        const cards = [...document.querySelectorAll('.related-products-card')];
        return cards.filter((node) => !node.inert).length
          === Math.min(cards.length, window.innerWidth < 600 ? 1 : 2);
      });
      const geometry = await page.evaluate((names) => {
        const bounds = (node) => {
          const box = node.getBoundingClientRect();
          return {
            left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          };
        };
        const controls = [...document.querySelectorAll('main a, main button, main input, main [role="link"]')]
          .filter((node) => node.getClientRects().length && !node.disabled
            && !node.closest('[inert]'));
        const image = document.querySelector('.product-image-gallery-main-image');
        return {
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          blocks: names.map((name) => bounds(document.querySelector(`main .${name}`))),
          order: [...document.querySelectorAll('main .block')].map((node) => node.dataset.blockName),
          cards: [...document.querySelectorAll('.related-products-card:not([inert])')].map(bounds),
          image: {
            loaded: image.complete && image.naturalWidth > 0,
            contained: getComputedStyle(image).objectFit === 'contain',
            box: bounds(image),
            stage: bounds(image.parentElement),
          },
          overlap: controls.some((first, index) => controls.slice(index + 1).some((second) => {
            if (first.contains(second) || second.contains(first)) return false;
            const firstBox = bounds(first);
            const secondBox = bounds(second);
            return Math.min(firstBox.right, secondBox.right)
              - Math.max(firstBox.left, secondBox.left) > 1
              && Math.min(firstBox.bottom, secondBox.bottom)
              - Math.max(firstBox.top, secondBox.top) > 1;
          })),
        };
      }, blockNames);
      assert(!geometry.overflow && !geometry.overlap, `${width}px: no overflow or overlapping controls`);
      assert(geometry.order.join(',') === blockNames.join(','), 'Authored block order must not change');
      const { image } = geometry;
      assert(
        image.loaded && image.contained && image.box.left >= image.stage.left
        && image.box.right <= image.stage.right + 1 && image.box.top >= image.stage.top
        && image.box.bottom <= image.stage.bottom + 1,
        `${width}px: the main image must load and remain contained in its stage`,
      );
      geometry.cards.forEach((card) => {
        geometry.cards.filter((other) => Math.abs(card.top - other.top) <= 1).forEach((other) => {
          assert(Math.abs(card.bottom - other.bottom) <= 1, 'Related cards in a row must align');
        });
      });
      geometry.blocks.forEach((box, index) => {
        assert(box.right > box.left && box.bottom > box.top, `${width}px: all five blocks have layout`);
        if (index && width < 900) {
          assert(
            box.top >= geometry.blocks[index - 1].bottom - 1,
            `${width}px: adjacent blocks must not overlap`,
          );
        }
      });
      const [gallery, information, actions, details, related] = geometry.blocks;
      if (width >= 900 && width < 1100) {
        assert(
          gallery.right < information.left && Math.abs(gallery.top - information.top) <= 1
          && Math.abs(information.left - actions.left) <= 1
          && Math.abs(information.right - actions.right) <= 1
          && actions.top >= information.bottom && actions.top - information.bottom <= 32,
          `${width}px: gallery left and closely stacked information/actions right`,
        );
      }
      if (width >= 1100) {
        assert(
          gallery.right < information.left && information.right < actions.left
          && Math.abs(gallery.top - information.top) <= 1
          && Math.abs(gallery.top - actions.top) <= 1,
          `${width}px: gallery, information and actions share the desktop top row`,
        );
        assert(
          details.top >= Math.max(gallery.bottom, information.bottom, actions.bottom)
          && Math.abs(details.top - related.top) <= 1 && details.right < related.left
          && Math.abs(details.left - gallery.left) <= 1
          && Math.abs(related.right - actions.right) <= 1
          && details.right - details.left > related.right - related.left,
          `${width}px: wider details and related share the lower row`,
        );
      } else {
        assert(
          details.top >= Math.max(gallery.bottom, information.bottom, actions.bottom)
          && related.top >= details.bottom
          && Math.abs(details.left - gallery.left) <= 1
          && Math.abs(related.left - gallery.left) <= 1
          && Math.abs(details.right - Math.max(gallery.right, information.right)) <= 1
          && Math.abs(related.right - details.right) <= 1,
          `${width}px: details and related span the content below the product`,
        );
      }
      for (const name of blockNames) {
        const block = page.locator(`main .${name}`);
        await block.scrollIntoViewIfNeeded();
        assert(await block.isVisible(), `${width}px: ${name} is visible`);
      }
      const navigation = page.locator('.product-image-gallery-navigation');
      const strip = page.locator('.product-image-gallery-thumbnails');
      assert(
        await navigation.isVisible() === (source === 'dummyjson')
        && await strip.isVisible() === (source === 'dummyjson'),
        `${width}px: only multiple-image galleries expose controls`,
      );
      if (source === 'dummyjson') {
        const rail = await strip.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          const stage = node.parentElement.querySelector('.product-image-gallery-stage')
            .getBoundingClientRect();
          return {
            direction: getComputedStyle(node).flexDirection,
            leftOfStage: bounds.right <= stage.left,
            belowStage: bounds.top >= stage.bottom,
          };
        });
        assert(
          rail.direction === (width >= 900 ? 'column' : 'row')
          && (width >= 900 ? rail.leftOfStage : rail.belowStage),
          `${width}px: gallery rail adapts within the existing PDP composition`,
        );
      }
    }
    const input = page.locator('.product-actions-input');
    await input.focus();
    await page.keyboard.press('Tab');
    assert(await page.locator('.product-actions-increase').evaluate(
      (node) => node === document.activeElement,
    ), 'Native Tab must reach the next quantity control');
    assert(await page.locator(':focus').evaluate((node) => {
      const style = getComputedStyle(node);
      return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 3;
    }), 'Keyboard focus must remain visible');
    if (source === 'dummyjson') {
      const dots = page.locator('.product-image-gallery-dot');
      await dots.nth(1).click();
      assert(
        await dots.nth(1).getAttribute('aria-pressed') === 'true',
        'Dot selection must update the active position',
      );
      await dots.first().click();
      await page.locator('.product-image-gallery-next').press('Enter');
      assert(await page.locator('.product-image-gallery-thumbnail').nth(1)
        .getAttribute('aria-pressed') === 'true', 'Native Enter must select the next image');
      await page.locator('.product-image-gallery-previous').press('Space');
      assert(await page.locator('.product-image-gallery-thumbnail').first()
        .getAttribute('aria-pressed') === 'true', 'Native Space must select the previous image');
    }
    const expand = page.locator('.product-image-gallery-expand');
    const viewer = page.locator('.product-image-gallery-viewer');
    await expand.press('Enter');
    assert(await viewer.evaluate((node) => node.matches(':modal')
      && node.contains(document.activeElement)), 'Expand opens a focused native modal');
    await page.waitForFunction(() => {
      const image = document.querySelector('.product-image-gallery-viewer-image');
      return image && !image.hidden && image.naturalWidth > 0;
    });
    const close = viewer.locator('.product-image-gallery-close');
    await close.press('Tab');
    assert(await page.locator('.product-actions-input').evaluate(
      (node) => node !== document.activeElement,
    ), 'Native Tab must not reach the background Actions controls');
    await close.focus();
    await page.keyboard.press('Escape');
    assert(
      await viewer.evaluate((node) => !node.open)
      && await expand.evaluate((node) => node === document.activeElement),
      'Escape closes the viewer and returns focus to Expand',
    );
    assert(
      await page.evaluate(() => document.documentElement.style.overflow === ''),
      'Viewer cleanup restores scrolling',
    );
    await expand.press('Space');
    await close.press('Enter');
    assert(
      await expand.evaluate((node) => node === document.activeElement),
      'Close returns keyboard focus after repeated opening',
    );
  }

  try {
    const scrollContext = await browser.newContext({
      viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true,
    });
    try {
      const scrollPage = await scrollContext.newPage();
      await scrollPage.goto(`${origin}/test/pdp-blocks.html?fixture`);
      await scrollPage.evaluate(async () => {
        await window.setupPDP({
          blocks: ['product-tabs'],
          products: [{ id: 'P001', name: 'Scroll fixture', description: 'Long overview. '.repeat(1000) }],
        });
      });
      await scrollPage.waitForSelector('.product-tabs[data-product-status="ready"]');
      await scrollPage.locator('[role="tabpanel"]:not([hidden])').focus();
      await scrollPage.keyboard.press('PageDown');
      await scrollPage.waitForFunction(() => document.querySelector('.product-tabs-viewport').scrollTop > 0);
      await scrollPage.locator('[role="tab"]').first().click();
      const region = scrollPage.locator('.product-tabs-viewport');
      await region.scrollIntoViewIfNeeded();
      const bounds = await region.boundingBox();
      const x = Math.round(bounds.x + bounds.width / 2);
      const y = Math.round(bounds.y + Math.min(260, bounds.height - 10));
      await scrollPage.mouse.move(x, y);
      await scrollPage.mouse.wheel(0, 200);
      await scrollPage.waitForFunction(() => document.querySelector('.product-tabs-viewport').scrollTop > 0);
      await scrollPage.locator('[role="tab"]').first().click();
      await region.scrollIntoViewIfNeeded();
      const cdp = await scrollContext.newCDPSession(scrollPage);
      const start = Date.now() / 1000;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{ x, y }], timestamp: start,
      });
      for (let index = 1; index <= 8; index += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove', touchPoints: [{ x, y: y - index * 20 }], timestamp: start + index * 0.02,
        });
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd', touchPoints: [], timestamp: start + 0.2,
      });
      await scrollPage.waitForFunction(() => document.querySelector('.product-tabs-viewport').scrollTop > 0);
      results.push({
        source: 'isolated touch fixture',
        keyboardScroll: 'passed',
        wheelScroll: 'passed',
        touchScroll: 'passed',
      });
    } finally {
      await scrollContext.close();
    }
    for (const configuration of ['local', 'dummyjson']) {
      source = configuration;
      const journeyPage = page;
      const id = source === 'local' ? records[0].id : '1';
      const other = source === 'local' ? 'dummyjson' : 'local';
      const url = productURL(id);
      await listing(() => journeyPage.goto(`${origin}/test/pdp-journey-listing.html`));
      const otherKey = storageKey(other);
      const otherBefore = await page.evaluate((key) => localStorage.getItem(key), otherKey);
      const link = page.locator('.product-listing-link').first();
      assert(
        await link.getAttribute('href') === new URL(url).pathname + new URL(url).search,
        'Actual Listing link must preserve opaque ID and configured source',
      );
      await documentStep('listing to PDP', () => activate(link, url), { id });
      await commerce(id, 0, false);
      await layout();
      await page.locator('.product-actions-add').press('Enter');
      await commerce(id, 1, false);
      await page.locator('.product-actions-increase').press('Space');
      assert(await page.locator('.product-actions-input').inputValue() === '2', 'Quantity must change');
      await page.locator('.product-actions-add').press('Space');
      const wishlist = page.locator('.product-actions-wishlist');
      await wishlist.press('Enter');
      await page.waitForFunction(() => document.querySelector('.product-actions-error')
        ?.textContent === 'Please log in to add items to your wishlist.');
      await commerce(id, 3, false);
      await page.evaluate(async (productId) => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const fixtureURL = new URL('/test/commerce-guest-fixtures.js', window.location.href);
        const { default: seedHistoricalWishlist } = await import(fixtureURL.href);
        seedHistoricalWishlist(store, window.localStorage, [productId]);
      }, id);
      await wishlist.press('Space');
      await commerce(id, 3, false);
      await wishlist.press('Enter');
      await page.waitForFunction(() => document.querySelector('.product-actions-error')
        ?.textContent === 'Please log in to add items to your wishlist.');
      await commerce(id, 3, false);
      await page.evaluate(async (productId) => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const fixtureURL = new URL('/test/commerce-guest-fixtures.js', window.location.href);
        const { default: seedHistoricalWishlist } = await import(fixtureURL.href);
        seedHistoricalWishlist(store, window.localStorage, [productId]);
      }, id);
      await listing(() => activate(
        journeyPage.locator('main > .section a').first(),
        `${origin}/test/pdp-journey-listing.html`,
      ));
      await documentStep('return from listing', () => activate(journeyPage.locator('.product-listing-link').first(), url), { id });
      await commerce(id, 3, true);
      const tabButtons = page.locator('.product-tabs [role="tab"]');
      await tabButtons.first().focus();
      await page.keyboard.press('End');
      assert(
        await tabButtons.last().evaluate((node) => node === document.activeElement),
        'End moves tab focus',
      );
      assert(
        await tabButtons.first().getAttribute('aria-selected') === 'true',
        'Manual navigation does not activate the focused tab',
      );
      await page.keyboard.press('Space');
      assert(
        await tabButtons.last().getAttribute('aria-selected') === 'true',
        'Space activates the focused tab',
      );
      await page.locator('.product-information-write-review').press('Enter');
      assert(
        await tabButtons.nth(2).getAttribute('aria-selected') === 'true',
        'Write a Review opens Reviews without navigation',
      );
      const reviewForm = page.locator('.product-tabs-review-form');
      assert(
        await reviewForm.evaluate((node) => node.firstElementChild === document.activeElement),
        'Write a Review focuses the form heading',
      );
      await reviewForm.locator('[name="name"]').fill('Journey author');
      await reviewForm.locator('[name="rating"][value="4"]').check();
      await reviewForm.locator('[name="text"]').fill('Locally persisted journey review');
      await reviewForm.locator('button').press('Enter');
      assert(
        await page.locator('[data-local-review]').count() === 1,
        'Successful review appears immediately',
      );
      await documentStep('refresh restores commerce', () => journeyPage.reload(), { id });
      await commerce(id, 3, true);
      assert(
        await page.locator('[data-local-review]').count() === 1,
        'A real page refresh restores local reviews',
      );
      const relatedId = source === 'local' ? '1' : '2';
      await documentStep('related destination', () => activate(journeyPage.locator('.related-products-link').first(), productURL(relatedId)), { id: relatedId });
      await commerce(relatedId, 0, false);
      assert(
        await page.locator('[data-local-review]').count() === 0,
        'Reviews never appear on another product',
      );
      await page.locator('.product-actions-add').press('Enter');
      await page.locator('.product-actions-wishlist').press('Space');
      await page.waitForFunction(() => document.querySelector('.product-actions-error')
        ?.textContent === 'Please log in to add items to your wishlist.');
      await commerce(relatedId, 1, false);
      await page.evaluate(async (productId) => {
        const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
        const fixtureURL = new URL('/test/commerce-guest-fixtures.js', window.location.href);
        const { default: seedHistoricalWishlist } = await import(fixtureURL.href);
        const ids = [...store.getState().wishlistIds, productId];
        seedHistoricalWishlist(store, window.localStorage, ids);
      }, relatedId);
      await commerce(relatedId, 1, true);
      await documentStep('related return preserves ID', () => activate(journeyPage.locator('.related-products-link').first(), url), { id });
      await commerce(id, 3, true);
      const unavailableId = source === 'local' ? records[2].id : '3';
      await documentStep('unavailable related destination', () => activate(journeyPage.locator('.related-products-link').nth(1), productURL(unavailableId)), { id: unavailableId });
      assert(await page.locator('.product-actions-add').isDisabled(), 'Unavailable cart must be disabled');
      assert(
        await page.locator('.product-actions-availability').textContent() === 'Out of stock',
        'Unavailable destination must retain truthful Actions availability',
      );
      assert(
        await page.locator('.product-actions-wishlist').isEnabled(),
        'Unavailable destination wishlist must remain usable',
      );
      await documentStep('direct return preserves commerce', () => journeyPage.goto(url), { id });
      await commerce(id, 3, true);
      const originalPage = page;
      try {
        const tabPage = await context.newPage();
        page = tabPage;
        await documentStep('new tab resolves homepage currency', () => tabPage.goto(url), { id });
        await commerce(id, 3, true);
        assert(
          await page.evaluate(() => localStorage.getItem('product-discovery.currency')) === null,
          'A new tab must not need a saved currency preference',
        );
        await page.waitForLoadState('networkidle');
      } finally {
        await page.close();
        page = originalPage;
        await page.bringToFront();
      }
      const freshContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      try {
        freshContext.on('page', observePage);
        await freshContext.route('**/*', routeRequests);
        const freshPage = await freshContext.newPage();
        page = freshPage;
        await documentStep('fresh context resolves homepage currency', () => freshPage.goto(url), { id });
        await commerce(id, 0, false);
        assert(
          await page.evaluate(() => localStorage.getItem('product-discovery.currency')) === null,
          'An empty browser context must resolve currency from the homepage',
        );
        await page.waitForLoadState('networkidle');
      } finally {
        await freshContext.close();
        page = originalPage;
        await page.bringToFront();
      }
      const otherAfter = await page.evaluate((key) => localStorage.getItem(key), storageKey(other));
      assert(otherAfter === otherBefore, 'Commerce must never change the other source storage key');
      const currentKey = storageKey(source);
      const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), currentKey);
      assert(saved.source === source && saved.cart.some((entry) => entry.productId === id
        && entry.quantity === 3), 'Real same-origin storage must persist exact commerce');
      if (source === 'dummyjson') {
        phase = 'dummyjson: PDP to explicit cart';
        const start = requests.length;
        await activate(page.locator('.nav-cart'), `${origin}/cart`);
        await page.waitForSelector('.nav-cart[data-cart-status="ready"]');
        const restored = await page.evaluate(async () => {
          const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
          return { source: store.getProductSourceSelection(), cart: store.getState().cart };
        });
        assert(
          restored.source.source === 'dummyjson' && restored.source.explicit,
          'Blank cart document must explicitly select DummyJSON',
        );
        await headerCart(restored);
        assert(
          requests.length === start + 1
          && requests[start].url === 'https://dummyjson.com/products?limit=0&skip=0',
          'Cart must request only its configured catalogue once',
        );
        documents.push({
          source, label: 'PDP to cart', status: 'ready', catalogueRequests: 1,
        });
        await documentStep('cart to PDP restores commerce', () => journeyPage.goto(url), { id });
        await commerce(id, 3, true);
      }
      results.push({
        source,
        navigation: 'passed',
        directAndRefresh: 'passed',
        homepageCurrency: 'INR',
        newTabAndFreshContext: 'passed',
        commerce: 'passed',
        related: 'passed',
        widths: [320, 360, 768, 900, 1099, 1100, 1280, 1440],
        nativeKeyboard: 'passed',
      });
    }
    source = 'dummyjson';
    await documentStep('approved enriched laptop', () => page.goto(productURL('78')), { id: '78' });
    await layout();
    await commerce('78', 0, false);
    await page.locator('.product-actions-add').press('Enter');
    await commerce('78', 1, false);
    await documentStep('enriched laptop refresh', () => page.reload(), { id: '78' });
    await commerce('78', 1, false);
    results.find((result) => result.source === 'dummyjson').enrichedLaptop = 'passed';
    for (const configuration of ['local', 'dummyjson']) {
      source = configuration;
      const id = source === 'local' ? records[0].id : '1';
      const other = source === 'local' ? 'dummyjson' : 'local';
      await documentStep('cross-source direct return', () => page.goto(productURL(id)), { id });
      const restored = await commerce(id, 3, true);
      const relatedId = source === 'local' ? '1' : '2';
      assert(
        restored.cart.find((entry) => entry.productId === relatedId)?.quantity === 1,
        'Each source must restore its own quantities even when product IDs overlap',
      );
      const invalid = new URL('/product', origin);
      invalid.searchParams.set('productId', '');
      invalid.searchParams.set('source', source);
      for (const [label, url, status, count] of [
        ['missing ID', `${origin}/product`, 'missing-id', 0],
        ['invalid ID', invalid.href, 'invalid-id', 0],
        ['unknown ID', productURL('unknown'), 'not-found', 1],
        ['mismatched source', productURL(id, other), 'loading-error', 0],
        ['unknown source', productURL(id, 'unsupported'), 'invalid-id', 0],
      ]) {
        await documentStep(label, () => page.goto(url), { status, count });
      }
    }
    assert(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    assert(
      consoleErrors.length === 0,
      `Unexpected console errors: ${consoleErrors.join('; ')}; resources: ${httpErrors.join('; ')}`,
    );
    assert(
      failedRequests.length === 0 && httpErrors.length === 0,
      `No failed browser requests: ${[...failedRequests, ...httpErrors].join('; ')}`,
    );
    return {
      results,
      documents,
      errors,
      consoleErrors,
      failedRequests,
      httpErrors,
      catalogueRequests: requests.length,
      enrichmentRequests: enrichmentRequests.length,
      configurationRequests: configurationRequests.length,
      rateRequests: rateRequests.length,
    };
  } catch (error) {
    error.message = `${phase}: ${error.message}`;
    throw error;
  } finally {
    try {
      await page.evaluate(
        (keys) => keys.forEach((key) => localStorage.removeItem(key)),
        ['local', 'dummyjson'].map(storageKey),
      );
    } finally {
      await context.close();
    }
  }
}

const entryURL = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
const directEntry = process.platform === 'win32'
  ? import.meta.url.toLowerCase() === entryURL.toLowerCase() : import.meta.url === entryURL;
if (directEntry) {
  const require = createRequire(import.meta.url);
  const playwright = await import(
    pathToFileURL(require.resolve(process.argv[2] || 'playwright')).href
  );
  const { chromium } = playwright.default || playwright;
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const result = await runPDPJourney(browser);
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ ...result, documents: result.documents.length }, null, 2));
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
