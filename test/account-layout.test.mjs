import assert from 'node:assert/strict';
import test from 'node:test';
import prepare from '../scripts/utils/account-layout.js';
import { dom } from './account-ui-fixtures.mjs';
const html = `<div class="section" data-section-status="initialized">
<div class="account-navigation-wrapper"><div class="account-navigation block" data-block-status="initialized"></div></div>
<div class="default-content-wrapper"><h1>Account</h1></div>
<div class="independent-wrapper"><div class="independent block"></div></div>
<div class="section-metadata-wrapper"><div class="section-metadata"><div><div>Style</div><div>account-layout, account-background</div></div></div></div></div>`;
const delivered = `<div class="section account-layout account-background" data-section-status="initialized">
<div class="account-navigation-wrapper"><div class="account-navigation block" data-block-status="initialized"></div></div>
<div class="default-content-wrapper"><h1>My Profile</h1><p>Manage your personal information</p></div>
<div class="user-profile-wrapper"><div class="user-profile block" data-block-status="initialized"></div></div>
<div class="independent-wrapper"><div class="independent block" data-block-status="initialized"></div></div>
</div>`;
test('actual DA class-based delivery creates reusable columns and preserves future blocks and lifecycle', () => {
  for (const input of [delivered, delivered.replace(' account-background', '')]) {
    const { document } = dom();
    const main = document.querySelector('main');
    main.innerHTML = input;
    const section = main.firstElementChild;
    const wrappers = [...section.children];
    const blocks = [...main.querySelectorAll('.block')];
    prepare(main); prepare(main);
    assert.equal(section.classList.contains('account-background'), input === delivered);
    assert.equal(section.dataset.sectionStatus, 'initialized');
    assert.equal(main.querySelectorAll('.account-layout-inner').length, 1);
    assert.equal(main.querySelector('.account-layout-inner').firstElementChild, wrappers[0]);
    assert.deepEqual([...main.querySelector('.account-content').children], wrappers.slice(1));
    assert.deepEqual([...main.querySelectorAll('.block')], blocks);
    assert.equal(blocks.every((block) => block.dataset.blockStatus === 'initialized'), true);
    const future = document.createElement('div');
    future.className = 'future-independent-wrapper';
    section.append(future);
    prepare(main);
    assert.equal(main.querySelector('.account-content').lastElementChild, future);
  }
});
test('class-based malformed layouts fail before mutation, including mixed raw metadata', () => {
  const { document } = dom();
  const main = document.querySelector('main');
  for (const invalid of [
    delivered.replace('account-navigation-wrapper', 'missing-wrapper'),
    delivered.replace('user-profile-wrapper', 'account-navigation-wrapper'),
    delivered.replace('default-content-wrapper', 'account-navigation-wrapper'),
    html.replace('class="section"', 'class="section account-layout"').replace('Style', 'Unknown'),
    delivered.replace(/<div class="account-navigation-wrapper">.*?<\/div><\/div>\n/, ''),
  ]) {
    main.innerHTML = invalid;
    const before = main.innerHTML;
    assert.throws(() => prepare(main), TypeError);
    assert.equal(main.innerHTML, before);
  }
});
test('account layout preserves block order/lifecycle and repeated preparation supports new independent content', () => {
  const { document } = dom();
  const main = document.querySelector('main');
  main.innerHTML = html;
  const before = [...main.querySelectorAll('.block')];
  prepare(main); prepare(main);
  assert.equal(main.querySelectorAll('.account-layout-inner').length, 1);
  assert.equal([...main.querySelectorAll('.block')].every((node, index) => node === before[index]), true);
  assert.equal(main.querySelector('.section').dataset.sectionStatus, 'initialized');
  const extra = document.createElement('div');
  extra.className = 'additional-wrapper';
  main.querySelector('.section').append(extra);
  prepare(main);
  assert.equal(main.querySelector('.account-content').lastElementChild, extra);
  assert.equal(main.querySelector('.section-metadata'), null);
  const duplicate = document.createElement('div');
  duplicate.className = 'account-navigation-wrapper';
  main.querySelector('.section').append(duplicate);
  const malformed = main.innerHTML;
  assert.throws(() => prepare(main), TypeError);
  assert.equal(main.innerHTML, malformed);
});
test('malformed account layout fails before mutation; unrelated layouts remain untouched', () => {
  const { document } = dom();
  const main = document.querySelector('main');
  for (const invalid of [html.replace('Style', 'Unknown'), html.replace('account-background', 'checkout-layout'),
    html.replace('account-layout, account-background', 'account-layout, account-layout'),
    html.replace('<h1>Account</h1>', '<div class="account-navigation-wrapper"></div>')]) {
    main.innerHTML = invalid;
    const before = main.innerHTML;
    assert.throws(() => prepare(main), TypeError);
    assert.equal(main.innerHTML, before);
  }
  main.innerHTML = '<div class="section checkout-layout"><div>Unrelated</div></div>';
  const before = main.innerHTML;
  prepare(main);
  assert.equal(main.innerHTML, before);
});
