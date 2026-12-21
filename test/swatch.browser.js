import createSwatchGroup from '../components/swatch/swatch.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(condition) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('Timed out waiting for isolated Swatches.');
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
}

const group = {
  id: 'memory',
  label: 'RAM',
  options: [
    { id: 'eight', label: '8 GB' },
    { id: 'disabled', label: 'Disabled option' },
    { id: 'sixteen', label: '16 GB' },
  ],
};

const tests = [
  ['standalone CSS owns presentation and updates preserve focused controls', async () => {
    assert(
      document.styleSheets.length === 1
      && new URL(document.styleSheets[0].href).pathname === '/components/swatch/swatch.css',
      'Only the shared Swatch stylesheet may be loaded.',
    );
    const view = createSwatchGroup(group, {
      document,
      selectedOptionId: 'eight',
      optionStates: { disabled: { disabled: true }, sixteen: { unavailable: true } },
      onSelect() {},
    });
    document.getElementById('fixture').append(view.element);
    const inputs = [...view.element.querySelectorAll('input')];
    const labels = [...view.element.querySelectorAll('label')];
    const style = (node) => getComputedStyle(node);
    assert(style(view.element).fontSize === '14px', 'Standalone font size.');
    assert(style(labels[0]).display === 'flex', 'Standalone option layout.');
    const heights = labels.map((label) => label.getBoundingClientRect().height);
    assert(heights.every((height) => height + 0.1 >= 44), `44px targets: ${heights.join(', ')}.`);
    assert(style(labels[0]).borderTopColor === 'rgb(133, 0, 223)', 'Selected border.');
    assert(style(labels[1]).cursor === 'not-allowed', 'Disabled cursor.');
    assert(
      style(labels[2].querySelector('.swatch-text')).textDecorationLine === 'line-through',
      'Unavailable state is not conveyed by color alone.',
    );
    inputs[0].focus();
    assert(document.activeElement === inputs[0], 'Native radio focus.');
    const first = inputs[0];
    view.update({ selectedOptionId: 'sixteen' });
    assert(
      view.element.querySelector('input') === first && document.activeElement === first,
      'Updates preserve focused nodes.',
    );
    view.disconnect();
  }],
  ['standalone color, image fallback and constrained long labels', async () => {
    const view = createSwatchGroup({
      id: 'presentation',
      label: 'Presentation',
      options: [
        {
          id: 'red', label: 'Red', presentation: { kind: 'color', value: '#C62828' },
        },
        {
          id: 'photo',
          label: 'Image unavailable',
          presentation: { kind: 'image', src: '/missing-swatch-image.png' },
        },
        { id: 'long', label: 'LongOption'.repeat(12) },
      ],
    }, { document, onSelect() {} });
    const host = document.getElementById('fixture');
    host.style.width = '280px';
    host.append(view.element);
    const image = view.element.querySelector('img');
    await waitFor(() => image.complete && image.hidden);
    assert(image.parentElement.textContent.includes('Image unavailable'), 'Visible text fallback.');
    assert(
      image.parentElement.querySelector('input').getAttribute('aria-label') === 'Image unavailable',
      'Accessible name survives image failure.',
    );
    assert(getComputedStyle(view.element.querySelector('.swatch-color')).backgroundColor
      === 'rgb(198, 40, 40)', 'Standalone color preview.');
    const boundary = host.getBoundingClientRect().right;
    assert([...view.element.querySelectorAll('label')]
      .every((label) => label.getBoundingClientRect().right <= boundary + 1), 'No narrow-layout overflow.');
    view.disconnect();
  }],
  ['reconnect retains exactly one callback per native selection', async () => {
    let calls = 0;
    const view = createSwatchGroup(group, { document, onSelect() { calls += 1; } });
    document.getElementById('fixture').append(view.element);
    const input = view.element.querySelector('input');
    view.disconnect();
    input.click();
    assert(calls === 0, 'Disconnected callback removed.');
    input.checked = false;
    view.connect();
    view.connect();
    input.click();
    assert(calls === 1, 'Reconnected callback bound once.');
    view.disconnect();
  }],
];

const results = { passed: 0, failed: 0, failures: [] };
await tests.reduce(async (previous, [name, run]) => {
  await previous;
  const result = document.createElement('li');
  try {
    await run();
    results.passed += 1;
    result.textContent = `PASS: ${name}`;
  } catch (error) {
    results.failed += 1;
    results.failures.push({ name, message: error.message });
    result.textContent = `FAIL: ${name}: ${error.message}`;
  } finally {
    document.getElementById('fixture').replaceChildren();
    document.getElementById('fixture').removeAttribute('style');
  }
  document.getElementById('test-results').append(result);
}, Promise.resolve());
window.testResults = results;
document.title = `${results.passed} passed, ${results.failed} failed`;

const keyboardHost = document.getElementById('keyboard-fixture');
const keyboardResult = document.getElementById('keyboard-result');
const keyboardView = createSwatchGroup(group, {
  document,
  selectedOptionId: 'eight',
  optionStates: { disabled: { disabled: true }, sixteen: { unavailable: true } },
  onSelect(groupId, optionId) {
    keyboardView.update({ selectedOptionId: optionId });
    keyboardResult.textContent = `${groupId}: ${optionId}`;
  },
});
const colorView = createSwatchGroup({
  id: 'color',
  label: 'Color',
  options: [
    { id: 'red', label: 'Red', presentation: { kind: 'color', value: '#C62828' } },
    { id: 'blue', label: 'Blue', presentation: { kind: 'color', value: '#1565C0' } },
  ],
}, {
  document,
  selectedOptionId: 'red',
  onSelect(groupId, optionId) {
    colorView.update({ selectedOptionId: optionId });
    keyboardResult.textContent = `${groupId}: ${optionId}`;
  },
});
keyboardHost.append(keyboardView.element, colorView.element);
keyboardHost.addEventListener('keyup', (event) => {
  if (!['ArrowRight', 'ArrowLeft', 'Tab', ' '].includes(event.key)) return;
  const focused = document.activeElement;
  const visible = focused instanceof HTMLInputElement
    && focused.matches(':focus-visible')
    && getComputedStyle(focused.parentElement).outlineStyle === 'solid';
  const memory = keyboardView.element.querySelector(':checked').value;
  const color = colorView.element.querySelector(':checked').value;
  keyboardResult.textContent = `${visible ? 'PASS' : 'FAIL'}: native keyboard focus ring; RAM: ${memory}; Color: ${color}`;
});
window.addEventListener('pagehide', () => {
  keyboardView.disconnect();
  colorView.disconnect();
}, { once: true });
