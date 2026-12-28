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
import { runStep, missingRequired } from './page.mjs';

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

try {
  await p.goto(plan.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForTimeout(2500);
  await openForm(p);
  await p.waitForSelector('input[type=email],input[type=file]', { timeout: 30000, state: 'attached' });
  for (const s of plan.steps) {
    try { log.push([s.label, await runStep(p, s)]); }
    catch (e) { log.push([s.label, 'ERR ' + String(e.message).split('\n')[0].slice(0, 120)]); }
  }
  await p.waitForTimeout(800);
  st({ state: 'filled', log, missing: [...new Set(await missingRequired(p))] });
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
