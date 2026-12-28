// Users close the form window right after clicking Submit, often before the
// confirmation page renders, so the outcome is read from the submit request too.

const SUBMIT_URL = /application|submit|apply/i;
const NOISE_URL = /analytics|track|log|collect|recaptcha|talentwidgets|cdn-cgi/i;
// Phenom career sites (careers.<company>.com/.../applySubmit) post on every step
// of a multi-step form, so only their confirmation page counts.
const STEP_SAVE_URL = /\/applySubmit\b/i;
const REFUSED_BODY = /"errors"\s*:\s*\[\s*\{|spam|couldn.t submit|"success"\s*:\s*false/i;
const SUCCESS_TEXT = /application (was )?(successfully )?submitted|thank you for applying|thanks for applying|we.ve received your application|application received|thanks for your application|感謝您的申請|已收到/i;
const SUCCESS_URL = /confirmation|\/thank/i;
const REFUSED_TEXT = /flagged as (possible )?spam|couldn.t submit|unable to submit/i;

// Match the path and query only: apply.workable.com would otherwise make every
// POST on the host, Cloudflare checks included, look like a submit.
export function isSubmitRequest(method, url) {
  const { pathname, search } = new URL(url);
  const where = pathname + search;
  return method === 'POST' && SUBMIT_URL.test(where) && !NOISE_URL.test(where);
}

// A 200 can still carry a refusal: Ashby answers its spam block with HTTP 200.
export function responseStatus(httpStatus, body) {
  return REFUSED_BODY.test(body || '') ? 422 : httpStatus;
}

// Ashby answers every submit round-trip with 200, including validation passes,
// so only its explicit FormSubmitSuccess counts there.
export function acceptedSubmit(posts) {
  return posts.some(p => p.status >= 200 && p.status < 400 && !STEP_SAVE_URL.test(p.url)
    && (!/ashbyhq/.test(p.url) || /FormSubmitSuccess/.test(p.body || '')));
}

export function pageOutcome(text, url) {
  if (SUCCESS_TEXT.test(text) || SUCCESS_URL.test(url)) return 'submitted';
  if (REFUSED_TEXT.test(text)) return 'rejected';
  return null;
}

// Ashby and Workable serve the form on a sibling URL of the posting.
export function formUrl(url) {
  if (url.includes('ashbyhq.com') && !url.endsWith('/application')) return url.replace(/\/?(\?.*)?$/, '/application');
  if (url.includes('apply.workable.com') && !/\/apply\/?$/.test(new URL(url).pathname)) return url.replace(/\/?$/, '/apply/');
  return url;
}

// Welcome to the Jungle job pages refuse headless browsers (CloudFront 403).
// Their Apply link goes either to the employer's own ATS, which is then the
// form to read and fill, or to a WTTJ sign-up, which needs the candidate's
// own WTTJ account.
export const isWttj = url => /(^|\.)welcometothejungle\.com$/.test(new URL(url).hostname);

export function wttjApplyTarget(hrefs) {
  const employer = hrefs.find(h => { try { return /^https?:$/.test(new URL(h).protocol) && !isWttj(h); } catch { return false; } });
  if (employer) return employer;
  return hrefs.length ? 'account' : null;
}

export async function resolveWttj(p) {
  await p.locator('a').filter({ hasText: APPLY }).first().waitFor({ timeout: 15000 }).catch(() => {});
  const hrefs = await p.locator('a').filter({ hasText: APPLY }).evaluateAll(as => as.map(a => a.href)).catch(() => []);
  return wttjApplyTarget(hrefs);
}

// Some boards (BambooHR, Teamtailor) show the form only after an Apply click.
// Reading and filling must open it the same way, or a form the read found
// never appears for the fill.
const APPLY = /^\s*(apply( now| for this job| to this job)?|i.m interested|postuler|candidater)\s*$/i;
export async function openForm(p, wait = 4000) {
  const apply = p.getByRole('link', { name: APPLY }).or(p.getByRole('button', { name: APPLY }));
  if (!(await p.locator('input[type=email]').count()) && await apply.count()) {
    await apply.first().click().catch(() => {});
    await p.waitForTimeout(wait);
  }
}

// Multi-page forms (Workday, iSolvedHire, Phenom): session.mjs may move forward
// between pages, but the final send button is the candidate's alone.
const FORWARD = /^\s*(save and continue|save & continue|continue|next|next step|weiter|suivant|continuer)\s*$/i;
const FINAL = /submit|send|envoyer|soumettre|apply/i;
export const isForwardButton = text => FORWARD.test(text) && !FINAL.test(text);

// A page with a password field is a sign-in or account page: the candidate
// fills it, never the agent. A page whose only way on is Submit is the end.
export function pageKind({ password, fields, buttons }) {
  if (password) return 'signin';
  const forward = buttons.some(isForwardButton);
  const final = buttons.some(b => /^\s*submit( application)?\s*$/i.test(b));
  if (fields.length) return 'page';
  if (final && !forward) return 'review';
  return 'wait';
}
