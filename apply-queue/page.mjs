// Playwright helpers that read and fill the form on an open page. Shared by
// form-read.mjs (one read), fill.mjs (one plan) and session.mjs (page by page).

// form-read reports bare ids (no '#'): a bare word is an id, not a tag name.
const idSel = s => (/^[\w-]+$/.test(s) ? s : s.startsWith('#') ? s.slice(1) : null);
export const loc = (p, s) => {
  const id = idSel(s);
  return p.locator(id === null ? s : '[id="' + id + '"]').first();
};

// React-select style comboboxes: type, wait for options, click the match.
async function selectLike(p, el, value, pick) {
  // Workday's prompt search lays a styled box over its input, so a click never lands: focus and type instead.
  await el.click({ timeout: 3000 }).catch(() => el.focus());
  await el.fill('').catch(() => {});
  await el.pressSequentially(value.slice(0, 40), { delay: 40 });
  // Visible options only: an intl-tel-input phone field keeps its whole country
  // list in the DOM, hidden, and "No" would match "Norfolk Island" there.
  // Location fields fetch their options, so wait for the first to appear.
  const opts = p.locator('[role=option]:visible');
  await opts.first().waitFor({ timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(300);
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

export async function runStep(p, s) {
  if (s.kind === 'yesno') {
    const entry = p.locator('[class*="fieldEntry"]').filter({ has: p.locator('label', { hasText: s.sel }) }).first();
    await entry.getByRole('button', { name: new RegExp('^' + s.value + '$', 'i') }).click();
    return 'ok';
  }
  if (s.kind === 'check') { await p.getByText(s.value, { exact: false }).first().click(); return 'ok'; }
  const el = loc(p, s.sel);
  if (s.kind === 'file') { await el.setInputFiles(s.value); await p.waitForTimeout(2000); return 'ok'; }
  if (s.kind === 'click') { await el.click(); await p.waitForTimeout(1500); return 'ok'; }
  if (s.kind === 'listbox') {
    await el.click();
    await p.waitForTimeout(800);
    await p.locator('[role=option]').filter({ hasText: new RegExp(s.pick || s.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).first().click();
    // Workday re-renders the dropdown after a pick; a click on the next one fails until it settles.
    await p.waitForTimeout(1000);
    return 'ok';
  }
  if (s.kind === 'radio') {
    await p.locator('[name="' + s.sel + '"]').locator('xpath=..').filter({ hasText: new RegExp(s.value, 'i') }).first().click()
      .catch(() => p.locator('label', { hasText: new RegExp(s.value, 'i') }).first().click());
    return 'ok';
  }
  await el.scrollIntoViewIfNeeded();
  // Native selects ignore typing: pick the option whose text matches.
  if (await el.evaluate(e => e.tagName === 'SELECT')) {
    const re = new RegExp(s.pick || '^\\s*' + s.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i');
    const label = (await el.locator('option').allInnerTexts()).find(t => re.test(t));
    if (!label) return 'NO MATCH';
    await el.selectOption({ label });
    await p.waitForTimeout(500);
    return 'ok: ' + label.trim().slice(0, 60);
  }
  if ((await el.getAttribute('role')) === 'combobox' || s.kind === 'select') {
    const r = await selectLike(p, el, s.value, s.pick);
    return r ? 'ok: ' + r.slice(0, 60) : 'NO MATCH';
  }
  await el.fill(s.value);
  return 'ok';
}

// Required fields still empty after the plan ran, by their visible label.
export const missingRequired = p => p.evaluate(() => [...document.querySelectorAll('input,textarea,select')].filter(e => {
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

// Each visible field with its label, type, required flag and options.
export const readFields = p => p.evaluate(() => {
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
      auto: e.getAttribute('data-automation-id') || undefined,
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
  // Workday renders dropdowns as buttons, not selects.
  document.querySelectorAll('button[aria-haspopup="listbox"]').forEach(b => {
    if (!vis(b) || b.closest('header,[data-automation-id="languageSelector"]') || /languageSelector/.test(b.getAttribute('data-automation-id') || '')) return;
    const id = b.id || b.getAttribute('data-automation-id') || '';
    const l = (b.id && document.querySelector('label[for="' + CSS.escape(b.id) + '"]')) || b.closest('[data-automation-id^="formField"]')?.querySelector('label');
    // Workday questionnaires put the question in text beside the dropdown, with no label.
    let q = (l?.innerText || '').trim();
    for (let c = b.parentElement, k = 0; !q && c && k < 6; c = c.parentElement, k++) {
      q = c.innerText.replace(b.innerText, '').replace(/\bRequired\b/g, '').trim();
    }
    fields.push({ key: 'list:' + id, tag: 'button', type: 'listbox', id: b.id, q: (q || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').slice(0, 500), value: b.innerText.trim().slice(0, 80) });
  });
  const buttons = [...document.querySelectorAll('button,[role=button],input[type=submit]')]
    .filter(vis).map(b => (b.innerText || b.value || '').trim().replace(/\s+/g, ' ')).filter(Boolean).slice(0, 40);
  const wall = /sign in|log in|create account/i.test(document.body.innerText.slice(0, 3000)) && !fields.some(x => x.type === 'email');
  return {
    title: document.title, url: location.href, fields, wall, buttons,
    password: !!document.querySelector('input[type=password]'),
    heading: (document.querySelector('h1,h2,[data-automation-id="pageHeader"]')?.innerText || '').trim().slice(0, 120),
  };
});
