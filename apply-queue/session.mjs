#!/usr/bin/env node
// Fill a multi-page form behind the candidate's own account (Workday,
// iSolvedHire, Phenom) one page at a time. The candidate signs in or creates
// the account in the window this opens; the agent never types a password.
// Never clicks Submit: the last page stays in front for the candidate.
//
// Usage: node apply-queue/session.mjs <url> <session-dir>
// The session writes <dir>/state.json ({ state: signin|page|submitted|closed|error, n })
// and, for each new page, <dir>/page-<n>.json (fields as form-read lists them, plus buttons).
// The agent answers with <dir>/steps-<n>.json: { steps: [...fill.mjs steps], next, again }.
// The session runs the steps, writes <dir>/done-<n>.json, and with next: true clicks
// the page's forward button (Next, Save and Continue), never a Submit. A page is
// sent again only when it changes, when the agent asks with again: true, or
// when the agent writes <dir>/retry.json.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { freshLaunchOptions } from '../apply-scope.mjs';
import { openForm, pageOutcome, isForwardButton } from './forms.mjs';
import { readFields, runStep, missingRequired } from './page.mjs';

const [url, dir] = process.argv.slice(2);
if (!url || !dir) {
  console.error('Usage: node apply-queue/session.mjs <url> <session-dir>');
  process.exit(2);
}
fs.mkdirSync(dir, { recursive: true });
const write = (name, o) => fs.writeFileSync(path.join(dir, name), JSON.stringify({ ...o, at: new Date().toISOString() }, null, 1));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await chromium.launch(freshLaunchOptions({ channel: 'chrome', headless: false }))
  .catch(() => chromium.launch(freshLaunchOptions({ headless: false })));
const p = await browser.newPage({ viewport: null });
p.setDefaultTimeout(8000);
p.on('close', () => { write('state.json', { state: 'closed' }); process.exit(0); });

const deadline = Date.now() + 4 * 3600e3;
let n = 0;
let lastSig = '';
try {
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForTimeout(3000);
  await openForm(p);
  while (Date.now() < deadline) {
    const text = await p.innerText('body').catch(() => '');
    const outcome = pageOutcome(text, p.url());
    if (outcome) { write('state.json', { state: outcome, url: p.url() }); break; }
    const read = await readFields(p).catch(() => null);
    if (!read) { await sleep(2000); continue; }
    // A password field means a sign-in or account page: the candidate's alone.
    const kind = read.password ? 'signin' : 'page';
    const sig = kind + '|' + read.url + '|' + read.heading + '|' + read.fields.map(f => f.key).join(',') + '|' + read.buttons.join(',');
    // retry.json asks for the current page again, after a step the page ignored.
    const retry = path.join(dir, 'retry.json');
    if (sig === lastSig && fs.existsSync(retry)) { fs.renameSync(retry, retry + '.done'); lastSig = ''; }
    if (kind === 'signin' || sig === lastSig) {
      if (sig !== lastSig) write('state.json', { state: kind, n, url: read.url, heading: read.heading });
      lastSig = sig;
      await sleep(2000);
      continue;
    }
    lastSig = sig;
    n += 1;
    write('page-' + n + '.json', { n, ...read });
    write('state.json', { state: 'page', n, url: read.url, heading: read.heading });
    const stepsFile = path.join(dir, 'steps-' + n + '.json');
    while (!fs.existsSync(stepsFile) && Date.now() < deadline) await sleep(1500);
    const plan = JSON.parse(fs.readFileSync(stepsFile, 'utf8'));
    const log = [];
    for (const s of plan.steps || []) {
      try { log.push([s.label, await runStep(p, s)]); }
      catch (e) { log.push([s.label, 'ERR ' + String(e.message).split('\n')[0].slice(0, 120)]); }
    }
    await p.waitForTimeout(800);
    const missing = [...new Set(await missingRequired(p))];
    let moved = false;
    if (plan.next && !missing.length) {
      const forward = p.locator('button,[role=button]').filter({ hasText: /\S/ });
      const count = await forward.count();
      for (let i = 0; i < count && !moved; i++) {
        const b = forward.nth(i);
        if (await b.isVisible() && isForwardButton(await b.innerText())) { await b.click(); moved = true; }
      }
      await p.waitForTimeout(3000);
    }
    write('done-' + n + '.json', { n, log, missing, moved });
    if (plan.again) lastSig = '';
  }
  await p.bringToFront();
  while (Date.now() < deadline) {
    const outcome = pageOutcome(await p.innerText('body').catch(() => ''), p.url());
    if (outcome) { write('state.json', { state: outcome, url: p.url() }); break; }
    await sleep(2000);
  }
} catch (e) {
  write('state.json', { state: 'error', n, msg: String(e.message).slice(0, 300) });
}
await browser.close().catch(() => {});
