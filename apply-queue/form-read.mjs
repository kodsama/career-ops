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
      out = await p.evaluate(() => {
        const vis = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) || e.type === 'file';
        const labelOf = e => {
          let l = e.id && document.querySelector('label[for="' + CSS.escape(e.id) + '"]');
          if (!l && e.getAttribute('aria-labelledby')) l = document.getElementById(e.getAttribute('aria-labelledby').split(' ')[0]);
          if (!l) l = e.closest('fieldset')?.querySelector('legend') || e.closest('label');
          if (!l) {
            let c = e.parentElement;
            for (let k = 0; k < 4 && c; k++, c = c.parentElement) {
              const x = c.querySelector('label,legend,[class*=label]');
              if (x && !x.contains(e)) { l = x; break; }
            }
          }
          return (l?.innerText || e.getAttribute('aria-label') || e.placeholder || e.name || '').trim().replace(/\s+/g, ' ').slice(0, 300);
        };
        // A group's question sits in a legend, or (Ashby, Lever) in text beside the
        // options: the nearest ancestor with text beyond the option labels holds it.
        const groupLabel = e => {
          const legend = e.closest('fieldset')?.querySelector('legend');
          if (legend) return legend.innerText.trim();
          const opts = [...document.getElementsByName(e.name)].map(labelOf).sort((x, y) => y.length - x.length);
          for (let c = e.parentElement, k = 0; c && k < 7; c = c.parentElement, k++) {
            let t = c.innerText.replace(/\s+/g, ' ');
            for (const o of opts) t = t.replace(o, '');
            if (t.trim()) return t.trim().slice(0, 300);
          }
          return e.name;
        };
        const seen = new Set();
        const fields = [];
        document.querySelectorAll('input,textarea,select').forEach(e => {
          if (e.type === 'hidden' || e.type === 'submit' || !vis(e) || /recaptcha/i.test(e.id + e.name)) return;
          const group = (e.type === 'radio' || e.type === 'checkbox') ? groupLabel(e) : null;
          const key = group ? 'g:' + (e.name || group) : (e.id || e.name || Math.random());
          if (seen.has(key)) { if (group) fields.find(x => x.key === key).opts.push(labelOf(e)); return; }
          seen.add(key);
          fields.push({
            key, tag: e.tagName.toLowerCase(), type: e.type, id: e.id, name: e.name,
            q: group ? group.trim().replace(/\s+/g, ' ') : labelOf(e),
            req: e.required || e.getAttribute('aria-required') === 'true' || /\*\s*$/.test(labelOf(e)),
            opts: e.tagName === 'SELECT' ? [...e.options].map(o => o.text.trim()).filter(Boolean).slice(0, 25) : group ? [labelOf(e)] : undefined,
          });
        });
        // Ashby renders yes/no questions as two buttons over a hidden checkbox.
        document.querySelectorAll('[class*="_yesno_"]').forEach(g => {
          const entry = g.closest('[class*="fieldEntry"]') || g.parentElement;
          const q = (entry.querySelector('label')?.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 300);
          if (q) fields.push({ key: 'yesno:' + q.slice(0, 60), tag: 'button', type: 'yesno', q, req: /\*\s*$/.test(q), opts: ['Yes', 'No'] });
        });
        const wall = /sign in|log in|create account/i.test(document.body.innerText.slice(0, 3000)) && !fields.some(x => x.type === 'email');
        return { title: document.title, url: location.href, fields, wall };
      });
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
