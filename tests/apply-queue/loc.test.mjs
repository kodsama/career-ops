import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loc } from '../../apply-queue/page.mjs';

// A locator stub that records the selector it was asked for.
const stub = () => {
  const asked = [];
  return { asked, locator: sel => { asked.push(sel); return { first: () => ({ sel }) }; } };
};

test('a bare field id from form-read finds the element by id, not by tag name', () => {
  const p = stub();
  loc(p, '_systemfield_name');
  assert.deepEqual(p.asked, ['[id="_systemfield_name"]']);
});

test('a CSS selector passes through unchanged', () => {
  const p = stub();
  loc(p, 'input[type=file]');
  assert.deepEqual(p.asked, ['input[type=file]']);
});

test('a #id selector still maps to an id attribute match', () => {
  const p = stub();
  loc(p, '#candidate_first_name');
  assert.deepEqual(p.asked, ['[id="candidate_first_name"]']);
});
