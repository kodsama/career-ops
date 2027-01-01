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

test('a combobox picks from its own visible options, not a hidden list elsewhere', async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage();
  await p.setContent(`<ul style="display:none"><li role="option">Norfolk Island</li><li role="option">Norway</li></ul>
    <input id="q" role="combobox"><ul id="menu"></ul>
    <script>q.addEventListener('input', () => setTimeout(() => {
      menu.innerHTML = '<li role="option">Yes</li><li role="option">No</li>';
      menu.querySelectorAll('li').forEach(li => li.onclick = () => { q.value = li.textContent; menu.innerHTML = ''; });
    }, 1500));</script>`);
  assert.equal(await runStep(p, { sel: '#q', value: 'No', kind: 'select', pick: '^No' }), 'ok: No');
  assert.equal(await p.$eval('#q', e => e.value), 'No');
  await browser.close();
});

test('a select step types into a search input hidden under an overlay', async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage();
  await p.setContent(`<div style="position:relative"><input id="code" style="width:200px">
    <div style="position:absolute;inset:0;background:#fff"></div></div><ul id="l"></ul>
    <script>document.getElementById('code').addEventListener('input', e => {
      document.getElementById('l').innerHTML = /swe/i.test(e.target.value) ? '<li role="option" onclick="this.dataset.picked=1">Sweden (+46)</li>' : '';
    });</script>`);
  assert.equal(await runStep(p, { sel: '#code', value: 'Sweden', pick: 'Sweden \\(\\+46\\)', kind: 'select' }), 'ok: Sweden (+46)');
  assert.equal(await p.$eval('[role=option]', e => e.dataset.picked), '1');
  await browser.close();
});
