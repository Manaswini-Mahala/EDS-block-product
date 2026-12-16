/* eslint-env node */
/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

export default async function runFormsJourney(browser, { origin = 'http://localhost:4173' } = {}) {
  const report = {
    assertions: 0,
    viewports: [],
    screenshots: [],
    errors: [],
    consoleErrors: [],
    requestErrors: [],
    httpErrors: [],
    reloads: [],
  };
  const assert = (condition, message) => {
    report.assertions += 1;
    if (!condition) throw new Error(message);
  };
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') report.consoleErrors.push(message.text());
    });
    page.on('requestfailed', (request) => report.requestErrors.push(request.url()));
    page.on('response', (response) => {
      if (response.status() >= 400) report.httpErrors.push(`${response.status()} ${response.url()}`);
    });
    const waitForPreview = () => page.evaluate(async () => {
      const preview = await import(new URL('/test/forms-preview.js', window.location.href).href);
      await preview.ready;
      if (preview.examples.size !== 2 || document.querySelectorAll('.generic-form').length !== 2) {
        throw new Error('Both preview forms must initialize successfully.');
      }
    });
    const submissions = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') submissions.push(request.method());
    });
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${origin}/test/forms.html?test`);
      await page.waitForFunction(() => !!window.testResults, undefined, { polling: 100 });
      const result = await page.evaluate(() => window.testResults);
      assert(result.failed === 0, JSON.stringify(result));
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `Overflow at ${width}`,
      );
      report.viewports.push({ width, passed: result.passed, failed: result.failed });
    }
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.goto(`${origin}/test/forms.html`);
    await waitForPreview();
    const desktop = `${tmpdir()}/eds-forms-desktop.png`;
    await page.screenshot({ path: desktop, fullPage: true });
    report.screenshots.push(desktop);
    const name = page.getByRole('textbox', { name: 'Your name', exact: true });
    const email = page.getByRole('textbox', { name: 'Email address', exact: true });
    const topic = page.getByRole('combobox', { name: 'Topic', exact: true });
    const telephone = page.getByRole('textbox', { name: 'Telephone (optional)', exact: true });
    await name.fill('Preview test');
    await page.keyboard.press('Tab');
    assert(await email.evaluate((node) => document.activeElement === node), 'Name to email Tab');
    await email.fill('preview@example.test');
    await page.keyboard.press('Tab');
    assert(await topic.evaluate((node) => document.activeElement === node), 'Email to topic Tab');
    await topic.selectOption('other');
    await page.keyboard.press('Tab');
    assert(await telephone.evaluate((node) => document.activeElement === node), 'Topic to telephone Tab');
    await telephone.fill('123456789');
    await page.keyboard.press('Tab');
    const details = page.getByRole('textbox', { name: 'Other topic', exact: true });
    assert(await details.evaluate((node) => document.activeElement === node), 'Conditional Tab order');
    await page.keyboard.press('Shift+Tab');
    assert(await telephone.evaluate((node) => document.activeElement === node), 'Reverse Tab order');
    await topic.selectOption('account');
    await telephone.focus();
    await page.keyboard.press('Tab');
    const copy = page.getByRole('checkbox', { name: 'Send me a copy', exact: true });
    assert(await copy.evaluate((node) => document.activeElement === node), 'Hidden control skipped');
    await page.keyboard.press('Space');
    assert(await copy.isChecked(), 'Native checkbox Space');
    await page.getByRole('radio', { name: 'Good', exact: true }).focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    assert(await page.getByRole('radio', { name: 'Fair', exact: true }).isChecked(), 'Native radio arrow');
    await page.getByRole('checkbox', { name: 'I would like a reply', exact: true }).focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    const reply = page.getByRole('textbox', { name: 'Reply email', exact: true });
    assert(await reply.evaluate((node) => document.activeElement === node), 'Conditional email Tab');
    await reply.fill('preview@example.test');
    await page.keyboard.press('Enter');
    const status = await page.locator('#feedback-example .forms-preview-status').textContent();
    assert(status.includes('Nothing was sent'), 'Enter validates without submitting');
    assert(submissions.length === 0, 'No customer submission requests');
    assert(
      await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0),
      'No draft persistence',
    );
    const delayed = await context.newPage();
    delayed.setDefaultTimeout(15000);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await delayed.route('**/test/fixtures/forms-contact.json', async (route) => {
      await gate;
      await route.continue();
    });
    const requested = delayed.waitForRequest('**/test/fixtures/forms-contact.json');
    await delayed.goto(`${origin}/test/forms.html`, { waitUntil: 'domcontentloaded' });
    await requested;
    await delayed.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', {
      persisted: false,
    })));
    release();
    const late = await delayed.evaluate(async () => {
      const module = await import(new URL('/test/forms-preview.js', window.location.href).href);
      await module.ready;
      return { mounted: document.querySelectorAll('.generic-form').length, registered: module.examples.size };
    });
    assert(late.mounted === 0 && late.registered === 0, 'Late load cannot mount after disposal');
    await delayed.close();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/test/forms.html`);
    await waitForPreview();
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'Mobile preview no overflow',
    );
    const mobile = `${tmpdir()}/eds-forms-mobile.png`;
    await page.screenshot({ path: mobile, fullPage: true });
    report.screenshots.push(mobile);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const iteration of [1, 2, 3, 4, 5]) {
        await page.reload();
        await waitForPreview();
        await page.getByRole('combobox', { name: 'Topic', exact: true }).selectOption('other');
        assert(
          await page.getByRole('textbox', { name: 'Other topic', exact: true }).isVisible(),
          `Conditional interaction after reload ${iteration} at ${width}`,
        );
        await page.locator('#contact-example [type="reset"]').click();
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          `No overflow after reload ${iteration} at ${width}`,
        );
        report.reloads.push({ width, iteration, forms: 2 });
      }
    }
    assert(report.errors.length === 0, JSON.stringify(report.errors));
    assert(report.consoleErrors.length === 0, JSON.stringify(report.consoleErrors));
    assert(report.requestErrors.length === 0, JSON.stringify(report.requestErrors));
    assert(report.httpErrors.length === 0, JSON.stringify(report.httpErrors));
    return report;
  } finally { await context.close(); }
}

const direct = process.argv[1]
  && import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase();
if (direct) {
  if (!process.argv[2]) throw new Error('Pass the existing Playwright module path as the first argument.');
  const load = createRequire(import.meta.url);
  const { chromium } = load(process.argv[2]);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    process.stdout.write(`${JSON.stringify(await runFormsJourney(browser), null, 2)}\n`);
  } finally { await browser.close(); }
}
