// tests/apply-queue/form-read.test.mjs — form-read must list every question a
// candidate has to answer; a missed one leaves the form unsubmittable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

test('lists Ashby yes/no button questions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'form-read-'));
  const html = path.join(dir, 'form.html');
  fs.writeFileSync(html, `<form>
    <label for="e">Email</label><input id="e" type="email">
    <div class="_fieldEntry_x"><label>Are you a former Acme employee?</label>
      <div class="_container_a _yesno_b"><button type="button">Yes</button><button type="button">No</button>
      <input type="checkbox" style="display:none"></div></div></form>`);
  fs.writeFileSync(path.join(dir, 'jobs.json'), JSON.stringify([['1', 'file://' + html]]));
  execFileSync('node', [path.join(ROOT, 'apply-queue/form-read.mjs'), path.join(dir, 'jobs.json'), dir], { cwd: ROOT, timeout: 60000 });
  const { fields } = JSON.parse(fs.readFileSync(path.join(dir, '1.json'), 'utf8'));
  const q = fields.find(f => f.type === 'yesno');
  assert.equal(q?.q, 'Are you a former Acme employee?');
  assert.deepEqual(q.opts, ['Yes', 'No']);
  fs.rmSync(dir, { recursive: true });
});
