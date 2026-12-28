// tests/apply-queue/page.test.mjs — filling steps on a real page. A select left
// on "Please Select" blocks a multi-page form at its next button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { runStep } from '../../apply-queue/page.mjs';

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
