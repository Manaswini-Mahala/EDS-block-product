const originalFetch = window.fetch.bind(window);
const scenario = new URLSearchParams(window.location.hash.slice(1)).get('scenario') ?? '';
let fixture;
try { fixture = JSON.parse(sessionStorage.getItem('order-confirmation-fixture') ?? 'null'); } catch { fixture = null; }
const calls = [];
const unexpected = [];
window.orderConfirmationFixture = { calls, unexpected };
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});
window.fetch = async (input, init = {}) => {
  const url = new URL(input.url ?? input.href ?? input, window.location.href);
  if (url.origin === 'http://localhost:3002') {
    calls.push({ path: url.pathname, method: init.method ?? 'GET' });
    if (url.pathname === '/v1/session') {
      return json({
        token: 'c'.repeat(64),
        expiresAt: Date.now() + 60000,
        checkoutId: null,
        checkout: null,
        singleUserLocalTest: true,
        attempts: fixture?.checkout?.attempts ?? [],
      });
    }
    if (url.pathname.startsWith('/v1/checkouts/')) {
      if (scenario === 'not-found' || !fixture?.checkout) return json({ code: 'NOT_FOUND' }, 404);
      if (scenario === 'unconfirmed') {
        return json({
          ...fixture.checkout,
          lifecycle: 'open',
          completedAt: null,
          canComplete: true,
          canClose: false,
          completedOrder: null,
        });
      }
      return json(fixture.checkout);
    }
    unexpected.push(url.href);
    throw new Error('Unexpected fictional payment operation.');
  }
  if (url.origin !== window.location.origin) {
    unexpected.push(url.href);
    throw new Error('External requests are blocked in this fixture.');
  }
  return originalFetch(input, init);
};
await import('../scripts/scripts.js');
window.orderConfirmationBrowserReady = true;
