/** @param {import('./filter-summary.types').FilterSummaryOptions} options */
export default function createFilterSummary({ document: doc, onClear }) {
  const element = doc.createElement('section');
  element.className = 'filter-summary';
  element.setAttribute('aria-label', 'Applied filters');
  const active = doc.createElement('div');
  active.className = 'filter-summary-active';
  active.setAttribute('role', 'group');
  active.setAttribute('aria-label', 'Active filters');
  const status = doc.createElement('p');
  status.className = 'filter-summary-status';
  status.setAttribute('role', 'status');
  const clear = doc.createElement('button');
  clear.type = 'button';
  clear.className = 'filter-summary-clear ds-button';
  clear.textContent = 'Clear all filters';
  element.append(active, status, clear);
  /** @type {Map<string, HTMLButtonElement>} */
  const buttons = new Map();
  /** @type {readonly import('./filter-summary.types').FilterSummaryItem[]} */
  let items = [];
  let connected = false;
  /** @param {MouseEvent} event */
  function remove(event) {
    const { target } = event;
    const win = doc.defaultView;
    const button = win && target instanceof win.Element ? target.closest('button') : null;
    if (button) items.find((item) => item.key === button.dataset.filterKey)?.onRemove();
  }
  function connect() {
    if (connected) return;
    connected = true;
    active.addEventListener('click', remove);
    clear.addEventListener('click', onClear);
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    active.removeEventListener('click', remove);
    clear.removeEventListener('click', onClear);
  }
  /** @param {import('./filter-summary.types').FilterSummaryPresentation} value */
  function update(value) {
    items = value.items;
    const focused = [...buttons.values()].find((button) => button === doc.activeElement);
    const focusedIndex = focused ? Array.from(active.children).indexOf(focused) : -1;
    const keys = new Set(items.map((item) => item.key));
    items.forEach(({ key, label }) => {
      if (!buttons.has(key)) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'ds-button';
        button.dataset.filterKey = key;
        const text = doc.createElement('span');
        const icon = doc.createElement('span');
        icon.className = 'filter-summary-remove';
        icon.textContent = 'x';
        icon.setAttribute('aria-hidden', 'true');
        button.append(text, icon);
        buttons.set(key, button);
      }
      const button = buttons.get(key);
      if (!button) return;
      if (button.firstElementChild) button.firstElementChild.textContent = label;
      button.setAttribute('aria-label', `Remove ${label}`);
      button.title = `Remove ${label}`;
      button.disabled = value.disabled;
      button.tabIndex = value.tabIndex;
    });
    const next = items.map(({ key }) => buttons.get(key)).filter((button) => button !== undefined);
    if (next.length !== active.children.length
      || next.some((button, index) => button !== active.children[index])) {
      active.replaceChildren(...next);
      if (focusedIndex >= 0 && focused) {
        const replacement = next.includes(focused)
          ? focused : next[Math.min(focusedIndex, next.length - 1)] ?? clear;
        replacement.focus({ preventScroll: true });
      }
    }
    [...buttons.keys()].forEach((key) => { if (!keys.has(key)) buttons.delete(key); });
    active.hidden = !items.length;
    clear.disabled = value.clearDisabled ?? value.disabled;
    const message = `${items.length} active filters.`;
    if (status.textContent !== message) status.textContent = message;
  }
  return {
    element, active, status, clear, update, connect, disconnect,
  };
}
