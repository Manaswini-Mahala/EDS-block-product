/* eslint-env node, es2021 */
/* eslint-disable no-restricted-syntax, no-await-in-loop, no-loop-func */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  mkdtemp, readFile, rm, writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
// eslint-disable-next-line import/extensions
import { session, customerId } from './auth-fixtures.mjs';
import { customerResult, paymentInput } from './customer-payment-fixtures.mjs';

const chrome = [process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe']
  .find((path) => path && existsSync(path));

async function until(check) {
  const deadline = Date.now() + 15000;
  do {
    const result = await check();
    if (result) return result;
    await delay(25);
  } while (Date.now() < deadline);
  throw new Error(`Protected navigation browser check timed out: ${check}`);
}

test('real Chrome gates Eager initialization, restores intended navigation and protects checkout ownership', {
  skip: chrome ? false : 'Set CHROME_PATH to run Chrome integration',
  timeout: 90000,
}, async (t) => {
  const profile = await mkdtemp(join(tmpdir(), 'eds-protected-browser-'));
  const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    'about:blank'], { stdio: 'ignore' });
  const exited = new Promise((resolve, reject) => { browser.once('exit', resolve); browser.once('error', reject); });
  let socket;
  let send;
  let server;
  let release;
  let phase = 'startup';
  t.after(async () => {
    try {
      if (send && socket?.readyState === WebSocket.OPEN) {
        await Promise.race([exited, delay(3000), send('Browser.close').catch((error) => t.diagnostic(error.message))]);
      }
      await Promise.race([exited, delay(3000)]);
      if (browser.exitCode === null && browser.signalCode === null) {
        const marker = profile.replaceAll("'", "''");
        const stop = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          `$owned = Get-CimInstance Win32_Process -Filter "ProcessId = ${browser.pid}" -ErrorAction Stop;
          if ($null -ne $owned) {
            if ($null -eq $owned.CommandLine -or -not $owned.CommandLine.Contains('--user-data-dir=${marker}')) {
              throw 'Refusing to stop a process without the isolated Chrome profile.'
            }
            Stop-Process -Id ${browser.pid} -Force -ErrorAction Stop
          }`], { stdio: 'ignore' });
        const code = await new Promise((resolve, reject) => {
          stop.once('exit', resolve);
          stop.once('error', reject);
        });
        assert(code === 0 || browser.exitCode !== null || browser.signalCode !== null,
          'Failed to stop owned Chrome');
        if (code !== 0) t.diagnostic('Owned Chrome exited during force-stop.');
      }
      await Promise.race([exited, delay(5000).then(() => { throw new Error('Isolated Chrome did not exit'); })]);
    } finally {
      socket?.close();
      try {
        release?.();
        const fixtureServer = server;
        if (fixtureServer?.listening) {
          fixtureServer.closeAllConnections();
          await new Promise((resolve, reject) => {
            fixtureServer.close((error) => { if (error) reject(error); else resolve(); });
          });
        }
      } finally {
        await rm(profile, {
          recursive: true, force: true, maxRetries: 5, retryDelay: 100,
        });
      }
    }
  });
  const address = await until(async () => {
    try {
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      return path ? `ws://127.0.0.1:${port}${path}` : null;
    } catch (error) {
      if (['ENOENT', 'EBUSY'].includes(error.code)) return null;
      throw error;
    }
  });
  socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const errors = [];
  send = (method, params, sessionId) => new Promise((resolve, reject) => {
    nextId += 1;
    const id = nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome ${method} timed out (${phase})`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({
      id, method, params, ...(sessionId ? { sessionId } : {}),
    }));
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      errors.push(`${details.text}: ${details.exception?.description?.split('\n')[0] ?? 'Unknown error'}`);
    }
    if (message.method === 'Fetch.requestPaused') {
      const url = new URL(message.params.request.url);
      const image = message.params.resourceType === 'Image';
      const rates = ['api.frankfurter.dev', 'api.frankfurter.app'].includes(url.hostname);
      if (image || rates) {
        const body = image
          ? '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"><rect width="24" height="16" fill="purple"/></svg>'
          : JSON.stringify({ base: 'USD', date: new Date().toISOString().slice(0, 10),
            rates: { INR: 83, EUR: 0.95, GBP: 0.8 } });
        send('Fetch.fulfillRequest', {
          requestId: message.params.requestId, responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: image ? 'image/svg+xml' : 'application/json' },
            { name: 'Access-Control-Allow-Origin', value: '*' }],
          body: Buffer.from(body).toString('base64'),
        }, message.sessionId).catch(() => errors.push('Synthetic network interception failed.'));
      } else {
        errors.push(`Unexpected external ${message.params.resourceType} request.`);
        send('Fetch.failRequest', {
          requestId: message.params.requestId, errorReason: 'BlockedByClient',
        }, message.sessionId).catch(() => errors.push('External request blocking failed.'));
      }
    }
    if (!message.id) return;
    const operation = pending.get(message.id);
    if (!operation) return;
    pending.delete(message.id);
    clearTimeout(operation.timer);
    if (message.error) operation.reject(new Error(`Chrome protocol: ${message.error.message}`));
    else operation.resolve(message.result);
  });
  socket.addEventListener('close', () => {
    for (const operation of pending.values()) {
      clearTimeout(operation.timer);
      operation.reject(new Error('Isolated Chrome connection closed'));
    }
    pending.clear();
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.text);
    return result.result.value;
  };
  const checkoutHtml = await readFile(new URL('./checkout-page.html', import.meta.url), 'utf8');
  let origin;
  let source = 'dummyjson';
  let authenticated = false;
  let customer = customerId;
  let hold;

  let sessionRequests = 0;
  let paymentPosts = 0;
  let paymentLookups = 0;
  let sessionStarted = Date.now() - 1000;
  const customerPayments = new Map();
  const blockRequests = [];
  const path = (step) => `${source === 'local' ? '/local' : ''}/${step}`;
  const html = (main, metadata = source) => checkoutHtml.replace('content="dummyjson"', `content="${metadata}"`)
    .replace('<head>', '<head><script>window.SAMPLE_PAGEVIEWS_AT_RATE="off";</script>')
    .replace(/<main>[\s\S]*?<\/main>/, `<main>${main}</main>`);
  server = createServer(async (request, response) => {
    const url = new URL(request.url, origin);
    const respond = (status, type, body) => response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
    const json = (status, body) => {
      if (status === 200 && authenticated && url.pathname.startsWith('/v1/customer/')) {
        response.setHeader('X-EDS-Customer-Id', customer);
      }
      return respond(status, 'application/json', JSON.stringify(body));
    };
    try {
      if (url.pathname.startsWith('/v1/customer/auth/')) {
        if (url.pathname.endsWith('/csrf')) return json(200, { csrfToken: 'a'.repeat(43), expiresAt: Date.now() + 60000 });
        if (request.method === 'DELETE') { authenticated = false; return response.writeHead(204).end(); }
        if (url.pathname.endsWith('/login')) { authenticated = true; sessionStarted = Date.now(); }
        if (request.method === 'GET') { sessionRequests += 1; if (hold) await hold; }
        if (!authenticated) return json(401, { code: 'INVALID_SESSION' });
        const identity = session(Date.now());
        identity.customer.customerId = customer;
        identity.session.createdAt = sessionStarted;
        return json(200, identity);
      }
      if (/^\/v1\/customer\/(?:submissions|orders|upi)(?:\/|$)/.test(url.pathname)) {
        if (!authenticated) return json(401, { code: 'INVALID_SESSION' });
        assert.equal(request.headers['x-eds-customer'], '1');
        if (request.method === 'POST') {
          assert.equal(url.pathname, '/v1/customer/orders');
          assert.equal(request.headers['x-eds-csrf'] === 'a'.repeat(43), true);
          const chunks = [];
          for await (const chunk of request) chunks.push(chunk);
          const input = JSON.parse(Buffer.concat(chunks).toString());
          assert.deepEqual(input, paymentInput('cod', source));
          assert.equal(input.customerId, undefined);
          paymentPosts += 1;
          const result = customerResult('successful', 'cod', source);
          result.submissionId = request.headers['idempotency-key'];
          customerPayments.set(result.orderId, { customer, result });
          return json(200, result);
        }
        paymentLookups += 1;
        if (url.pathname === '/v1/customer/submissions') return json(200, { submission: null });
        const record = customerPayments.get(url.pathname.split('/').at(-1));
        return record?.customer === customer ? json(200, record.result.order) : json(404, { code: 'NOT_FOUND' });
      }
      if (/^\/v1\/(?:submissions|orders|upi)(?:\/|$)/.test(url.pathname)) {
        if (request.method === 'POST') paymentPosts += 1;
        else paymentLookups += 1;
        return json(404, { code: 'NOT_FOUND' });
      }
      if (url.pathname === path('checkout')) return respond(200, 'text/html', checkoutHtml.replace('content="dummyjson"', `content="${source}"`));
      if (url.pathname === path('cart')) return respond(200, 'text/html', html('<div><h1>Guest cart fixture</h1><div class="shopping-cart"><div><div></div></div></div><div class="order-summary"><div><div></div></div></div></div>'));
      if (url.pathname === path('payment')) return respond(200, 'text/html', html('<div><div class="payment"><div><div></div></div></div><div class="delivery-address"><div><div></div></div></div></div>'));
      if (url.pathname === path('order-confirmation')) return respond(200, 'text/html', html('<div><div class="order-confirmation"><div><div></div></div></div></div>'));
      if (url.pathname === '/login') return respond(200, 'text/html', html('<div><div class="authentication"><div><div>Mode</div><div>login</div></div></div></div>'));
      if (url.pathname === '/home') return respond(200, 'text/html', html('<div><h1>Public homepage fixture</h1></div>'));
      if (url.pathname === '/account/profile') return respond(200, 'text/html', html('<div><h1>Protected Profile fixture</h1></div>', 'invalid-catalogue'));
      if (url.pathname === '/nav.plain.html') return respond(200, 'text/html', '<div><p><a href="/">Store</a></p></div><div><ul><li>Products<ul><li><a href="/">Browse products</a></li></ul></li><li><a href="/search">Search</a></li></ul></div><div><p><a href="/wishlist">Wishlist</a></p><p><a href="/search" aria-label="Search"><span class="icon icon-search"></span></a></p></div>');
      if (url.pathname === '/data/products.json') {
        return json(200, [{
          id: 'item', name: 'Fixture product', description: 'Synthetic catalogue', price: 100, stock: 10, image: `${origin}/icons/cart.svg`, brand: 'Fixture', category: 'laptops',
        }]);
      }
      if (url.pathname === '/data/product-enrichment.json') return json(200, { local: {}, dummyjson: {} });
      if (url.pathname.startsWith('/fixture-geography/')) {
        const indian = url.searchParams.get('country') !== 'United States';
        const country = indian ? 'IN' : 'US';
        const data = url.pathname.endsWith('/codes') ? [
          { name: 'India', code: 'IN', dial_code: '+91' },
          { name: 'United States', code: 'US', dial_code: '+1' },
        ] : url.pathname.endsWith('/images') ? [
          { iso2: 'IN', iso3: 'IND', flag: 'https://synthetic.invalid/in.svg' },
          { iso2: 'US', iso3: 'USA', flag: 'https://synthetic.invalid/us.svg' },
        ] : url.pathname.includes('/states/') ? {
          iso2: country, states: [{ name: indian ? 'Karnataka' : 'California', state_code: indian ? 'KA' : 'CA' }],
        } : [indian ? 'Bengaluru' : 'Synthetic City'];
        return json(200, { error: false, data });
      }
      if (url.pathname === '/footer.plain.html') return respond(200, 'text/html', '<div>Fixture footer</div>');
      if (/^\/(?:scripts|components|blocks|styles|icons|test\/fixtures)\/[\w/.-]+\.(?:js|css|svg|json|woff2?)$/.test(url.pathname)) {
        if (/\/blocks\/(?:contact-information|delivery-address|payment)\/.*\.js$/.test(url.pathname)) blockRequests.push(url.pathname);
        let content = await readFile(new URL(`..${url.pathname}`, import.meta.url));
        if (url.pathname === '/scripts/config/customer-http.js') content = content.toString().replace('http://localhost:3003', origin).replace('http://localhost:4191', origin);
        if (url.pathname === '/scripts/config/payment.js') content = content.toString().replace('http://localhost:4191', origin);
        if (url.pathname.endsWith('.js')) {
          content = content.toString()
            .replaceAll('http://localhost:3002', origin)
            .replaceAll('https://countriesnow.space/api/v0.1', `${origin}/fixture-geography`)
            .replaceAll('https://dummyjson.com/products', `${origin}/fixture-products`);
        }
        const types = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
        return respond(200, types[url.pathname.split('.').pop()] ?? 'application/json', content);
      }
      if (url.pathname === '/fixture-products') {
        return json(200, {
          products: [{
            id: 1, title: 'Fixture product', description: 'Synthetic catalogue', price: 100, stock: 10, thumbnail: `${origin}/icons/cart.svg`,
          }],
          total: 1,
          skip: 0,
          limit: 100,
        });
      }
      return respond(404, 'text/plain', 'Not found');
    } catch (error) {
      if (error.code === 'ENOENT') return respond(404, 'text/plain', 'Fixture asset unavailable');
      t.diagnostic(error.message);
      return respond(500, 'text/plain', 'Fixture request failed');
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  origin = `http://localhost:${server.address().port}`;
  const go = async (destination) => {
    phase = `navigate:${source}:${destination.split('?')[0]}`;
    await send('Page.navigate', { url: origin + destination }, sessionId);
    await until(() => evaluate(`location.pathname === ${JSON.stringify(destination.split('?')[0])} && document.readyState !== 'loading'`));
  };
  const ready = async () => {
    try { await until(() => evaluate(`document.querySelector('.contact-information')?.dataset.contactStatus === 'ready'
      && !document.querySelector('main').hidden
      && [...document.querySelectorAll('main .section')].every(n=>n.dataset.sectionStatus==='loaded')`)); }
    catch (error) {
      t.diagnostic(await evaluate(`JSON.stringify({path:location.pathname,mainHidden:document.querySelector('main')?.hidden,
        auth:document.querySelector('.nav-account')?.dataset.authStatus,
        access:document.querySelector('.access-status')?.textContent,
        blocks:[...document.querySelectorAll('main [data-block-name]')].map(n=>({name:n.dataset.blockName,
          status:n.dataset.blockStatus,contact:n.dataset.contactStatus}))})`));
      if (errors.length) t.diagnostic(`Uncaught browser failures: ${errors.join('; ')}`);
      throw error;
    }
  };
  for (const selected of ['local', 'dummyjson']) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    source = selected;
    const postsBefore = paymentPosts;
    authenticated = false;
    customer = customerId;
    hold = new Promise((resolve) => { release = resolve; });
    await go(path('cart'));
    await until(() => evaluate("document.querySelector('.shopping-cart')?.dataset.blockStatus === 'loaded'"));
    assert.equal(await evaluate("document.querySelector('main').hidden"), false, 'Public cart does not wait for restoration');
    hold = null;
    release();
    await until(() => evaluate("document.querySelector('.nav-account')?.dataset.authStatus === 'anonymous'"));
    assert.equal(await evaluate("document.querySelector('.nav-account > a').classList.contains('ds-button-primary')"), true);
    hold = new Promise((resolve) => { release = resolve; });
    const before = blockRequests.length;
    await go(path('checkout'));
    await until(() => evaluate("!!document.querySelector('.access-status')"));
    assert.deepEqual(
      await evaluate("({hidden:document.querySelector('main').hidden,inert:document.querySelector('main').inert,initialized:document.querySelectorAll('main [data-block-status]').length})"),
      { hidden: true, inert: true, initialized: 0 },
    );
    assert.equal(blockRequests.length, before, 'No protected Eager imports before restoration');
    hold = null;
    release();
    await until(() => evaluate("location.pathname === '/login' && !!document.querySelector('.authentication button[type=submit]')"));
    await until(() => evaluate("document.querySelector('.authentication button[type=submit]')?.disabled === false"));
    assert.equal(await evaluate("new URL(location.href).searchParams.get('returnTo')"), path('checkout'));
    await evaluate("for(const [selector,value] of [['email','synthetic@example.test'],['password','SyntheticPassword123']]){const n=document.querySelector('.authentication input[type='+selector+']');n.value=value;n.dispatchEvent(new Event('input',{bubbles:true}));}document.querySelector('.authentication button[type=submit]').click()");
    await until(() => evaluate(`location.pathname === ${JSON.stringify(path('checkout'))}`));
    await ready();
    assert.equal(await evaluate("document.querySelector('.nav-account')?.dataset.authStatus"), 'authenticated');
    assert.equal(await evaluate("document.querySelector('.nav-account-name').textContent"), 'Synthetic Customer');
    assert.equal(await evaluate("document.querySelectorAll('.nav-account a[href=\"/account/profile\"]').length"), 1);
    assert.equal(await evaluate("document.querySelector('.nav-account .nav-drop > button').getAttribute('aria-label')"), 'My Account');
    assert.equal(await evaluate("document.querySelector('.nav-account .nav-drop > button').classList.contains('ds-button-primary')"), false);
    assert.equal(await evaluate("document.querySelector('.nav-account .icon-user').hidden"), false);
    await evaluate("document.querySelector('.nav-account .nav-drop > button').click();document.querySelector('nav').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    assert.equal(await evaluate("document.querySelector('.nav-account .nav-drop > button').getAttribute('aria-expanded')"), 'false');
    assert.equal(await evaluate("(async()=>{const s=await import('/scripts/state/app-state.js');s.setContactDetails({email:'owned@example.test'});s.addToCart(s.getState().products[0].id,1);return s.getState().cart.length===1})()"), true,
      `${source}: synthetic cart addition was accepted`);
    const draftKey = `product-discovery.checkout-draft.v4.${source}`;
    assert.equal(await evaluate(`JSON.parse(sessionStorage.getItem(${JSON.stringify(draftKey)})).ownerCustomerId`), customerId);
    const documentStarted = await evaluate('performance.timeOrigin');
    await send('Page.reload', {}, sessionId);
    await until(() => evaluate(`performance.timeOrigin !== ${documentStarted}`));
    await ready();
    assert.equal(await evaluate("document.querySelector('[data-field-id=email] input').value"), 'owned@example.test');
    hold = new Promise((resolve) => { release = resolve; });
    const checks = sessionRequests;
    await evaluate("window.fixtureDocumentMarker=true;document.dispatchEvent(new Event('visibilitychange'))");
    await until(() => sessionRequests > checks);
    assert.equal(await evaluate("document.querySelector('main').hidden"), true);
    hold = null;
    release();
    await until(() => evaluate("!document.querySelector('main').hidden"));
    assert.equal(await evaluate('window.fixtureDocumentMarker'), true, 'Same customer refresh must not reload');
    assert.equal(await evaluate("document.querySelectorAll('.contact-information form').length"), 1);
    await go(path('cart'));
    await until(() => evaluate("document.querySelector('.shopping-cart')?.dataset.blockStatus === 'loaded'"));
    const history = await send('Page.getNavigationHistory', {}, sessionId);
    const checksBeforeBack = sessionRequests;
    await send('Page.navigateToHistoryEntry', { entryId: history.entries[history.currentIndex - 1].id }, sessionId);
    await until(() => evaluate(`location.pathname === ${JSON.stringify(path('checkout'))} && document.querySelector('.contact-information')?.dataset.contactStatus === 'ready' && !document.querySelector('main').hidden`));
    assert(sessionRequests > checksBeforeBack, 'Back navigation verifies the protected session freshly');
    assert.equal(await evaluate("document.querySelector('[data-field-id=email] input').value"), 'owned@example.test');
    for (const width of [1440, 390]) {
      await send('Emulation.setDeviceMetricsOverride', {
        width, height: 1000, deviceScaleFactor: 1, mobile: width < 900,
      }, sessionId);
      if (width < 900) await evaluate("document.querySelector('.nav-hamburger button').click()");
      await evaluate("document.querySelector('.nav-account .nav-drop > button').click()");
      await delay(100);
      assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false, `${source}/${width}: no overflow`);
      assert.equal(await evaluate("(()=>{const r=document.querySelector('.nav-account ul').getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth})()"), true, `${source}/${width}: account fits`);
      assert.equal(await evaluate("(()=>{const b=document.querySelector('.nav-account-profile');const i=b.querySelector('.icon-user');const c=document.querySelector('.nav-cart .icon');const s=document.querySelector('.nav-tools .icon-search');const a=getComputedStyle(i);return [c,s].every(n=>{const v=getComputedStyle(n);return a.width===v.width&&a.height===v.height&&a.color===v.color})&&getComputedStyle(b).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(b,'::after').content!=='none'})()"), true, `${source}/${width}: outlined icon matches Search/Cart with a chevron`);
      if (width >= 900) {
        assert.equal(await evaluate("(()=>{const icons=[...document.querySelectorAll('.nav-tools :is(.icon-user,.icon-cart,.icon-search)')].map(n=>n.getBoundingClientRect());return Math.max(...icons.map(r=>r.y+r.height/2))-Math.min(...icons.map(r=>r.y+r.height/2))<=1})()"), true, 'Desktop tool icons share vertical alignment');
      }
      if (process.env.EDS_AUTH_UI_SCREENSHOT_DIR) {
        const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
        await writeFile(join(process.env.EDS_AUTH_UI_SCREENSHOT_DIR, `phase8f-${source}-${width}.png`), Buffer.from(data, 'base64'));
      }
      await evaluate("document.querySelector('nav').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    }
    await evaluate("document.querySelector('.nav-account .nav-drop > button').click();[...document.querySelectorAll('.nav-account button')].find(n=>n.textContent==='Sign Out').click()");
    await until(() => evaluate(`location.pathname === ${JSON.stringify(path('cart'))}`));
    assert.equal(await evaluate(`sessionStorage.getItem(${JSON.stringify(draftKey)})`), null);
    await until(() => evaluate("document.querySelector('.shopping-cart')?.dataset.blockStatus === 'loaded'"));
    await until(() => evaluate("(async()=> (await import('/scripts/state/app-state.js')).getState().cart.length===1)()"));
    assert.equal(await evaluate("(async()=> (await import('/scripts/state/app-state.js')).getState().cart.length)()"), 1);
    authenticated = true;
    customer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await go(path('checkout'));
    await ready();
    assert.equal(await evaluate("document.querySelector('[data-field-id=email] input').value"), '');
    await go('/home');
    await until(() => evaluate("document.querySelector('.nav-account')?.dataset.authStatus === 'authenticated'"));
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    await send('Page.bringToFront', {}, sessionId);
    await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
    await evaluate("document.querySelector('.nav-account .nav-drop > button').focus()");
    assert.equal(await evaluate("document.activeElement === document.querySelector('.nav-account .nav-drop > button') && document.hasFocus()"), true);
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r',
    }, sessionId);
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    }, sessionId);
    await until(() => evaluate("document.querySelector('.nav-account .nav-drop > button').getAttribute('aria-expanded') === 'true'"));
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27,
    }, sessionId);
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27,
    }, sessionId);
    assert.equal(await evaluate("document.querySelector('.nav-account .nav-drop > button').getAttribute('aria-expanded')"), 'false');
    assert.equal(await evaluate("document.activeElement === document.querySelector('.nav-account .nav-drop > button') && parseFloat(getComputedStyle(document.activeElement).outlineWidth) > 0"), true);
    const publicDocumentStarted = await evaluate('performance.timeOrigin');
    await evaluate("document.querySelector('.nav-account .nav-drop > button').click();[...document.querySelectorAll('.nav-account button')].find(n=>n.textContent==='Sign Out').click()");
    await until(() => evaluate("document.querySelector('.nav-account')?.dataset.authStatus === 'anonymous'"));
    assert.equal(await evaluate('performance.timeOrigin'), publicDocumentStarted, 'Public logout must not reload');
    assert.equal(await evaluate('location.pathname'), '/home', 'Public logout must not redirect');
    assert.equal(await evaluate("document.querySelector('.nav-account > a').classList.contains('ds-button-primary') && !document.querySelector('.nav-account > a').hidden"), true);
    await send('Emulation.setFocusEmulationEnabled', { enabled: false }, sessionId);
    authenticated = false;
    await go(path('payment'));
    await until(() => evaluate("location.pathname === '/login'"));
    assert.equal(await evaluate('new URLSearchParams(location.search).get("returnTo")'), path('payment'));
    assert.equal(await evaluate("!![...document.querySelectorAll('.access-status button')].find(n=>n.textContent==='Check saved payment')"), false);
    const marker = `product-discovery.payment-submission.v1.${source}`;
    const lookups = paymentLookups;
    await evaluate(`localStorage.setItem(${JSON.stringify(marker)},'11111111-1111-4111-8111-111111111111')`);
    await go(`${path('order-confirmation')}?orderId=11111111-1111-4111-8111-111111111111`);
    await until(() => evaluate("location.pathname === '/login'"));
    assert.equal(await evaluate('new URLSearchParams(location.search).get("returnTo")'),
      `${path('order-confirmation')}?orderId=11111111-1111-4111-8111-111111111111`);
    assert.equal(paymentLookups, lookups);
    assert.equal(paymentPosts, postsBefore);
    assert.notEqual(await evaluate(`localStorage.getItem(${JSON.stringify(marker)})`), null);
    await go(`${path('checkout')}?source=conflicting`);
    await until(() => evaluate("document.querySelector('.access-status')?.textContent.includes('matching, explicit catalogue source metadata')"));
    assert.equal(await evaluate("document.querySelectorAll('main [data-block-status]').length"), 0);
    authenticated = true;
    customer = customerId;
    await go('/home');
    await until(() => evaluate("document.querySelector('.nav-account')?.dataset.authStatus === 'authenticated'"));
    const result = await evaluate(`(async()=>{const {default:create}=await import('/scripts/services/payment-service.js');
      const {authState,captureCustomerAccess}=await import('/scripts/state/auth-state.js');
      const guard=captureCustomerAccess(authState);const client=create();
      try{return await client.submitOrder(${JSON.stringify(paymentInput('cod', source))},crypto.randomUUID(),
        {customerId:guard.customerId,canDispatch:guard.isCurrent})}finally{client.dispose()}})()`);
    assert.equal(result.order.paymentStatus, 'due_on_delivery');
    assert.equal(paymentPosts, postsBefore + 1);
    const confirmation = `${path('order-confirmation')}?orderId=${result.orderId}`;
    await go(confirmation);
    await until(() => evaluate("document.querySelector('.order-confirmation-status')?.dataset.state === 'confirmed'"));
    for (const width of [1440, 390]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 900 }, sessionId);
      assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
      assert.match(await evaluate("document.querySelector('.order-confirmation').textContent"), /Historical synthetic product/);
      assert.match(await evaluate("document.querySelector('.order-confirmation').textContent"), /Synthetic street/);
      assert.match(await evaluate("document.querySelector('.order-confirmation').textContent"), /due on delivery/i);
      assert.match(await evaluate("document.querySelector('.order-confirmation').textContent"), /cart.*pending/i);
    }
    phase = `background-confirmation:${source}:create`;
    const second = await send('Target.createTarget', { url: 'about:blank', background: true });
    const tab = await send('Target.attachToTarget', { targetId: second.targetId, flatten: true });
    phase = `background-confirmation:${source}:runtime`;
    await send('Runtime.enable', {}, tab.sessionId);
    await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] }, tab.sessionId);
    phase = `background-confirmation:${source}:navigate`;
    await send('Page.navigate', { url: origin + confirmation }, tab.sessionId);
    await until(async () => {
      const value = await send('Runtime.evaluate', {
        expression: "document.querySelector('.order-confirmation-status')?.dataset.state",
        returnByValue: true,
      }, tab.sessionId);
      return value.result.value === 'confirmed';
    });
    assert.equal(await evaluate('document.visibilityState'), 'visible',
      'Independent new-tab verification must not start a primary-tab foreground reload');
    await send('Target.closeTarget', { targetId: second.targetId });
    customer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await go(confirmation);
    await until(() => evaluate("document.querySelector('.order-confirmation-status')?.dataset.state === 'unavailable'"));
    assert.equal(await evaluate("document.querySelector('.order-confirmation').textContent.includes('Historical synthetic product')"), false);
    assert.equal(paymentPosts, postsBefore + 1);
    await evaluate('localStorage.clear();sessionStorage.clear()');
    t.diagnostic(`${source}: Header, protected entry, credentialed customer payment, desktop/mobile historical Confirmation and foreign-owner denial passed`);
  }
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  authenticated = false;
  customer = customerId;
  await go('/account/profile');
  await until(() => evaluate("location.pathname === '/login' && document.querySelector('.authentication button[type=submit]')?.disabled === false"));
  assert.equal(await evaluate("new URL(location.href).searchParams.get('returnTo')"), '/account/profile');
  await evaluate("for(const [selector,value] of [['email','synthetic@example.test'],['password','SyntheticPassword123']]){const n=document.querySelector('.authentication input[type='+selector+']');n.value=value;n.dispatchEvent(new Event('input',{bubbles:true}));}document.querySelector('.authentication button[type=submit]').click()");
  await until(() => evaluate("location.pathname === '/account/profile' && !document.querySelector('main').hidden && document.querySelector('.nav-account')?.dataset.authStatus === 'authenticated'"));
  assert.equal(await evaluate("document.querySelector('main h1').textContent"), 'Protected Profile fixture');
  await evaluate("document.querySelector('.nav-account .nav-drop > button').click();[...document.querySelectorAll('.nav-account button')].find(n=>n.textContent==='Sign Out').click()");
  await until(() => evaluate("location.pathname === '/login'"));
  t.diagnostic('Profile guest redirect, Login return and logout passed independently of catalogue metadata.');
  if (errors.length) t.diagnostic(`Uncaught browser failures: ${errors.join('; ')}`);
  assert.deepEqual(errors, []);
});
