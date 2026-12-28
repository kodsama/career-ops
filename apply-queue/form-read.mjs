#!/usr/bin/env node
// List each application form's fields (label, id, type, required, options) so
// the agent can draft answers and a fill plan. Reads only; fills nothing.
//
// Usage: node apply-queue/form-read.mjs <jobs.json> <out-dir>
// jobs.json: [["<row id>", "<posting url>"], ...] -> <out-dir>/<row id>.json
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { freshLaunchOptions } from '../apply-scope.mjs';
import { formUrl, openForm, isWttj, resolveWttj } from './forms.mjs';
import { readFields } from './page.mjs';

const [jobsPath, outDir] = process.argv.slice(2);
if (!jobsPath || !outDir) {
  console.error('Usage: node apply-queue/form-read.mjs <jobs.json> <out-dir>');
  process.exit(2);
}
const jobs = JSON.parse(fs.readFileSync(jobsPath, 'utf8'));
const headless = !jobs.some(([, url]) => isWttj(url));
const browser = await chromium.launch(freshLaunchOptions({ channel: 'chrome', headless }))
  .catch(() => chromium.launch(freshLaunchOptions({ headless })));

const read = async ([id, url]) => {
  const p = await browser.newPage();
  let out;
  let applyUrl;
  try {
    if (isWttj(url)) {
      await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      applyUrl = await resolveWttj(p);
      if (applyUrl !== 'account' && applyUrl) url = applyUrl;
    }
    if (applyUrl === 'account' || applyUrl === null) {
      const title = await p.title();
      out = { title, url, fields: [], wall: true, wttj: applyUrl ? 'account' : /request could not be satisfied/i.test(title) ? 'blocked' : 'no-apply-link' };
    } else {
      await p.goto(formUrl(url), { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await p.waitForTimeout(4000);
      await openForm(p);
      await p.waitForSelector('input[type=email],input[type=file]', { timeout: 15000, state: 'attached' }).catch(() => {});
      out = await readFields(p);
      if (applyUrl) out.applyUrl = applyUrl;
    }
  } catch (e) {
    out = { error: String(e.message).slice(0, 200) };
  }
  fs.writeFileSync(path.join(outDir, id + '.json'), JSON.stringify(out, null, 1));
  await p.close();
};
// WTTJ answers parallel page loads with a CloudFront 403, so its pages go one at a time.
await Promise.all(jobs.filter(([, url]) => !isWttj(url)).map(read));
for (const job of jobs.filter(([, url]) => isWttj(url))) await read(job);
await browser.close();
