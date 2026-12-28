// tests/apply-queue/page.test.mjs — filling steps on a real page. A select left
// on "Please Select" blocks a multi-page form at its next button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { runStep, readFields } from '../../apply-queue/page.mjs';

test('picks a native select option by its text, not a prefix of another', async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage();
  await p.setContent(`<select id="cntry.code"><option>Please Select</option>
    <option value="SE">Swedish Lapland</option><option value="S">Sweden</option></select>`);
  assert.equal(await runStep(p, { sel: '#cntry.code', value: 'Sweden', kind: 'select' }), 'ok: Sweden');
  assert.equal(await p.$eval('select', e => e.value), 'S');
  assert.equal(await runStep(p, { sel: '#cntry.code', value: 'Narnia' }), 'NO MATCH');
  await browser.close();
});

test('a check step needs no selector', async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage();
  await p.setContent('<label><input type="checkbox" id="c"> Not Applicable</label>');
  assert.equal(await runStep(p, { kind: 'check', value: 'Not Applicable' }), 'ok');
  assert.equal(await p.$eval('#c', e => e.checked), true);
  await browser.close();
});

test('labels a Workday questionnaire dropdown by the question beside it', async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage();
  await p.setContent(`<div><div>Are you legally eligible to work in Canada?</div><div>Required</div>
    <div><button id="q1" aria-haspopup="listbox">Select One</button></div></div>`);
  const { fields } = await readFields(p);
  assert.equal(fields.find(f => f.id === 'q1')?.q, 'Are you legally eligible to work in Canada?');
  await browser.close();
});
