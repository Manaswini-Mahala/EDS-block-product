/** @type {WeakMap<Window, string>} */
const tokens = new WeakMap();

/** @param {Window} win */
export function captureResetToken(win) {
  const url = new URL(win.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const supplied = fragment.getAll('token');
  const queryToken = url.searchParams.has('token');
  if (!fragment.has('token') && !queryToken) return;
  url.hash = '';
  url.searchParams.delete('token');
  tokens.delete(win);
  win.history.replaceState(null, '', `${url.pathname}${url.search}`);
  if (url.pathname === '/reset-password' && !queryToken && supplied.length === 1
    && /^[A-Za-z0-9_-]{43}$/.test(supplied[0])) tokens.set(win, supplied[0]);
}

/** @param {Window} win */
export function takeResetToken(win) {
  const token = tokens.get(win) ?? null;
  tokens.delete(win);
  return token;
}

if (typeof window !== 'undefined') {
  captureResetToken(window);
  window.addEventListener('pagehide', () => tokens.delete(window));
  window.addEventListener('hashchange', () => {
    captureResetToken(window);
    tokens.delete(window);
  });
}
