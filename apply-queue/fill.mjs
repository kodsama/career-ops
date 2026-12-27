#!/usr/bin/env node
// Fill one application form from a plan, leave it in front for the candidate
// to click Submit, and record the outcome. Never clicks Submit.
//
// Usage: node apply-queue/fill.mjs <plan.json> <status.json>
// plan: { url, steps: [{ sel, value, label, kind?: text|select|file|check|radio, pick? }] }
// status states: filled -> submitted | rejected | closed | error
import { chromium } from 'playwright';
import fs from 'node:fs';
import { freshLaunchOptions } from '../apply-scope.mjs';
import { isSubmitRequest, responseStatus, acceptedSubmit, pageOutcome, openForm } from './forms.mjs';

const [planPath, statusPath] = process.argv.slice(2);
if (!planPath || !statusPath) {
  console.error('Usage: node apply-queue/fill.mjs <plan.json> <status.json>');
  process.exit(2);
}
const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
const st = o => fs.writeFileSync(statusPath, JSON.stringify({ ...o, at: new Date().toISOString() }, null, 1));

// System Chrome when installed, otherwise Playwright's bundled Chromium.
const browser = await chromium.launch(freshLaunchOptions({ channel: 'chrome', headless: false }))
  .catch(() => chromium.launch(freshLaunchOptions({ headless: false })));
const p = await browser.newPage({ viewport: null });
p.setDefaultTimeout(8000);
const log = [];
const posts = [];
p.on('response', r => {
  const q = r.request();
  if (!isSubmitRequest(q.method(), q.url())) return;
  const e = { url: q.url().slice(0, 160), status: r.status() };
  posts.push(e);
  r.text().then(t => { e.status = responseStatus(e.status, t); e.body = t.slice(0, 200); }).catch(() => {});
});

const loc = s => p.locator(s.startsWith('#') ? '[id="' + s.slice(1) + '"]' : s).first();

// React-select style comboboxes: type, wait for options, click the match.
async function selectLike(el, value, pick) {
  await el.click();
  await el.fill('').catch(() => {});
  await el.pressSequentially(value.slice(0, 40), { delay: 40 });
  await p.waitForTimeout(900);
  const opts = p.locator('[role=option]');
  const n = await opts.count();
  if (!n) { await el.press('Enter').catch(() => {}); return 'typed'; }
  const re = new RegExp(pick || value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  for (let i = 0; i < n; i++) {
    const t = await opts.nth(i).innerText();
    if (re.test(t)) { await opts.nth(i).click(); return t; }
  }
  await el.press('Escape').catch(() => {});
  return null;
}

async function step(s) {
  if (s.kind === 'yesno') {
    const entry = p.locator('[class*="fieldEntry"]').filter({ has: p.locator('label', { hasText: s.sel }) }).first();
    await entry.getByRole('button', { name: new RegExp('^' + s.value + '$', 'i') }).click();
    return 'ok';
  }
  const el = loc(s.sel);
  if (s.kind === 'file') { await el.setInputFiles(s.value); await p.waitForTimeout(2000); return 'ok'; }
  if (s.kind === 'check') { await p.getByText(s.value, { exact: false }).first().click(); return 'ok'; }
  if (s.kind === 'radio') {
    await p.locator('[name="' + s.sel + '"]').locator('xpath=..').filter({ hasText: new RegExp(s.value, 'i') }).first().click()
      .catch(() => p.locator('label', { hasText: new RegExp(s.value, 'i') }).first().click());
    return 'ok';
  }
  await el.scrollIntoViewIfNeeded();
  if ((await el.getAttribute('role')) === 'combobox' || s.kind === 'select') {
    const r = await selectLike(el, s.value, s.pick);
    return r ? 'ok: ' + r.slice(0, 60) : 'NO MATCH';
  }
  await el.fill(s.value);
  return 'ok';
}

// Required fields still empty after the plan ran, by their visible label.
const missingRequired = () => p.evaluate(() => [...document.querySelectorAll('input,textarea,select')].filter(e => {
  if (e.type === 'hidden' || e.type === 'submit' || e.type === 'file' || /recaptcha/i.test(e.id + e.name)) return false;
  if (!(e.required || e.getAttribute('aria-required') === 'true')) return false;
  if (e.type === 'radio' || e.type === 'checkbox') return !document.querySelector('[name="' + CSS.escape(e.name) + '"]:checked');
  if (e.getAttribute('role') === 'combobox') {
    const c = e.closest('[class*=select]');
    return !(c && c.querySelector('[class*=single-value],[class*=singleValue]')) && !e.value;
  }
  return !e.value.trim();
}).map(e => {
  const l = (e.id && document.querySelector('label[for="' + CSS.escape(e.id) + '"]')) || e.closest('fieldset')?.querySelector('legend');
  return (l?.innerText || e.name || e.id).trim().slice(0, 100);
}));

try {
  await p.goto(plan.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForTimeout(2500);
  await openForm(p);
  await p.waitForSelector('input[type=email],input[type=file]', { timeout: 30000, state: 'attached' });
  for (const s of plan.steps) {
    try { log.push([s.label, await step(s)]); }
    catch (e) { log.push([s.label, 'ERR ' + String(e.message).split('\n')[0].slice(0, 120)]); }
  }
  await p.waitForTimeout(800);
  st({ state: 'filled', log, missing: [...new Set(await missingRequired())] });
  await p.locator('button', { hasText: /submit/i }).first().scrollIntoViewIfNeeded().catch(() => {});
  await p.bringToFront();

  p.on('close', () => {
    const ok = acceptedSubmit(posts);
    st({ state: ok ? 'submitted' : 'closed', via: ok ? 'submit request accepted before window closed' : undefined, posts, log });
    process.exit(0);
  });
  const deadline = Date.now() + 4 * 3600e3;
  while (Date.now() < deadline) {
    const text = await p.innerText('body').catch(() => '');
    const outcome = pageOutcome(text, p.url());
    if (outcome) {
      st({ state: outcome, log, url: p.url(), posts });
      if (outcome === 'submitted') await p.waitForTimeout(3000);
      break;
    }
    await p.waitForTimeout(2000);
  }
} catch (e) {
  st({ state: 'error', log, msg: String(e.message).slice(0, 300) });
}
await browser.close().catch(() => {});
