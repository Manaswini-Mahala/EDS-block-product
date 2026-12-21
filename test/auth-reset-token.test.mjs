/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { captureResetToken, takeResetToken } from '../scripts/reset-token-bootstrap.js';

test('fragment capture removes credentials before retaining a single private handoff', () => {
  const token = 'r'.repeat(43);
  const win = {
    location: new URL(`http://localhost:3000/reset-password?returnTo=%2Fcart#token=${token}`),
    history: { replaceState(state, title, path) { win.location = new URL(path, win.location); } },
  };
  captureResetToken(win);
  assert.equal(win.location.href, 'http://localhost:3000/reset-password?returnTo=%2Fcart');
  assert.equal(takeResetToken(win), token);
  assert.equal(takeResetToken(win), null);
});

test('query, duplicate, malformed and wrong-page credentials are cleaned without acceptance', () => {
  const token = 'r'.repeat(43);
  [
    `/reset-password?token=${token}`, `/reset-password#token=${token}&token=${token}`,
    '/reset-password#token=bad', `/login#token=${token}`,
    `/reset-password?token=bad#token=${token}`,
  ].forEach((path) => {
    const win = {
      location: new URL(path, 'http://localhost:3000'),
      history: { replaceState(state, title, next) { win.location = new URL(next, win.location); } },
    };
    captureResetToken(win);
    assert.equal(win.location.hash, '');
    assert.equal(win.location.searchParams.has('token'), false);
    assert.equal(takeResetToken(win), null);
  });
});
