/* eslint-env node */
/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export default async function runContactJourney(browser, { origin = 'http://localhost:4173' } = {}) {
  const report = {
    assertions: 0, layouts: [], screenshots: [], errors: [], submissions: [],
  };
  const assert = (condition, message) => {
    report.assertions += 1;
    if (!condition) throw new Error(message);
  };
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('request', (request) => {
      if (request.method() !== 'GET' || /dummyjson.com|frankfurter|products.json|coupons.json/.test(request.url())) {
        report.submissions.push(request.url());
      }
    });
    const ready = (target = page) => target.waitForFunction(
      () => document.querySelector('.contact-information')?.dataset.contactStatus === 'ready',
      undefined,
      { polling: 50 },
    );
    const inspect = async (label) => {
      const layout = await page.evaluate(() => {
        const block = document.querySelector('.contact-information');
        const rect = (selector) => block.querySelector(selector).getBoundingClientRect();
        const dial = rect('[data-field-id="dialCountry"] select');
        const mobile = rect('[data-field-id="mobile"] input');
        const controls = [...block.querySelectorAll('.ds-control')]
          .filter((node) => node.getClientRects().length > 0);
        const errorNodes = [...block.querySelectorAll('.generic-form-error')].filter((node) => !node.hidden);
        const overlap = errorNodes.some((error) => {
          const bounds = error.getBoundingClientRect();
          return controls.some((control) => {
            const input = control.getBoundingClientRect();
            return bounds.left < input.right && bounds.right > input.left
              && bounds.top < input.bottom && bounds.bottom > input.top;
          });
        });
        return {
          width: block.clientWidth,
          pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
          blockOverflow: block.scrollWidth > block.clientWidth,
          phoneAligned: Math.abs(dial.top - mobile.top) < 1
            && Math.abs(dial.height - mobile.height) < 1,
          usable: controls.every((node) => node.getBoundingClientRect().height >= 44),
          overlap,
          fullNameTop: rect('[data-field-id="fullName"] input').top,
          emailTop: rect('[data-field-id="email"] input').top,
          mobileTop: mobile.top,
          fullNameWidth: rect('[data-field-id="fullName"] input').width,
          emailWidth: rect('[data-field-id="email"] input').width,
          phoneSpan: Number(block.querySelector('.contact-information-phone')
            .style.getPropertyValue('--form-span')),
        };
      });
      assert(!layout.pageOverflow && !layout.blockOverflow, `${label}: no overflow`);
      assert(layout.phoneAligned, `${label}: dial/mobile controls align`);
      assert(layout.usable && !layout.overlap, `${label}: touch sizes and nonoverlapping errors`);
      if (layout.width >= 1050) {
        let aligned = layout.fullNameTop === layout.emailTop;
        if (layout.phoneSpan === 12) {
          aligned = aligned && layout.mobileTop > layout.emailTop
            && Math.abs(layout.fullNameWidth - layout.emailWidth) < 1;
        } else aligned = aligned && layout.emailTop === layout.mobileTop;
        assert(aligned, `${label}: desktop layout follows authored spans`);
      }
      report.layouts.push({ label, ...layout });
    };
    for (const configuration of ['current', 'extended']) {
      for (const width of [320, 390, 600, 768, 900, 1024, 1280, 1600]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto(`${origin}/test/contact-information.html`);
        await ready();
        if (configuration === 'extended') {
          await page.selectOption('#configuration', 'extended');
          await ready();
        }
        await inspect(`${configuration}-${width}`);
        await page.locator('#validate').click();
        await inspect(`${configuration}-${width}-errors`);
        if (configuration === 'current' && [320, 1280].includes(width)) {
          await page.locator('#reset').click();
          const path = `${tmpdir()}/eds-contact-${width}.png`;
          await page.screenshot({ path, fullPage: true });
          report.screenshots.push(path);
        }
      }
      await page.setViewportSize({ width: 1600, height: 1000 });
      for (const width of [400, 500, 600, 700]) {
        await page.selectOption('#container-width', `${width}px`);
        await inspect(`${configuration}-container-${width}`);
        if (width === 500) {
          const path = `${tmpdir()}/eds-contact-${configuration}-constrained.png`;
          await page.screenshot({ path, fullPage: true });
          report.screenshots.push(path);
        }
      }
    }
    await page.goto(`${origin}/test/contact-information.html`);
    await ready();
    const name = page.getByRole('textbox', { name: 'Full Name', exact: false });
    const email = page.getByRole('textbox', { name: 'Email Address', exact: false });
    const dial = page.getByRole('combobox', { name: 'Country Code', exact: false });
    const mobile = page.getByRole('textbox', { name: 'Mobile Number', exact: false });
    assert(await page.locator('.generic-form-error:visible').count() === 0, 'No initial required errors');
    assert(await dial.inputValue() === '', 'No default country selection');
    await name.fill('Preview Person');
    await name.press('Tab');
    assert(await email.evaluate((node) => node === document.activeElement), 'Name to email keyboard order');
    await email.fill('bad');
    await email.press('Tab');
    assert(await email.getAttribute('aria-invalid') === 'true', 'Email validated on blur');
    assert(await dial.evaluate((node) => node === document.activeElement), 'Email to dial keyboard order');
    await email.fill('preview@example.test');
    assert(await email.getAttribute('aria-invalid') === 'false', 'Existing error corrects during input');
    await dial.selectOption('IN');
    await dial.press('Tab');
    assert(await mobile.evaluate((node) => node === document.activeElement), 'Dial to mobile keyboard order');
    await mobile.fill('9870543210');
    await mobile.press('Tab');
    await dial.selectOption('US');
    assert(await mobile.getAttribute('aria-invalid') === 'true', 'Country change revalidates reviewed mobile');
    await mobile.fill('2125550123');
    assert(await mobile.getAttribute('aria-invalid') === 'false', 'US mobile correction');
    await name.focus();
    const unchanged = await name.evaluate(async (node) => {
      node.setSelectionRange(2, 6);
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      const previous = store.getState().checkoutDetails.contact;
      store.applyFilters({ searchQuery: 'laptop' });
      return previous === store.getState().checkoutDetails.contact
        && node === document.activeElement && node.selectionStart === 2 && node.selectionEnd === 6;
    });
    assert(unchanged, 'Unrelated State updates preserve values, focus and caret');
    await page.selectOption('#configuration', 'extended');
    await ready();
    assert(await name.inputValue() === 'Preview Person', 'Schema extension preserves existing values');
    const callback = page.getByRole('checkbox', { name: 'I would like a callback' });
    assert(!await callback.isChecked(), 'Dynamic checkbox initializes boolean false');
    await callback.focus();
    await callback.press('Space');
    assert(await page.getByRole('textbox', { name: 'Contact instructions' }).isVisible(), 'Conditional optional field appears');
    const dynamic = await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      const values = store.getState().checkoutDetails.contact;
      let unknownRejected = false;
      let wrongTypeRejected = false;
      try { store.setContactDetails({ unknown: '' }); } catch { unknownRejected = true; }
      try { store.setContactDetails({ callback: 'true' }); } catch { wrongTypeRejected = true; }
      return values.callback === true && unknownRejected && wrongTypeRejected;
    });
    assert(dynamic, 'Dynamic State enforces field IDs and boolean types');
    const alternate = page.getByRole('textbox', { name: 'Alternate mobile' });
    await alternate.fill('bad');
    await alternate.press('Tab');
    assert(await alternate.getAttribute('aria-invalid') === 'true', 'Optional field uses authored generic digits rule');
    await page.locator('#reset').click();
    assert(!await callback.isChecked() && await name.inputValue() === '', 'Contact reset clears dynamic draft');
    assert(await page.getByRole('radio', { name: 'Email', exact: true }).isChecked(), 'Reset uses authored nonpersonal default');
    await page.selectOption('#configuration', 'current');
    await ready();
    assert(await page.evaluate(async () => {
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return !Object.hasOwn(store.getState().checkoutDetails.contact, 'callback');
    }), 'Removed optional field leaves State');

    const addInstance = (fieldsReference, asLink = true) => page.evaluate(async (settings) => {
      const { fields, linked } = settings;
      const block = document.createElement('div');
      block.className = 'contact-information';
      block.id = 'additional-contact';
      for (const [key, value] of [['Heading', 'Another contact'], ['Description', 'Contact preferences'], ['Schema version', '1'], ['Fields', fields]]) {
        const row = document.createElement('div');
        const label = document.createElement('div');
        const cell = document.createElement('div');
        label.textContent = key;
        if (key === 'Fields' && linked) {
          const link = document.createElement('a'); link.href = value; link.textContent = value; cell.append(link);
        } else cell.textContent = value;
        row.append(label, cell); block.append(row);
      }
      document.querySelector('main').append(block);
      const blockPath = '/blocks/contact-information/contact-information.js';
      const blockUrl = new URL(blockPath, window.location.href);
      const module = await import(blockUrl.href);
      module.default(block);
    }, { fields: fieldsReference, linked: asLink });
    await name.fill('Shared contact');
    await addInstance('/test/fixtures/forms-da-contact.json');
    await page.waitForFunction(() => document.getElementById('additional-contact').dataset.contactStatus === 'ready', undefined, { polling: 50 });
    assert(await page.locator('#additional-contact [data-field-id="fullName"] input').inputValue() === 'Shared contact', 'Compatible instances share values');
    assert(await page.evaluate(() => {
      const ids = [...document.querySelectorAll('.generic-form input, .generic-form select')].map((node) => node.id);
      return new Set(ids).size === ids.length;
    }), 'Multiple instances have unique control IDs');
    await page.locator('#additional-contact').evaluate((node) => node.remove());
    await addInstance('/test/fixtures/forms-contact-extended.json');
    await page.waitForFunction(() => document.getElementById('additional-contact').dataset.contactStatus === 'error', undefined, { polling: 50 });
    assert((await page.locator('#additional-contact').textContent()).includes('Conflicting'), 'Incompatible active schemas fail explicitly');
    await page.locator('#additional-contact').evaluate((node) => node.remove());
    await addInstance('/test/fixtures/forms-da-contact.json', false);
    await page.waitForFunction(() => document.getElementById('additional-contact').dataset.contactStatus === 'error', undefined, { polling: 50 });
    assert(await name.inputValue() === 'Shared contact', 'Plain-text Fields rejected without replacing existing values');
    await page.locator('#additional-contact').evaluate((node) => node.remove());
    const lifecycle = await page.evaluate(async () => {
      const blockPath = '/blocks/contact-information/contact-information.js';
      const blockUrl = new URL(blockPath, window.location.href);
      const module = await import(blockUrl.href);
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      const block = document.querySelector('.contact-information');
      const input = block.querySelector('input');
      module.default(block);
      const stable = input === block.querySelector('input');
      block.remove();
      await Promise.resolve();
      input.value = 'Detached edit';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const retained = store.getState().checkoutDetails.contact.fullName;
      document.getElementById('contact-preview').append(block);
      module.default(block);
      return { stable, retained };
    });
    await ready();
    assert(lifecycle.stable && lifecycle.retained === 'Shared contact', 'Repeat decoration and detached cleanup');
    assert(await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0), 'No customer storage writes');
    await page.reload();
    await ready();
    assert(await name.inputValue() === '', 'Document refresh clears memory-only values');

    let fail = true;
    await page.route('**/test/fixtures/forms-da-contact.json', (route) => (
      fail ? route.fulfill({ status: 503, body: 'Unavailable' }) : route.continue()
    ));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.contact-information')?.dataset.contactStatus === 'error', undefined, { polling: 50 });
    assert(await page.locator('.generic-form').count() === 0, 'Failed configuration has no fallback fields');
    fail = false;
    await page.getByRole('button', { name: 'Retry loading contact fields' }).click();
    await ready();
    assert(await name.inputValue() === '', 'Explicit retry recovers configuration');
    await page.unroute('**/test/fixtures/forms-da-contact.json');

    await page.route('**/test/fixtures/forms-contact-extended.json', async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.fields.forEach((field) => {
        if (field.id !== 'dialCountry') field.label = `${field.label} ${'Long contact label '.repeat(5)}`;
        field.requiredMessage = 'Please review this contact detail. '.repeat(8);
      });
      await route.fulfill({ response, json });
    });
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.selectOption('#configuration', 'extended');
    await ready();
    await page.locator('#validate').click();
    await inspect('extended-long-labels-errors');
    const longPath = `${tmpdir()}/eds-contact-long-errors.png`;
    await page.screenshot({ path: longPath, fullPage: true });
    report.screenshots.push(longPath);

    const delayed = await context.newPage();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await delayed.route('**/test/fixtures/forms-da-contact.json', async (route) => { await gate; await route.continue(); });
    const requested = delayed.waitForRequest('**/test/fixtures/forms-da-contact.json');
    await delayed.goto(`${origin}/test/contact-information.html`, { waitUntil: 'domcontentloaded' });
    await requested;
    await delayed.locator('.contact-information').evaluate((node) => node.remove());
    const settled = delayed.waitForResponse('**/test/fixtures/forms-da-contact.json');
    release();
    await settled;
    const late = await delayed.evaluate(async () => {
      const loader = await import(new URL('/scripts/forms/loader.js', window.location.href).href);
      const countryUrl = new URL('/scripts/config/countries.js', window.location.href);
      const { dialCountryOptions } = await import(countryUrl.href);
      await loader.default('/test/fixtures/forms-da-contact.json', { optionProviders: dialCountryOptions });
      const store = await import(new URL('/scripts/state/app-state.js', window.location.href).href);
      return Object.keys(store.getState().checkoutDetails.contact).length === 0
        && document.querySelectorAll('.generic-form').length === 0;
    });
    assert(late, 'Late response cannot initialize State or mount after disposal');
    await delayed.close();
    assert(report.errors.length === 0, JSON.stringify(report.errors));
    assert(report.submissions.length === 0, 'No submission, catalogue, coupon or pricing requests');
    return report;
  } finally { await context.close(); }
}

const direct = process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase();
if (direct) {
  const load = createRequire(import.meta.url);
  const { chromium } = load(process.argv[2]);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try { process.stdout.write(`${JSON.stringify(await runContactJourney(browser), null, 2)}\n`); } finally { await browser.close(); }
}
