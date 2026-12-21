import { accessLabels as labels } from '../../scripts/config/access-policy.js';

/** @param {HTMLElement} host @param {import('./access-status.types').AccessStatusOptions} options
 * @returns {import('./access-status.types').AccessStatusView} */
export default function createAccessStatus(host, { onRetry, onSignIn }) {
  const doc = host.ownerDocument;
  host.classList.add('access-status');
  host.setAttribute('role', 'main');
  const heading = doc.createElement('h1');
  heading.textContent = 'Account access';
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.tabIndex = -1;
  /** @param {string} text @param {() => void} action */
  function button(text, action) {
    const node = doc.createElement('button');
    node.type = 'button';
    node.className = 'ds-button ds-button-outline';
    node.textContent = text;
    node.addEventListener('click', action);
    return node;
  }
  const retry = button(labels.retry, onRetry);
  const signIn = button(labels.signIn, onSignIn);
  const actions = doc.createElement('div');
  actions.className = 'access-status-actions';
  actions.append(signIn, retry);
  host.append(heading, status, actions);
  return {
    update(decision) {
      const { kind, reason } = decision;
      host.hidden = kind === 'allowed' || kind === 'public';
      /** @type {string} */
      let message = labels.checking;
      if (kind === 'invalid') message = labels.invalid;
      else if (kind === 'signin-required') message = labels.signIn;
      else if (kind === 'unavailable') message = labels.unavailable;
      status.textContent = reason === 'privacy' ? labels.privacy : message;
      retry.hidden = ['checking', 'signin-required', 'invalid'].includes(kind);
      signIn.hidden = kind !== 'signin-required';
    },
    destroy() { host.remove(); },
  };
}
