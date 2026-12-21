/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createInteraction from '../scripts/utils/commerce-interaction.js';
import { commerceMessages, commerceNotice } from '../scripts/config/commerce.js';
import { deferred } from './commerce-controller-fixtures.mjs';

const result = (values = {}) => ({
  mode: 'guest',
  outcome: 'committed',
  refresh: 'not-needed',
  changed: true,
  durability: 'persisted',
  operationId: null,
  code: null,
  warnings: [],
  ...values,
});
function fixture() {
  let scope = ['guest', null, 'local'];
  const notices = [];
  let updates = 0;
  const interaction = createInteraction({
    isCurrent: () => true,
    getScope: () => scope,
    changed: () => { updates += 1; },
    toast: { show: (notice) => notices.push(notice) },
  });
  return {
    interaction,
    notices,
    updates: () => updates,
    switchOwner: () => { scope = ['account', {}, 'local']; },
  };
}
test('duplicate clicks are blocked per target while unrelated guest targets remain usable', async () => {
  const f = fixture();
  const wait = deferred();
  let calls = 0;
  const action = () => { calls += 1; return wait.promise; };
  const first = f.interaction.run('first', action);
  await f.interaction.run('first', action);
  await f.interaction.run('second', async () => result());
  assert.equal(calls, 1);
  assert.equal(f.interaction.isPending('first'), true);
  wait.resolve(result());
  await first;
  assert.equal(f.interaction.isPending('first'), false);
});
test('old ownership cannot publish feedback or unlock a replacement action', async () => {
  const f = fixture();
  const old = deferred();
  const next = deferred();
  const notice = { title: 'Added', message: 'Confirmed item.' };
  const first = f.interaction.run('item', () => old.promise, { notice });
  f.switchOwner();
  const second = f.interaction.run('item', () => next.promise, { notice });
  old.resolve(result());
  await first;
  assert.equal(f.notices.length, 0);
  assert.equal(f.interaction.isPending('item'), true);
  next.resolve(result());
  await second;
  assert.equal(f.notices.length, 1);
});
test('committed refresh failure invokes success while announcing the required refresh', async () => {
  const f = fixture();
  let committed = 0;
  await f.interaction.run('item', async () => result({ mode: 'account', refresh: 'failed' }), {
    notice: { title: 'Added', message: 'Added item.' },
    committed: () => { committed += 1; },
  });
  assert.equal(committed, 1);
  assert.equal(f.notices[0].message, `Added item.${commerceMessages.refreshSuffix}`);
});
test('uncertainty never invokes committed feedback or automatically repeats the action', async () => {
  const f = fixture();
  let calls = 0;
  let committed = 0;
  await f.interaction.run('item', async () => { calls += 1; return result({ outcome: 'uncertain' }); }, {
    committed: () => { committed += 1; },
  });
  assert.equal(calls, 1);
  assert.equal(committed, 0);
  assert.equal(f.notices[0].message, commerceMessages.uncertain);
  assert.equal(f.notices[0].duration, 0);
});
test('guest Wishlist rejection uses the exact existing-notification message', async () => {
  const f = fixture();
  await f.interaction.run('wishlist', async () => result({
    outcome: 'rejected', code: 'COMMERCE_WISHLIST_LOGIN_REQUIRED',
  }));
  assert.equal(f.notices[0].message, 'Please log in to add items to your wishlist.');
});
test('confirmed cart and saved removals retain neutral feedback through the shared interaction', async () => {
  const f = fixture();
  for (const kind of ['remove-cart', 'remove-saved']) {
    await f.interaction.run(kind, async () => result(), {
      notice: commerceNotice(kind, 'Synthetic item'),
    });
  }
  assert.deepEqual(f.notices.map((notice) => notice.type), ['neutral', 'neutral']);
  assert.equal(f.notices[0].message, 'Synthetic item has been removed from your cart.');
  assert.equal(f.notices[1].message, 'Synthetic item has been removed from your saved items.');
});
test('disposal retires pending UI work without publishing a late notification', async () => {
  const f = fixture();
  const wait = deferred();
  const pending = f.interaction.run('item', () => wait.promise, {
    notice: { title: 'Added', message: 'Confirmed item.' },
  });
  f.interaction.dispose();
  wait.resolve(result());
  await pending;
  assert.equal(f.notices.length, 0);
  assert.equal(f.interaction.isPending('item'), false);
});
