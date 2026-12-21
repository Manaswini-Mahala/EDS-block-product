/** @typedef {import('./swatch.types').SwatchOption} SwatchOption */
/** @typedef {import('./swatch.types').SwatchOptionState} OptionState */

let sequence = 0;

/** @template {keyof HTMLElementTagNameMap} Tag
 * @param {Document} doc @param {Tag} tag @param {string} className @param {string} [text] */
function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {Document} doc @param {SwatchOption} option */
function createPresentation(doc, option) {
  const presentation = option.presentation ?? { kind: 'text' };
  if (presentation.kind === 'color') {
    if (!/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(presentation.value)) {
      throw new TypeError('Swatch colors must be three- or six-digit hexadecimal values.');
    }
    const color = element(doc, 'span', 'swatch-color');
    color.style.backgroundColor = presentation.value;
    color.setAttribute('aria-hidden', 'true');
    return { element: color, image: null };
  }
  if (presentation.kind === 'image') {
    const url = new URL(presentation.src, doc.baseURI);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new TypeError('Swatch images must use HTTP or HTTPS without URL credentials.');
    }
    const image = element(doc, 'img', 'swatch-image');
    image.alt = '';
    image.width = 32;
    image.height = 32;
    return { element: image, image, src: url.href };
  }
  return { element: null, image: null };
}

/** @param {Document} doc @param {SwatchOption} option @param {string} name @param {number} index
 * @param {(id: string) => void} onSelect */
function createChoice(doc, option, name, index, onSelect) {
  const label = element(doc, 'label', 'swatch-option');
  const input = element(doc, 'input', 'swatch-input');
  input.type = 'radio';
  input.name = name;
  input.value = option.id;
  input.setAttribute('aria-label', option.label);
  const status = element(doc, 'span', 'swatch-status', 'Unavailable');
  status.id = `${name}-${index}-status`;
  status.hidden = true;
  const presentation = createPresentation(doc, option);
  const { image } = presentation;
  label.append(input);
  if (presentation.element) label.append(presentation.element);
  label.append(element(doc, 'span', 'swatch-text', option.label), status);
  let connected = false;
  function change() {
    if (input.checked && !input.disabled) onSelect(option.id);
  }
  function loaded() { if (image) image.hidden = false; }
  function failed() { if (image) image.hidden = true; }
  function reconcile() {
    if (image?.complete && image.getAttribute('src')) image.hidden = image.naturalWidth === 0;
  }
  function connect() {
    if (connected) return;
    connected = true;
    input.addEventListener('change', change);
    image?.addEventListener('load', loaded);
    image?.addEventListener('error', failed);
    reconcile();
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    input.removeEventListener('change', change);
    image?.removeEventListener('load', loaded);
    image?.removeEventListener('error', failed);
  }
  connect();
  if (image && presentation.src) image.src = presentation.src;
  reconcile();
  return {
    element: label,
    /** @param {boolean} selected @param {OptionState} state */
    update(selected, state) {
      if (input.checked !== selected) input.checked = selected;
      const disabled = state.disabled ?? false;
      if (input.disabled !== disabled) input.disabled = disabled;
      const unavailable = state.unavailable ?? false;
      if (label.dataset.unavailable !== String(unavailable)) {
        label.dataset.unavailable = String(unavailable);
      }
      if (status.hidden !== !unavailable) status.hidden = !unavailable;
      if (unavailable && input.getAttribute('aria-describedby') !== status.id) {
        input.setAttribute('aria-describedby', status.id);
      } else if (!unavailable && input.hasAttribute('aria-describedby')) {
        input.removeAttribute('aria-describedby');
      }
    },
    connect,
    disconnect,
  };
}

/** @param {import('./swatch.types').SwatchGroup} group
 * @param {import('./swatch.types').SwatchOptions} options
 * @returns {import('./swatch.types').SwatchView} */
export default function createSwatchGroup(group, options) {
  const ids = new Set(group.options.map((option) => option.id));
  if (!group.id.trim() || !group.label.trim() || !group.options.length
    || ids.size !== group.options.length
    || group.options.some((option) => !option.id.trim() || !option.label.trim())) {
    throw new TypeError('Swatches require a named group and uniquely identified, named options.');
  }
  const { document: doc } = options;
  const root = element(doc, 'fieldset', 'swatch-group');
  if (options.describedBy) root.setAttribute('aria-describedby', options.describedBy);
  const legend = element(doc, 'legend', 'swatch-legend');
  const selectedLabel = element(doc, 'span', 'swatch-selected');
  legend.append(doc.createTextNode(`${group.label}: `), selectedLabel);
  const choices = element(doc, 'div', 'swatch-options');
  sequence += 1;
  const name = `swatch-${sequence}`;
  const rows = group.options.map((option, index) => ({
    option,
    view: createChoice(doc, option, name, index, (id) => options.onSelect(group.id, id)),
  }));
  choices.append(...rows.map(({ view }) => view.element));
  root.append(legend, choices);
  /** @type {string | null} */
  let selected = null;
  /** @type {Readonly<Record<string, OptionState>>} */
  let states = {};
  /** @param {import('./swatch.types').SwatchUpdate} view */
  function update(view) {
    if (view.selectedOptionId !== undefined) {
      if (view.selectedOptionId !== null && !ids.has(view.selectedOptionId)) {
        throw new RangeError('Unknown swatch selection.');
      }
      selected = view.selectedOptionId;
    }
    if (view.optionStates !== undefined) states = view.optionStates;
    const text = group.options.find((option) => option.id === selected)?.label ?? '';
    if (selectedLabel.textContent !== text) selectedLabel.textContent = text;
    rows.forEach(({ option, view: row }) => row.update(
      selected === option.id,
      Object.hasOwn(states, option.id) ? states[option.id] ?? {} : {},
    ));
  }
  update(options);
  return {
    element: root,
    update,
    connect() { rows.forEach(({ view }) => view.connect()); },
    disconnect() { rows.forEach(({ view }) => view.disconnect()); },
  };
}
