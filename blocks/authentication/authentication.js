/* eslint no-use-before-define: ["error", { "functions": false }] */
import {
  authLabels as labels, authSchemas, authPresentation, defaultAuthDestination,
} from '../../scripts/config/auth-forms.js';
import { initializeValues } from '../../scripts/forms/validation.js';
import { validateAuthForm } from '../../scripts/forms/auth-validation.js';
import getAuthController, { initializeAuthentication } from '../../scripts/controllers/auth-controller.js';
import { authState, captureCustomerAccess } from '../../scripts/state/auth-state.js';
import { isAuthenticationEntry } from '../../scripts/config/access-policy.js';
import { applicationEvents, APPLICATION_EVENTS } from '../../scripts/events/application-events.js';
import { buildAuthModeUrl, readAuthDestination, validateAuthDestination } from '../../scripts/utils/auth-navigation.js';
import createAuthenticationView from '../../components/authentication-view/authentication-view.js';
import { AuthServiceError } from '../../scripts/services/auth-service.js';
import { takeResetToken } from '../../scripts/reset-token-bootstrap.js';

/** @typedef {import('../../components/authentication-view/authentication-view.types')
 * .AuthenticationMode} Mode */
/** @typedef {{controller?: ReturnType<typeof getAuthController>,
 * state?: import('../../scripts/models/auth').AuthState,
 * events?: typeof applicationEvents, initialize?: () => Promise<void>,
 * navigate?: (destination: string) => void, resetToken?: () => string | null}} Dependencies */
/** @type {WeakMap<HTMLElement, {content: HTMLElement, destroy: () => void}>} */
const instances = new WeakMap();

/** @param {HTMLElement} block
 * @returns {{mode: Mode, heading: string, destination: string,
 * artwork: HTMLPictureElement | HTMLImageElement | undefined}} */
export function readAuthenticationSettings(block) {
  /** @type {Map<string, HTMLElement>} */
  const rows = new Map();
  Array.from(block.children).forEach((row) => {
    const cells = Array.from(row.children);
    const key = cells[0]?.textContent?.trim().toLowerCase();
    if (!key || cells.length !== 2 || !['mode', 'heading', 'illustration', 'success redirect'].includes(key)
      || rows.has(key)) throw new TypeError(labels.authoring);
    rows.set(key, /** @type {HTMLElement} */ (cells[1]));
  });
  const mode = rows.get('mode')?.textContent?.trim().toLowerCase();
  if (mode !== 'login' && mode !== 'register'
    && mode !== 'forgot-password' && mode !== 'reset-password') throw new TypeError(labels.authoring);
  const heading = rows.get('heading')?.textContent?.trim() || authPresentation[mode].heading;
  if (heading.length > 200) throw new TypeError(labels.authoring);
  const base = block.ownerDocument.location.href;
  const redirectCell = rows.get('success redirect');
  const redirect = redirectCell?.querySelector('a')?.getAttribute('href')
    ?? redirectCell?.textContent?.trim();
  if (redirect && !validateAuthDestination(redirect, base)) throw new TypeError(labels.authoring);
  const illustration = rows.get('illustration');
  if (illustration && illustration.querySelectorAll('img').length > 1) throw new TypeError(labels.authoring);
  const media = illustration?.querySelector('picture') ?? illustration?.querySelector('img');
  const image = media?.tagName === 'IMG'
    ? /** @type {HTMLImageElement} */ (media) : media?.querySelector('img');
  /** @type {HTMLPictureElement | HTMLImageElement | undefined} */
  let artwork;
  if (image) {
    const source = new URL(image.getAttribute('src') ?? '', base);
    if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password) {
      throw new TypeError(labels.authoring);
    }
    const safeImage = docImage(block.ownerDocument, image, source.href);
    artwork = safeImage;
    if (media?.tagName === 'PICTURE') {
      const picture = block.ownerDocument.createElement('picture');
      media.querySelectorAll('source').forEach((node) => {
        const safeSource = block.ownerDocument.createElement('source');
        const candidates = node.srcset.split(',').map((candidate) => {
          const [reference, descriptor, extra] = candidate.trim().split(/\s+/);
          const url = new URL(reference, base);
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
            || extra || (descriptor && !/^[0-9]+(?:\.[0-9]+)?[wx]$/.test(descriptor))) {
            throw new TypeError(labels.authoring);
          }
          return `${url.href}${descriptor ? ` ${descriptor}` : ''}`;
        });
        safeSource.srcset = candidates.join(', ');
        if (node.media) safeSource.media = node.media;
        if (node.type) safeSource.type = node.type;
        picture.append(safeSource);
      });
      picture.append(safeImage);
      artwork = picture;
    }
  }
  return {
    mode,
    heading,
    destination: readAuthDestination(base, redirect),
    artwork,
  };
}

/** @param {Document} doc @param {HTMLImageElement} image @param {string} source */
function docImage(doc, image, source) {
  const safe = doc.createElement('img');
  safe.src = source;
  safe.alt = image.alt;
  if (image.width > 0) safe.width = image.width;
  if (image.height > 0) safe.height = image.height;
  safe.referrerPolicy = 'no-referrer';
  safe.loading = 'lazy';
  return safe;
}

/** @param {HTMLElement} block @param {Dependencies} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) return previous;
  previous?.destroy();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new TypeError('Authentication requires a document window.');
  /** @type {ReturnType<typeof readAuthenticationSettings>} */
  let settings;
  try { settings = readAuthenticationSettings(block); } catch {
    const error = doc.createElement('p');
    error.className = 'authentication-status';
    error.setAttribute('role', 'alert');
    error.textContent = labels.authoring;
    block.replaceChildren(error);
    return undefined;
  }
  const controller = dependencies.controller ?? getAuthController();
  const state = dependencies.state ?? authState;
  const events = dependencies.events ?? applicationEvents;
  const navigate = dependencies.navigate ?? ((destination) => win.location.replace(destination));
  const lifetime = new AbortController();
  const schema = authSchemas[settings.mode];
  const recovery = settings.mode === 'forgot-password' || settings.mode === 'reset-password';
  /** @type {string | null} */
  let resetToken = null;
  if (settings.mode === 'reset-password') {
    resetToken = dependencies.resetToken ? dependencies.resetToken() : takeResetToken(win);
  }
  let values = initializeValues(schema);
  const touched = new Set();
  let submitted = false;
  let pending = false;
  let acknowledged = false;
  let message = '';
  let generation = 0;
  let destroyed = false;
  let sessionResolved = false;
  let redirected = false;
  let lastRevision = -1;
  let retryAt = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let retryTimer;
  block.replaceChildren();
  const view = createAuthenticationView(block, {
    mode: settings.mode,
    heading: settings.heading,
    alternateUrl: buildAuthModeUrl(settings.mode === 'login' ? 'register' : 'login', settings.destination, doc.location.href),
    forgotUrl: buildAuthModeUrl('forgot-password', settings.destination, doc.location.href),
    ...(settings.artwork ? { artwork: settings.artwork } : {}),
    onChange(id, value) {
      if (destroyed || pending) return;
      values = initializeValues(schema, { ...values, [id]: value });
      message = '';
      render();
    },
    onBlur(id) { touched.add(id); render(); },
    onSubmit() { submit(); },
    onRetry() { act(() => controller.restoreSession().then(() => {})); },
    onContinue() {
      if (state.getSnapshot().status === 'authenticated' && !pending) navigate(settings.destination);
    },
    onLogout() { clearSensitive(); act(() => controller.logout()); },
  });
  function clearSensitive(clearToken = true) {
    if (clearToken) resetToken = null;
    values = initializeValues(schema, {
      ...values,
      ...Object.fromEntries(schema.fields.filter((field) => field.type === 'password')
        .map((field) => [field.id, ''])),
    });
    view.clearSensitive();
  }
  function render() {
    if (destroyed) return;
    const snapshot = state.getSnapshot();
    if (sessionResolved && !recovery && !submitted
      && isAuthenticationEntry(doc.location.pathname) && captureCustomerAccess(state)) {
      if (!redirected) { redirected = true; navigate(defaultAuthDestination); }
      return;
    }
    const checked = validateAuthForm(settings.mode, values);
    const busy = pending || snapshot.operation.phase === 'pending' || (!recovery && !sessionResolved);
    const authenticated = !recovery && snapshot.status === 'authenticated';
    const errors = Object.fromEntries(Object.entries(checked.errors)
      .filter(([id]) => submitted || touched.has(id)));
    let status = '';
    if (authenticated) status = labels.signedIn;
    else if (busy) status = snapshot.operation.kind === 'restore' ? labels.checking : labels.pending;
    let error = message;
    if (!error && !acknowledged) {
      if (settings.mode === 'reset-password' && !resetToken) error = labels.resetMissing;
      else if (snapshot.status === 'unavailable') error = labels.unavailable;
    }
    /** @type {string} */
    let successMessage = authPresentation[settings.mode].success;
    if (settings.mode === 'reset-password' && snapshot.status === 'unavailable') {
      successMessage = labels.resetSessionUnavailable;
    }
    view.update({
      values,
      errors,
      pending: busy,
      checking: !recovery && (!sessionResolved || ['unknown', 'unavailable'].includes(snapshot.status)),
      disabled: (!recovery && snapshot.status !== 'anonymous') || Date.now() < retryAt
        || (settings.mode === 'reset-password' && !resetToken),
      authenticated,
      acknowledged,
      message: status,
      error,
      retry: !authenticated && ['unknown', 'unavailable'].includes(snapshot.status) && !busy,
      resetAvailable: !!resetToken,
      successMessage,
    });
  }
  /** @param {unknown} error */
  function showFailure(error) {
    const failure = error instanceof AuthServiceError
      ? error : state.getSnapshot().operation.failure;
    const code = failure?.code ?? '';
    message = labels.failed;
    if (code === 'INVALID_CREDENTIALS') message = labels.invalidCredentials;
    else if (code === 'SESSION_ALREADY_ACTIVE') message = labels.active;
    else if (code === 'RATE_LIMITED') message = labels.limited;
    else if (code === 'INVALID_RESET_TOKEN') {
      message = labels.resetInvalid;
      clearSensitive();
    } else if (failure?.uncertain) {
      message = authPresentation[settings.mode].uncertain;
    }
    if (code === 'RATE_LIMITED') {
      retryAt = Date.now() + (failure?.retryAfter ?? 1) * 1000;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { retryAt = 0; render(); }, Math.max(0, retryAt - Date.now()));
    }
    if (failure?.uncertain) clearSensitive();
  }
  /** @param {() => Promise<unknown>} action */
  function act(action) {
    if (destroyed || pending || state.getSnapshot().operation.phase === 'pending') return;
    pending = true;
    message = '';
    const current = generation;
    render();
    Promise.resolve().then(action).catch((error) => {
      if (!destroyed && current === generation) { showFailure(error); render(); view.focusError(); }
    }).finally(() => {
      if (!destroyed && current === generation) { pending = false; render(); }
    });
  }
  function submit() {
    if (destroyed || pending || acknowledged || (!recovery && (!sessionResolved
      || state.getSnapshot().status !== 'anonymous'))
      || (settings.mode === 'reset-password' && !resetToken)
      || state.getSnapshot().operation.phase === 'pending' || Date.now() < retryAt) return;
    submitted = true;
    const checked = validateAuthForm(settings.mode, values);
    render();
    if (!checked.valid) {
      Object.keys(checked.errors).some((id) => view.focusField(id));
      return;
    }
    const current = generation;
    act(async () => {
      if (recovery) {
        if (settings.mode === 'forgot-password') {
          await controller.requestPasswordReset({ email: String(checked.values.email) });
        } else {
          if (!resetToken) return;
          await controller.resetPassword({
            token: resetToken,
            newPassword: String(checked.values.newPassword),
            confirmPassword: String(checked.values.confirmPassword),
          });
        }
        if (destroyed || current !== generation) return;
        acknowledged = true;
        clearSensitive();
        render();
        view.focusSuccess();
      } else if (settings.mode === 'register') {
        await controller.register({
          email: String(checked.values.email),
          password: String(checked.values.password),
          fullName: String(checked.values.fullName),
          confirmPassword: String(checked.values.confirmPassword),
        });
        if (destroyed || current !== generation) return;
        acknowledged = true;
        clearSensitive();
        render();
        view.focusSuccess();
      } else {
        await controller.login({
          email: String(checked.values.email),
          password: String(checked.values.password),
          rememberMe: checked.values.rememberMe === true,
        });
        if (destroyed || current !== generation || state.getSnapshot().status !== 'authenticated') return;
        clearSensitive();
        navigate(settings.destination);
      }
    });
  }
  const updated = () => {
    const snapshot = state.getSnapshot();
    if (snapshot.revision === lastRevision || destroyed) return;
    lastRevision = snapshot.revision;
    if (!recovery && snapshot.status === 'authenticated') clearSensitive();
    render();
  };
  const offState = events.subscribe(APPLICATION_EVENTS.AUTH_STATE_CHANGED, updated);
  const offOperation = events.subscribe(APPLICATION_EVENTS.AUTH_OPERATION_CHANGED, updated);
  const observer = new win.MutationObserver(() => {
    if (!block.isConnected || !block.contains(view.content)) destroy();
  });
  function destroy() {
    if (destroyed) return;
    clearSensitive();
    destroyed = true;
    generation += 1;
    pending = false;
    clearTimeout(retryTimer);
    lifetime.abort();
    observer.disconnect();
    offState();
    offOperation();
    view.destroy();
    instances.delete(block);
  }
  win.addEventListener('pagehide', (event) => {
    generation += 1;
    pending = false;
    clearSensitive();
    if (!event.persisted || !block.isConnected) destroy();
  }, { signal: lifetime.signal });
  win.addEventListener('pageshow', (event) => {
    clearSensitive(event.persisted === true);
    render();
  }, { signal: lifetime.signal });
  if (settings.mode === 'reset-password') {
    win.addEventListener('hashchange', () => {
      generation += 1;
      pending = false;
      clearSensitive();
      render();
    }, { signal: lifetime.signal });
  }
  observer.observe(doc.body, { childList: true, subtree: true });
  instances.set(block, { content: view.content, destroy });
  render();
  const initialize = dependencies.initialize ?? (() => initializeAuthentication(doc));
  initialize().then(() => {
    if (!destroyed) { sessionResolved = true; render(); }
  }).catch(() => {
    if (!destroyed) { sessionResolved = true; message = labels.unavailable; render(); }
  });
  return instances.get(block);
}
