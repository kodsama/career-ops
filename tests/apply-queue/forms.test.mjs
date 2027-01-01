// tests/apply-queue/forms.test.mjs — submit detection for Auto Apply. A wrong
// answer either moves an unsent application to Applied or leaves a sent one failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSubmitRequest, responseStatus, acceptedSubmit, pageOutcome, formUrl, openForm, APPLY, isWttj, wttjApplyTarget, isForwardButton } from '../../apply-queue/forms.mjs';

test('counts ATS submit POSTs, not analytics or GETs', () => {
  assert.equal(isSubmitRequest('POST', 'https://boards-api.greenhouse.io/v1/boards/x/jobs/1/application'), true);
  assert.equal(isSubmitRequest('POST', 'https://job-boards.greenhouse.io/comparaja/jobs/8239233003'), true);
  assert.equal(isSubmitRequest('POST', 'https://job-boards.greenhouse.io/comparaja/jobs/8239233003?_data=routes'), true);
  assert.equal(isSubmitRequest('GET', 'https://job-boards.greenhouse.io/comparaja/jobs/8239233003'), false);
  assert.equal(isSubmitRequest('POST', 'https://api-geocode-earth-proxy.greenhouse.io/v1/autocomplete'), false);
  assert.equal(isSubmitRequest('POST', 'https://careers.airmee.com/applications'), true);
  assert.equal(isSubmitRequest('GET', 'https://careers.airmee.com/applications'), false);
  assert.equal(isSubmitRequest('POST', 'https://x.com/analytics/apply-click'), false);
  assert.equal(isSubmitRequest('POST', 'https://www.google.com/recaptcha/api2/submit'), false);
});

test('a 200 whose body is a refusal counts as refused', () => {
  assert.equal(responseStatus(200, '{"errors":[{"message":"invalid"}]}'), 422);
  assert.equal(responseStatus(200, 'We couldn\'t submit your application'), 422);
  assert.equal(responseStatus(200, '{"success": false}'), 422);
  assert.equal(responseStatus(200, '{"data":{"ok":true}}'), 200);
});

test('Ashby counts only with FormSubmitSuccess', () => {
  const ashby = 'https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSubmitSingleApplicationFormAction';
  assert.equal(acceptedSubmit([{ url: ashby, status: 200, body: '{"formControls":[]}' }]), false);
  assert.equal(acceptedSubmit([{ url: ashby, status: 200 }]), false);
  assert.equal(acceptedSubmit([{ url: ashby, status: 200, body: '{"__typename":"FormSubmitSuccess"}' }]), true);
});

test('other ATSs count on a 2xx/3xx submit, never on a 4xx', () => {
  const gh = 'https://boards.greenhouse.io/x/jobs/1/application';
  assert.equal(acceptedSubmit([{ url: gh, status: 302 }]), true);
  assert.equal(acceptedSubmit([{ url: gh, status: 422 }]), false);
  assert.equal(acceptedSubmit([]), false);
});

test('a step save on a multi-step form is not a submission', () => {
  assert.equal(isSubmitRequest('POST', 'https://www.linkedin.com/talentwidgets/apply-with-linkedin'), false);
  assert.equal(acceptedSubmit([
    { url: 'https://careers.hellofresh.com/careers/applySubmit', status: 200 },
    { url: 'https://careers.hellofresh.com/applySubmit', status: 200 },
  ]), false);
});

test('reads the outcome from the confirmation page', () => {
  assert.equal(pageOutcome('Thank you for applying to Acme!', 'https://x.com/jobs/1'), 'submitted');
  assert.equal(pageOutcome('', 'https://x.com/jobs/1/applications/abc/thanks/'), 'submitted');
  assert.equal(pageOutcome('Alexandre, you have successfully applied for: GMA CTO', 'https://careers.hpe.com/us/en/apply?step=5'), 'submitted');
  assert.equal(pageOutcome('Your application was flagged as possible spam', 'https://x.com'), 'rejected');
  assert.equal(pageOutcome('First name * Last name *', 'https://x.com/apply'), null);
});

test('maps Ashby and Workable postings to their form URL', () => {
  assert.equal(formUrl('https://jobs.ashbyhq.com/acme/123'), 'https://jobs.ashbyhq.com/acme/123/application');
  assert.equal(formUrl('https://jobs.ashbyhq.com/acme/123/application'), 'https://jobs.ashbyhq.com/acme/123/application');
  assert.equal(formUrl('https://apply.workable.com/acme/j/ABC'), 'https://apply.workable.com/acme/j/ABC/apply/');
  assert.equal(formUrl('https://boards.greenhouse.io/acme/jobs/1'), 'https://boards.greenhouse.io/acme/jobs/1');
});

test('an ATS host named apply does not make every POST a submit', () => {
  assert.equal(isSubmitRequest('POST', 'https://apply.workable.com/cdn-cgi/challenge-platform/h/g/jsd/oneshot/17ee31ac63'), false);
  assert.equal(isSubmitRequest('POST', 'https://apply.workable.com/api/v1/jobs/ABC123/apply'), true);
  assert.equal(isSubmitRequest('POST', 'https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSubmitSingleApplicationFormAction'), true);
});

// A page stub: `emails` email inputs, and an Apply control that records clicks.
const stubPage = (emails, hasApply) => {
  const clicks = [];
  const apply = { count: async () => (hasApply ? 1 : 0), first: () => ({ click: async () => clicks.push('apply') }) };
  apply.or = () => apply;
  return {
    clicks,
    getByRole: () => apply,
    locator: () => ({ count: async () => emails }),
    waitForTimeout: async () => {},
  };
};

test('openForm clicks Apply when the form is hidden behind it', async () => {
  const p = stubPage(0, true);
  await openForm(p, 0);
  assert.deepEqual(p.clicks, ['apply']);
});

test('Apply labels open forms but never match a send button', () => {
  for (const l of ['Apply now', 'Postuler', 'Ansök nu', 'Ansök']) assert.match(l, APPLY);
  for (const l of ['Skicka ansökan', 'Submit application', 'Envoyer ma candidature', 'Send']) assert.doesNotMatch(l, APPLY);
});

// A hidden honeypot email input (no domain, display:none) must not count as the form.
const stubPageVisible = (visible, total, hasApply) => {
  const clicks = [];
  const apply = { count: async () => (hasApply ? 1 : 0), first: () => ({ click: async () => clicks.push('apply') }) };
  apply.or = () => apply;
  return {
    clicks,
    getByRole: () => apply,
    locator: sel => ({ count: async () => (sel.includes(':visible') ? visible : total) }),
    waitForTimeout: async () => {},
  };
};

test('openForm clicks Apply when only a hidden honeypot email input exists', async () => {
  const p = stubPageVisible(0, 1, true);
  await openForm(p, 0);
  assert.deepEqual(p.clicks, ['apply']);
});

test('openForm leaves a visible form alone', async () => {
  const p = stubPage(1, true);
  await openForm(p, 0);
  assert.deepEqual(p.clicks, []);
});

test('recognises Welcome to the Jungle job pages', () => {
  assert.equal(isWttj('https://www.welcometothejungle.com/en/companies/payplug/jobs/director-of-technology_paris'), true);
  assert.equal(isWttj('https://payplug.teamtailor.com/jobs/8211754-director-of-technology'), false);
});

test('a WTTJ Apply link to the employer ATS becomes the form to fill', () => {
  assert.equal(wttjApplyTarget(['https://payplug.teamtailor.com/jobs/8211754-director-of-technology']),
    'https://payplug.teamtailor.com/jobs/8211754-director-of-technology');
});

test('a WTTJ Apply link to its own sign-up needs the candidate account', () => {
  assert.equal(wttjApplyTarget(['https://www.welcometothejungle.com/en/companies/mayday/jobs/head-of-engineering_paris/signup?redirect=%2Fapply']), 'account');
  assert.equal(wttjApplyTarget([]), null);
});

test('session moves forward on Next and Save and Continue, never on Submit or Apply', () => {
  for (const t of ['Next', 'Save and Continue', 'Continue', 'Suivant']) assert.equal(isForwardButton(t), true, t);
  for (const t of ['Submit', 'Submit Application', 'Apply', 'Continue and submit', 'Send application']) assert.equal(isForwardButton(t), false, t);
});
