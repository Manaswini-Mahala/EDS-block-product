import decorate, {
  validateDeliveryAddress, resetDeliveryAddress,
} from '../blocks/delivery-address/delivery-address.js';

const host = document.getElementById('address-preview');
const result = document.getElementById('preview-result');
let block;

function render() {
  const extended = document.getElementById('configuration').value === 'extended';
  const fields = extended ? '/test/fixtures/forms-address-extended.json' : '/test/fixtures/forms-da-address.json';
  block?.remove();
  block = document.createElement('div');
  block.className = 'delivery-address';
  [['Heading', 'Delivery Address'], ['Description', 'Where should we deliver your order?'], ['Schema version', '1'], ['Fields', fields]].forEach(([key, value]) => {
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
  result.textContent = '';
  const current = block;
  queueMicrotask(() => { if (current.isConnected) decorate(current); });
}

document.getElementById('configuration').addEventListener('change', render);
document.getElementById('container-width').addEventListener('change', (event) => {
  host.style.width = event.target.value;
});
document.getElementById('validate').addEventListener('click', () => {
  const validation = validateDeliveryAddress(block);
  result.textContent = validation?.valid ? 'Address is valid.' : 'Review the highlighted fields.';
});
document.getElementById('reset').addEventListener('click', () => {
  resetDeliveryAddress(block);
  result.textContent = '';
});
render();
