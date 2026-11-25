const instances = new WeakMap();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export default function decorate(block) {
  if (instances.get(block)?.parentElement === block) return;
  const rows = [...block.children];
  const values = rows.map((row) => (row.children.length
    ? [...row.children].map((cell) => cell.textContent.trim()).join(' ') : row.textContent).trim());
  const [headingText = '', placeholder = '', buttonText = '', suggestionsLabel = ''] = values;
  const suggestions = values.slice(4).filter(Boolean);
  const content = element('div', 'ai-product-recommendation-content');
  if (headingText) {
    const header = element('div', 'ai-product-recommendation-heading');
    const icon = element('span', 'ai-product-recommendation-sparkles');
    icon.setAttribute('aria-hidden', 'true');
    const heading = rows[0].querySelector('h1, h2, h3, h4, h5, h6')
      || element('h2', '', headingText);
    header.append(icon, heading);
    content.append(header);
  }
  const layout = element('div', 'ai-product-recommendation-layout');
  const controls = element('div', 'ai-product-recommendation-controls');
  if (placeholder || headingText) {
    const field = element('div', 'ai-product-recommendation-field');
    const icon = element('span', 'ai-product-recommendation-wand');
    icon.setAttribute('aria-hidden', 'true');
    const input = element('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', placeholder || headingText);
    field.append(icon, input);
    controls.append(field);
  }
  if (buttonText) {
    const button = element('button', 'ai-product-recommendation-action', buttonText);
    button.type = 'button';
    button.setAttribute('aria-disabled', 'true');
    controls.append(button);
  }
  if (controls.children.length) layout.append(controls);
  if (suggestionsLabel || suggestions.length) {
    const group = element('div', 'ai-product-recommendation-suggestions');
    if (suggestionsLabel) group.append(element('p', '', suggestionsLabel));
    if (suggestions.length) {
      const list = element('ul');
      suggestions.forEach((text) => list.append(element('li', '', text)));
      group.append(list);
    }
    layout.append(group);
  }
  if (layout.children.length) content.append(layout);
  block.replaceChildren(content);
  instances.set(block, content);
}
