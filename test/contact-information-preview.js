import decorate, {
  validateContactInformation, resetContactInformation,
} from '../blocks/contact-information/contact-information.js';

const host = document.getElementById('contact-preview');
const result = document.getElementById('preview-result');

function mount() {
  host.replaceChildren();
  result.textContent = '';
  const block = document.createElement('div');
  block.className = 'contact-information';
  const extended = document.getElementById('configuration').value === 'extended';
  const rows = [
    ['Heading', 'Contact Information'],
    ['Description', "We'll use this to share order updates."],
    ['Schema version', '1'],
    ['Fields', extended ? '/test/fixtures/forms-contact-extended.json' : '/test/fixtures/forms-da-contact.json'],
  ];
  rows.forEach(([key, value]) => {
    const row = document.createElement('div');
    const label = document.createElement('div');
    const cell = document.createElement('div');
    label.textContent = key;
    if (key === 'Fields') {
      const link = document.createElement('a');
      link.href = value;
      link.textContent = value;
      cell.append(link);
    } else cell.textContent = value;
    row.append(label, cell);
    block.append(row);
  });
  host.append(block);
  queueMicrotask(() => decorate(block));
}

document.getElementById('configuration').addEventListener('change', mount);
document.getElementById('container-width').addEventListener('change', (event) => {
  host.style.width = event.target.value;
});
document.getElementById('validate').addEventListener('click', () => {
  const checked = validateContactInformation(host.firstElementChild);
  result.textContent = checked?.valid ? 'Contact format is valid. Nothing was sent.'
    : 'Review the highlighted fields.';
});
document.getElementById('reset').addEventListener('click', () => {
  resetContactInformation(host.firstElementChild);
  result.textContent = '';
});
mount();
