import {
  authLabels as labels, authSchemas, passwordRequirements, authPresentation,
} from '../../scripts/config/auth-forms.js';
import { mountFields } from '../../scripts/forms/renderer.js';
import { initializeValues } from '../../scripts/forms/validation.js';
import { inspectPasswordRequirements } from '../../scripts/forms/auth-validation.js';

/** @param {HTMLElement} root
 * @param {import('./authentication-view.types').AuthenticationViewOptions} options
 * @returns {import('./authentication-view.types').AuthenticationView} */
export default function createAuthenticationView(root, options) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new TypeError('Authentication view requires a document window.');
  const lifetime = new AbortController();
  const schema = authSchemas[options.mode];
  const recovery = options.mode === 'forgot-password' || options.mode === 'reset-password';
  /** @template {keyof HTMLElementTagNameMap} Tag
   * @param {Tag} tag @param {string} name @param {string} [text] */
  function element(tag, name, text) {
    const node = doc.createElement(tag);
    node.className = `authentication-view-${name}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const content = element('section', 'content');
  content.classList.add('authentication-view');
  if (recovery) content.classList.add('authentication-view-recovery');
  const artwork = element('div', 'artwork');
  artwork.setAttribute('aria-hidden', 'true');
  if (options.artwork) {
    const media = options.artwork;
    const image = media.tagName === 'IMG'
      ? /** @type {HTMLImageElement} */ (media) : media.querySelector('img');
    if (image) {
      if (image.alt) artwork.removeAttribute('aria-hidden');
      image.addEventListener('error', () => {
        media.hidden = true;
        artwork.dataset.status = 'unavailable';
        artwork.append(element('p', 'artwork-fallback', labels.artwork));
      }, { signal: lifetime.signal, once: true });
    }
    artwork.append(options.artwork);
  }
  const card = element('div', 'card');
  const heading = element(doc.querySelector('main h1') ? 'h2' : 'h1', 'heading', options.heading);
  const description = element('p', 'description', authPresentation[options.mode].description);
  description.hidden = !recovery;
  const instructions = element('aside', 'instructions', labels.resetLifetime);
  const instructionHeading = element('strong', 'instruction-heading', labels.resetInstructions);
  instructions.prepend(instructionHeading);
  instructions.hidden = options.mode !== 'forgot-password';
  const received = element('p', 'instructions', labels.resetReceived);
  received.hidden = true;
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const error = element('p', 'error');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1;
  const success = element('div', 'success');
  success.setAttribute('role', 'status');
  success.setAttribute('aria-atomic', 'true');
  success.tabIndex = -1;
  const form = element('form', 'form');
  form.noValidate = true;
  const mount = mountFields(form, schema, {
    values: initializeValues(schema), onChange: options.onChange, errorSummary: false,
  });
  const submit = element('button', 'submit', labels[options.mode]);
  submit.type = 'submit';
  const retry = element('button', 'retry', labels.verify);
  retry.type = 'button';
  const continueButton = element('button', 'continue', labels.continue);
  continueButton.type = 'button';
  const logout = element('button', 'logout', labels.logout);
  logout.type = 'button';
  const actions = element('div', 'actions');
  actions.append(continueButton, logout);
  const divider = element('div', 'divider', labels.divider);
  divider.setAttribute('aria-hidden', 'true');
  const alternate = element('p', 'alternate');
  /** @type {string} */
  let linkLabel = options.mode === 'login' ? labels.signup : labels.login;
  if (recovery) linkLabel = `\u2190 ${labels.backToLogin}`;
  else alternate.textContent = options.mode === 'login' ? `${labels.signupPrompt} ` : `${labels.loginPrompt} `;
  const link = element('a', 'alternate-link', linkLabel);
  link.href = options.alternateUrl;
  alternate.append(link);
  /** @type {Map<string, HTMLLIElement>} */
  const indicators = new Map();
  if (options.mode === 'register' || options.mode === 'reset-password') {
    const list = element('ul', 'requirements');
    passwordRequirements.forEach((requirement) => {
      const item = element('li', 'requirement', requirement.label);
      indicators.set(requirement.id, item);
      list.append(item);
    });
    const password = form.querySelector(options.mode === 'register'
      ? '[data-field-id="password"]' : '[data-field-id="newPassword"]');
    password?.append(list);
  } else {
    const row = form.querySelector('[data-field-id="rememberMe"]');
    if (row) {
      row.classList.add('authentication-view-remember');
      const forgot = element('a', 'forgot', labels.forgot);
      forgot.href = options.forgotUrl;
      row.append(forgot);
    }
  }
  form.append(submit);
  card.append(
    heading,
    description,
    received,
    status,
    error,
    success,
    actions,
    retry,
    form,
    instructions,
    divider,
    alternate,
  );
  content.append(artwork, card);
  root.append(content);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!submit.disabled) options.onSubmit();
  }, { signal: lifetime.signal });
  form.addEventListener('focusout', (event) => {
    const { target } = event;
    if (!(target instanceof win.Element)) return;
    const field = target.closest('[data-field-id]');
    const id = /** @type {HTMLElement | null} */ (field)?.dataset.fieldId;
    if (id) options.onBlur(id);
  }, { signal: lifetime.signal });
  retry.addEventListener('click', options.onRetry, { signal: lifetime.signal });
  continueButton.addEventListener('click', options.onContinue, { signal: lifetime.signal });
  logout.addEventListener('click', options.onLogout, { signal: lifetime.signal });
  let destroyed = false;
  /** @type {import('./authentication-view.types').AuthenticationView} */
  const view = {
    content,
    update(display) {
      if (destroyed) return;
      mount.update({
        values: display.values,
        errors: display.errors,
        runtime: Object.fromEntries(schema.fields.map((field) => [field.id, {
          disabled: display.disabled || display.pending,
        }])),
      });
      content.setAttribute('aria-busy', String(display.pending));
      status.textContent = display.message;
      status.hidden = !display.message;
      error.textContent = display.error;
      error.hidden = !display.error;
      form.hidden = display.checking || display.authenticated || display.acknowledged;
      actions.hidden = !display.authenticated;
      continueButton.disabled = display.pending;
      logout.disabled = display.pending;
      success.textContent = display.acknowledged ? display.successMessage : '';
      success.hidden = !display.acknowledged;
      retry.hidden = !display.retry;
      retry.disabled = display.pending;
      divider.hidden = recovery || display.checking
        || display.authenticated || display.acknowledged;
      alternate.hidden = display.checking || display.authenticated;
      received.hidden = options.mode !== 'reset-password' || !display.resetAvailable || display.acknowledged;
      instructions.hidden = options.mode !== 'forgot-password' || display.acknowledged;
      submit.disabled = display.disabled || display.pending;
      submit.textContent = display.pending ? labels.pending : labels[options.mode];
      const requirements = inspectPasswordRequirements(String(
        display.values[options.mode === 'reset-password' ? 'newPassword' : 'password'] ?? '',
      ));
      indicators.forEach((item, id) => {
        const met = requirements[/** @type {keyof typeof requirements} */ (id)];
        item.dataset.met = String(met);
        const requirement = passwordRequirements.find((entry) => entry.id === id);
        if (requirement) item.textContent = `${met ? '\u2713' : '\u25cb'} ${requirement.label}`;
      });
    },
    focusField: mount.focusField,
    focusError() { error.focus(); },
    focusSuccess() { success.focus(); },
    clearSensitive() {
      mount.update({
        values: Object.fromEntries(schema.fields.filter(
          (field) => field.type === 'password',
        ).map((field) => [field.id, ''])),
      });
    },
    destroy() {
      if (destroyed) return;
      view.clearSensitive();
      destroyed = true;
      lifetime.abort();
      mount.destroy();
      content.remove();
    },
  };
  return view;
}
