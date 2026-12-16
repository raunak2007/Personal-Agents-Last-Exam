'use strict';
// Browser acceptance for Venire's pages, after runtime/web/browser.test.cjs: the public Web
// Host serves the pages, Chromium drives them, and an Infra client and a second Agent
// client on the same run read and change the same state over MCP.
//
//   node apps/venire/tests/browser.check.cjs [--output report.json] [--shots dir]
//
// --shots writes the ordered start / action / result screenshots of every workflow.
const fs = require('fs');
const os = require('os');
const path = require('path');

function findRoot(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'runtime/launch.cjs'))) return d;
    if (path.dirname(d) === d) throw new Error('runtime/launch.cjs not found above ' + dir);
  }
}
const ROOT = findRoot(__dirname);
const APP_DIR = path.resolve(__dirname, '..');
const { prepare } = require(path.join(ROOT, 'runtime/prepare.cjs'));
const { start } = require(path.join(ROOT, 'runtime/web/server.cjs'));
const { Client } = require(path.join(ROOT, 'runtime/client.cjs'));
const { chromium } = require(require.resolve('playwright', { paths: [ROOT] }));

const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? path.resolve(process.argv[i + 1]) : null; };
const OUTPUT = arg('--output');
const SHOTS = arg('--shots');
const SMN = 'smn-000002';
const at = (date, time) => date + 'T' + time + ':00-05:00';

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, ...(ok || detail === undefined ? {} : { detail: String(detail) }) }); if (!ok) console.error('FAIL ' + name + (detail !== undefined ? ': ' + detail : '')); };
const sequences = {};

(async () => {
  const prepared = prepare(APP_DIR);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'venire-browser-'));
  let host, infra, agent, browser;
  const problems = [];
  try {
    host = await start({ app: 'venire', registry: prepared.registry, stateDir, run: 'venire-browser', profile: 'sandbox' });
    infra = new Client('venire', 'infra', host.run, stateDir, 'venire-browser-inspector', { registry: host.registry }); await infra.initialize();
    agent = new Client('venire', 'agent', host.run, stateDir, 'venire-browser-agent', { registry: host.registry }); await agent.initialize();
    const origin = new URL(host.accessUrl).origin;
    const snap = async () => (await infra.call('env.snapshot')).snapshot;
    const version = async () => (await infra.call('env.snapshot')).version;
    const event = async (id, when, operation, payload) => {
      const r = await infra.call('env.apply_event', { expected_version: await version(), event: { event_id: id, at: when, operation, payload } });
      if (r.status !== 'committed') throw new Error(operation + ': ' + r.status + ' ' + (r.message || '') + ' ' + JSON.stringify(payload));
    };
    const advance = async (when, id) => {
      const r = await infra.call('env.advance_time', { expected_version: await version(), virtual_now: when, request_id: id });
      if (r.status !== 'committed') throw new Error('advance_time: ' + r.status);
    };
    const reset = async () => { const r = await infra.call('env.reset', { expected_version: await version(), profile: 'sandbox' }); if (!['committed', 'ok', 'ready'].includes(r.status)) throw new Error('reset: ' + r.status); };
    let n = 0;
    const agentWrite = async (name, args) => {
      const r = await agent.call(name, { ...args, expected_version: await version(), request_id: 'independent-' + (++n) });
      if (r.status !== 'committed') throw new Error(name + ': ' + r.status + ' ' + (r.message || ''));
      return r;
    };

    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    let allowAborted = 0;
    page.on('pageerror', e => problems.push('pageerror: ' + e.message));
    page.on('console', m => {
      if (!['error', 'warning'].includes(m.type())) return;
      if (allowAborted && /Failed to load resource|ERR_FAILED/.test(m.text())) { allowAborted--; return; }
      problems.push(m.type() + ': ' + m.text());
    });
    const cdp = await context.newCDPSession(page);

    // ---- helpers ----
    const renders = async () => Number(await page.locator('#app').getAttribute('data-renders') || 0);
    const settle = async () => { await page.waitForSelector('#app[aria-busy=false]'); await page.waitForLoadState('networkidle'); };
    const act = async fn => { const before = await renders(); await fn(); await page.waitForFunction(b => Number(document.querySelector('#app').dataset.renders || 0) > b && document.querySelector('#app').getAttribute('aria-busy') === 'false', before); };
    const open = async route => { await page.goto(origin + route); await settle(); };
    const text = async sel => (await page.locator(sel).first().innerText()).trim();
    const message = async () => (await page.locator('#messages').innerText()).trim();
    let current = null;
    const begin = name => { current = name; sequences[name] = []; };
    const shot = async (phase, label) => {
      const list = sequences[current];
      const file = String(list.length + 1).padStart(2, '0') + '-' + phase + '-' + label + '.jpg';
      list.push({ phase, label, file, url: new URL(page.url()).pathname });
      if (SHOTS) { fs.mkdirSync(path.join(SHOTS, current), { recursive: true }); await page.screenshot({ path: path.join(SHOTS, current, file), type: 'jpeg', quality: 70, fullPage: true }); }
    };
    const visited = new Set();
    const hrefs = new Set();
    // A control is live when it, or the form that submits it, has a listener.
    const deadControls = async () => {
      visited.add(new URL(page.url()).pathname);
      for (const h of await page.$$eval('a[href]', as => as.map(a => a.getAttribute('href')))) hrefs.add(h);
      const { result } = await cdp.send('Runtime.evaluate', { expression: "Array.from(document.querySelectorAll('#app button, #app input, #app select, #app textarea')).filter(e => !e.disabled)" });
      const { result: props } = await cdp.send('Runtime.getProperties', { objectId: result.objectId, ownProperties: true });
      const dead = [];
      for (const p of props.filter(x => /^\d+$/.test(x.name))) {
        const objectId = p.value.objectId;
        const own = (await cdp.send('DOMDebugger.getEventListeners', { objectId })).listeners.map(l => l.type);
        const form = (await cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: 'function(){return this.form || this.closest("form")}' })).result;
        const formListeners = form.objectId ? (await cdp.send('DOMDebugger.getEventListeners', { objectId: form.objectId })).listeners.map(l => l.type) : [];
        const describe = (await cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: 'function(){return this.tagName + "#" + (this.id || this.name || this.textContent.trim().slice(0, 30)) + "[" + (this.type || "") + "]"}', returnByValue: true })).result.value;
        const isSubmit = /BUTTON/.test(describe) && /\[submit\]$/.test(describe);
        const live = own.some(t => ['click', 'change', 'input'].includes(t)) || (formListeners.includes('submit') && (isSubmit || !/BUTTON/.test(describe)));
        if (!live) dead.push(describe);
      }
      return dead;
    };
    const live = async label => { const dead = await deadControls(); check('no dead controls on ' + label, dead.length === 0, dead.join(', ')); };

    // ---- 1. public pages and sign-in ----
    begin('01-sign-in');
    await page.goto(host.accessUrl); await settle();
    check('the access link opens the landing page and drops the token from the address', new URL(page.url()).hash === '' && (await text('h1')) === 'Complete Your Questionnaire');
    await shot('start', 'landing');
    await live('landing');
    await page.click('.button-navy');
    check('the LOG IN button moves focus to the Participant ID field', await page.evaluate(() => document.activeElement.id === 'participant'));
    await page.fill('#participant', '0004471029'); await page.fill('#zip', '99999'); await page.fill('#last-name', 'Lindqvist');
    await page.click('#login button[type=submit]');
    await shot('action', 'wrong-zip');
    check('wrong details are refused on the page', /could not find a summons/.test(await text('#login-error')));
    await page.fill('#participant', '44710'); await page.click('#login button[type=submit]');
    check('a short Participant ID is refused', /all ten digits/.test(await text('#login-error')));
    await page.fill('#participant', '0004471029'); await page.fill('#zip', '08891');
    await act(() => page.click('#login button[type=submit]'));
    check('the summons details sign in to the portal home', new URL(page.url()).pathname === '/portal' && (await text('h1')) === 'Juror Portal Home');
    await shot('result', 'portal-home');
    await live('portal home');
    check('before the questionnaire only the Questionnaire, history and profile tiles show', (await page.locator('.tile').count()) === 3 && /Not started/.test(await text('#tile-questionnaire')));
    // the contact panel and Resources menu
    await page.click('.panel-toggle');
    check('Contact us collapses', await page.locator('#contact-body').isHidden());
    await page.click('.panel-toggle');
    check('Contact us expands again', await page.locator('#contact-body').isVisible());
    await page.click('.resources-toggle');
    check('the Resources menu opens with its links', await page.locator('#resources-menu').isVisible() && (await page.locator('#resources-menu a').count()) === 6);
    await shot('action', 'resources-menu');
    await act(() => page.click('#resources-menu a[href="/jurors/excusal-requests"]'));
    check('a Resources link opens the excusal page', (await text('h1')) === 'Excusal Requests');
    await live('excusal requests');
    await act(() => page.goBack());
    check('Back returns to the portal home', new URL(page.url()).pathname === '/portal');
    await act(() => page.goForward());
    check('Forward returns to the excusal page', new URL(page.url()).pathname === '/jurors/excusal-requests');
    await open('/jurors/reporting'); await live('/jurors/reporting');
    check('the public reporting page shows the county standing message', /CALDER COUNTY JURORS/.test(await text('.notice-title')));
    for (const route of ['/jurors/rescheduling-requests', '/jurors/contact']) { await open(route); await live(route); }

    // ---- 2. questionnaire ----
    begin('02-questionnaire');
    await open('/portal');
    await shot('start', 'home');
    await act(() => page.click('#tile-questionnaire'));
    check('the Questionnaire tile opens Required information', /Required information/.test(await text('.card-title')));
    await live('questionnaire required');
    await page.fill('#q-dob', '1988-07-14');
    await shot('action', 'required-information');
    await act(() => page.click('#q-required button[type=submit]'));
    check('Next saves and moves to part 1', new URL(page.url()).pathname === '/portal/questionnaire/part-1' && /saved/.test(await message()));
    check('the saved answers are in Venire', (await snap()).data.questionnaires.find(q => q.summons_id === SMN)?.answers?.date_of_birth === '1988-07-14');
    await live('questionnaire part 1');
    for (const key of ['county_resident', 'us_citizen', 'age_18_or_older', 'reads_english', 'able_to_serve', 'no_disqualifying_conviction']) await page.check('input[name=' + key + '][value=true]');
    await shot('action', 'part-1');
    await act(() => page.click('#q-part1 button[type=submit]'));
    await live('questionnaire part 2');
    await page.fill('#q-occupation', 'Pharmacy technician'); await page.selectOption('#q-employer', 'private');
    await page.check('input[name=served_before][value=true]'); await page.fill('#q-last-service', '2025-03-10');
    await page.check('input[name=accommodation_needed][value=false]');
    await shot('action', 'part-2');
    await act(() => page.click('#q-part2 button[type=submit]'));
    check('part 2 moves to Review and submit', new URL(page.url()).pathname === '/portal/questionnaire/review');
    await act(() => page.click('.steps a[href="/portal/questionnaire/part-1"]'));
    check('a step tab opens that step with the saved answers', await page.isChecked('input[name=us_citizen][value=true]'));
    await act(() => page.click('#q-part1 button.button-secondary'));
    check('Back on part 1 returns to Required information', new URL(page.url()).pathname === '/portal/questionnaire/required');
    await page.reload(); await settle();
    check('reload keeps the saved answers', (await page.inputValue('#q-dob')) === '1988-07-14');
    await open('/portal/questionnaire/review');
    await live('questionnaire review');
    await act(() => page.click('#q-accept'));
    await shot('action', 'not-certified');
    check('Accept without the certification shows the court refusal', /Check the certification/.test(await message()));
    await page.check('#q-certify');
    await act(() => page.click('#q-accept'));
    check('Accept submits and returns home', new URL(page.url()).pathname === '/portal' && /submitted/.test(await message()));
    check('MCP reads the questionnaire as submitted', (await agent.call('venire.questionnaire.get', { id: SMN })).questionnaire.status === 'submitted');
    check('home now shows the orientation, request and reporting tiles', (await page.locator('.tile').count()) === 6 && /Not completed/.test(await text('#tile-orientation')));
    await shot('result', 'submitted');

    // ---- 3. orientation ----
    begin('03-orientation');
    await shot('start', 'home');
    await act(() => page.click('#tile-orientation'));
    check('the orientation page shows the warning', (await page.locator('#o-warning').count()) === 1);
    await live('orientation');
    await act(() => page.click('#o-form button[type=submit]'));
    check('Submit without the box is refused', /Check the certification/.test(await message()));
    await page.check('#o-certify');
    await shot('action', 'certify');
    await act(() => page.click('#o-form button[type=submit]'));
    check('the orientation tile reads Completed', /Completed/.test(await text('#tile-orientation')));
    await shot('result', 'completed');
    await open('/portal/orientation');
    check('the orientation page shows the completed certification', (await page.locator('#o-done').count()) === 1);
    await act(() => page.click('.portal-links a[href="/portal"]'));

    // ---- 4. excuse: missing documents ----
    begin('04-missing-documents');
    await act(() => page.click('#tile-requests'));
    await live('requests');
    await shot('start', 'requests');
    await act(() => page.click('#create-request'));
    await live('request type');
    await act(() => page.check('input[name=kind][value=excuse]'));
    await act(() => page.selectOption('#excuse-reason', 'minor_child_care'));
    await live('excuse form');
    check('the reason shows what it needs', /1 document required/.test(await text('#excuse-needs')));
    await page.fill('#excuse-notes', 'Sole carer for a two-year-old.');
    check('the notes counter counts down', /Remaining: 220/.test(await text('#excuse-notes-left')));
    await shot('action', 'excuse-without-document');
    await act(() => page.click('#excuse-submit'));
    check('submitting without the document shows missing_documents', /Attach 1 document reference/.test(await message()));
    check('nothing was stored', (await snap()).data.service_requests.length === 0);
    await shot('result', 'missing-documents');
    await page.fill('#excuse-docs', 'wrong-file.pdf'); await page.click('#excuse-docs-add');
    await page.click('#excuse-docs-list button');
    check('Remove takes the document off', (await page.locator('#excuse-docs-list li').count()) === 0);
    await page.fill('#excuse-docs', 'childcare-certification.pdf'); await page.click('#excuse-docs-add');
    await page.reload(); await settle();
    check('reload keeps the request being written', (await page.locator('#excuse-docs-list li').count()) === 1 && (await page.inputValue('#excuse-notes')) === 'Sole carer for a two-year-old.');
    await shot('action', 'document-attached');
    await act(() => page.click('#excuse-submit'));
    const excuseId = new URL(page.url()).pathname.split('/').pop();
    check('the excuse is submitted and its page opens', /^sr-/.test(excuseId) && /Submitted/.test(await text('#request-status')));
    check('MCP reads the excuse with its document', (await agent.call('venire.service_requests.get', { id: excuseId })).request.documents[0].name === 'childcare-certification.pdf');
    await shot('result', 'submitted');
    await live('request detail');

    // ---- 5. request pending ----
    begin('05-request-pending');
    await open('/portal/requests');
    await shot('start', 'requests');
    await act(() => page.click('#create-request'));
    await act(() => page.check('input[name=kind][value=excuse]'));
    await act(() => page.selectOption('#excuse-reason', 'prior_service'));
    await shot('action', 'second-request');
    await act(() => page.click('#excuse-submit'));
    check('a second request while one is open shows request_pending', /still open/.test(await message()));
    await shot('result', 'request-pending');
    await act(() => page.click('#request-form .request-cancel'));
    check('Cancel returns to the request list', new URL(page.url()).pathname === '/portal/requests');

    // ---- 6. the court asks for more documents, the juror sends them, then withdraws ----
    begin('06-more-information');
    await event('evt-more-info', at('2026-11-03', '10:00'), 'venire.request.decide', { service_request_id: excuseId, decision: 'more_info_needed', documents_by: at('2026-11-20', '23:59').replace(':00-05:00', ':59-05:00'), note: 'Send the certification signed and dated.' });
    await open('/portal/requests/' + excuseId);
    check('the page shows the court asking for more information', /More information needed/.test(await text('#request-status')) && /signed and dated/.test(await text('#decision-note')));
    await shot('start', 'more-info-needed');
    await live('request needing documents');
    await page.fill('#more-docs', 'signed-certification.pdf'); await page.click('#more-docs-add');
    await shot('action', 'send-documents');
    await act(() => page.click('#send-docs'));
    check('sending documents puts the request back to Submitted', /Submitted/.test(await text('#request-status')));
    check('MCP reads both documents', (await agent.call('venire.service_requests.get', { id: excuseId })).request.documents.length === 2);
    await shot('result', 'documents-sent');
    await act(() => page.click('#withdraw'));
    check('Withdraw withdraws it', /Withdrawn/.test(await text('#request-status')) && (await snap()).data.service_requests.find(r => r.id === excuseId).status === 'withdrawn');
    await act(() => page.click('a[href="/portal/requests"].button-secondary'));

    // ---- 7. deferral: the date fills between quote and confirm ----
    begin('07-date-full');
    await shot('start', 'requests');
    await act(() => page.click('#create-request'));
    await act(() => page.check('input[name=kind][value=deferral]'));
    await live('deferral form');
    const months = await page.$$eval('#deferral-month option', os => os.map(o => o.value));
    check('deferral months are listed', months.length >= 2, months);
    await act(() => page.selectOption('#deferral-month', months[1]));
    const firstDate = await page.locator('#deferral-dates input').first().getAttribute('value');
    await page.check('#deferral-dates input[value="' + firstDate + '"]');
    await page.selectOption('#deferral-reason', 'employment');
    await page.fill('#deferral-notes', 'Quarter-end close at work.');
    await shot('action', 'choose-date');
    await act(() => page.click('#deferral-next'));
    check('Next shows the review with the new date', new URL(page.url()).pathname === '/portal/requests/new/review' && /Quarter-end/.test(await page.innerText('#app')));
    await live('deferral review');
    await shot('action', 'review');
    await event('evt-fill', at('2026-11-03', '11:00'), 'venire.date.fill', { date_id: firstDate, courthouse_id: 'ch-calder', seats_left: 0 });
    await page.reload(); await settle();
    check('reload keeps the review', new URL(page.url()).pathname === '/portal/requests/new/review');
    await act(() => page.click('#deferral-submit'));
    check('the filled date is refused as date_full', /no seats left/.test(await message()));
    check('no deferral was stored', !(await snap()).data.service_requests.some(r => r.kind === 'deferral'));
    await shot('result', 'date-full');
    await act(() => page.click('.actions .button-secondary'));
    check('the full date is no longer offered', (await page.locator('#deferral-dates input[value="' + firstDate + '"]').count()) === 0);
    const secondDate = await page.locator('#deferral-dates input').first().getAttribute('value');
    await page.check('#deferral-dates input[value="' + secondDate + '"]');
    await act(() => page.click('#deferral-next'));
    await act(() => page.click('#deferral-submit'));
    const deferralId = new URL(page.url()).pathname.split('/').pop();
    check('another date is submitted', /^sr-/.test(deferralId) && /Submitted/.test(await text('#request-status')));
    await shot('result', 'deferral-submitted');
    await event('evt-grant', at('2026-11-04', '10:00'), 'venire.request.decide', { service_request_id: deferralId, decision: 'granted', documents_by: null, note: '' });
    await page.reload(); await settle();
    check('the page shows the court granting it after reload', /Granted/.test(await text('#request-status')));
    const granted = (await agent.call('venire.summons.get', { id: SMN })).summons;
    await open('/portal');
    check('home shows the new service date', (await page.innerText('#app')).includes(granted.service_date.slice(5, 7) + '/' + granted.service_date.slice(8, 10) + '/' + granted.service_date.slice(0, 4)));
    await shot('result', 'new-date-on-home');

    // ---- 8. history and the attendance letter ----
    begin('08-history');
    await shot('start', 'home');
    await act(() => page.click('#tile-history'));
    await live('history');
    await shot('action', 'history');
    check('history shows four paid days and 55.00', (await page.locator('#payments tbody tr').count()) === 4 && /55\.00/.test(await page.innerText('#app')));
    await act(() => page.click('#history-refresh'));
    check('Refresh reloads it', /refreshed/.test(await message()));
    const [letter] = await Promise.all([page.waitForEvent('download'), page.click('.letter')]);
    const letterText = fs.readFileSync(await letter.path(), 'utf8');
    check('Attendance Letter downloads the court letter', letter.suggestedFilename() === 'attendance-letter-smn-000001.txt' && letterText === (await agent.call('venire.attendance.letter', { id: 'smn-000001' })).letter.text);
    await shot('result', 'letter-downloaded');

    // ---- 9. profile, a refusal, and changes from both sides ----
    begin('09-profile');
    await act(() => page.click('.portal-links a[href="/portal/profile"]'));
    await live('profile');
    await shot('start', 'profile');
    await act(() => page.click('#modify'));
    await live('profile edit');
    check('the name cannot be edited', await page.isDisabled('#p-name'));
    await page.fill('#p-county', 'Mercer');
    await act(() => page.click('#profile-save'));
    check('an address outside the county is refused', /serves Calder County only/.test(await message()));
    await shot('action', 'outside-county');
    await act(() => page.click('#profile-cancel'));
    check('Cancel returns to the profile', new URL(page.url()).pathname === '/portal/profile');
    await act(() => page.click('#modify'));
    // an agent changes the mobile number over MCP while the form is open
    await agentWrite('venire.profile.update', { patch: { mobile_phone: '609-555-0199' } });
    await page.fill('#p-email', 'amara.l@example.com');
    await act(() => page.click('#profile-save'));
    check('a save over a change made elsewhere is refused as stale and nothing is overwritten', /changed since this page loaded/.test(await message()) && (await snap()).data.profile.email === 'amara.lindqvist@example.com');
    check('the form now shows the change made over MCP', (await page.inputValue('#p-mobile')) === '609-555-0199');
    await shot('action', 'stale-refused');
    await page.fill('#p-email', 'amara.l@example.com'); await page.uncheck('#p-optout'); await page.check('#p-optout');
    await act(() => page.click('#profile-save'));
    const after = (await agent.call('venire.profile.get', {})).profile;
    check('the page save is what MCP reads, keeping the MCP change', after.email === 'amara.l@example.com' && after.mobile_phone === '609-555-0199' && after.text_opt_out === true);
    await shot('result', 'saved');
    await act(() => page.click('#profile-close'));

    // ---- 10. notices ----
    begin('10-notices');
    await shot('start', 'profile-closed');
    await act(() => page.click('.portal-links a[href="/portal/notices"]'));
    await live('notices');
    const notices = (await agent.call('venire.notifications.list', {})).notifications;
    check('every notice MCP lists is on the page', (await page.locator('#notices li').count()) === notices.length);
    check('the newest notice is first', (await text('#notices li .strong')) === notices.slice().sort((a, b) => b.created_at.localeCompare(a.created_at))[0].title);
    await shot('result', 'notices');
    await open('/portal/resources'); await live('resources');
    check('resources list every excuse reason and its documents', (await page.locator('#excuse-reasons tbody tr').count()) === 12);

    // ---- 11. a lost response is retried once with one effect ----
    let dropped = false;
    await page.route('**/api/call', async route => {
      const body = route.request().postDataJSON();
      if (!dropped && body.name === 'venire.profile.update') { dropped = true; allowAborted++; await route.fetch(); await route.abort('failed'); } else await route.continue();
    });
    await open('/portal/profile/edit');
    await page.fill('#p-line2', 'Apt 2');
    const notesBefore = (await snap()).data.notifications.length;
    await act(() => page.click('#profile-save'));
    await page.unroute('**/api/call');
    check('a write whose answer was lost is retried with the same request and applies once', dropped && /updated/.test(await message()) && (await snap()).data.notifications.length === notesBefore + 1);

    // ---- 12. sign out, direct routes ----
    await act(() => page.click('#sign-out'));
    check('Sign out returns to the landing page', new URL(page.url()).pathname === '/' && /signed out/.test(await message()));
    await open('/portal/history');
    check('a portal route without a session asks to log in', new URL(page.url()).pathname === '/' && /Log in/.test(await message()));
    await open('/no/such/page');
    check('an unknown route says so', (await text('h1')) === 'Page not found');

    // ---- 13. requests after they close (fresh state) ----
    begin('11-deadline-passed');
    await reset();
    await agentWrite('venire.questionnaire.save', { id: SMN, patch: { email: 'amara.lindqvist@example.com', date_of_birth: '1988-07-14', mobile_phone: '609-555-0143', text_opt_out: false,
      part1: { county_resident: true, us_citizen: true, age_18_or_older: true, reads_english: true, able_to_serve: true, no_disqualifying_conviction: true },
      part2: { occupation: 'Pharmacy technician', employer_type: 'private', served_before: true, last_service_date: '2025-03-10', accommodation_needed: false, accommodation_note: '' } } });
    await agentWrite('venire.questionnaire.submit', { id: SMN, certify: true });
    await agentWrite('venire.orientation.certify', { id: SMN, certify: true });
    await advance(at('2026-11-26', '08:00'), 'clock-closed');
    await page.goto(host.accessUrl.replace('/#', '/#')); await settle();
    await page.fill('#participant', '0004471029'); await page.fill('#zip', '08891'); await page.fill('#last-name', 'lindqvist');
    await act(() => page.click('#login button[type=submit]'));
    check('a questionnaire submitted over MCP shows on the page', /Submitted/.test(await text('#tile-questionnaire')));
    await act(() => page.click('#tile-requests'));
    await shot('start', 'requests-closed');
    await act(() => page.click('#create-request'));
    await act(() => page.check('input[name=kind][value=excuse]'));
    await act(() => page.selectOption('#excuse-reason', 'prior_service'));
    await shot('action', 'late-excuse');
    await act(() => page.click('#excuse-submit'));
    check('a request after requests close shows deadline_passed', /closed at/.test(await message()) && (await snap()).data.service_requests.length === 0);
    await shot('result', 'deadline-passed');
    await act(() => page.click('#request-form .request-cancel'));

    // ---- 14. reporting instruction posted ----
    begin('12-reporting');
    await act(() => page.click('.portal-links a[href="/portal/reporting"]'));
    await live('reporting');
    check('before posting the page says when to check', /No reporting instruction has been sent yet/.test(await text('#instruction')));
    await shot('start', 'not-posted');
    await event('evt-post', at('2026-11-27', '15:00'), 'venire.reporting.post', { summons_id: SMN, instruction: 'report', report_at: at('2026-11-30', '08:00'), room: 'Jury assembly room, room 210, second floor', message: 'Report Monday at 08:00 to the jury assembly room.' });
    await page.reload(); await settle();
    check('after the court posts, the page shows the instruction', /Report in person/.test(await text('#instruction')) && /8:00 a\.m\./.test(await page.innerText('#app')));
    await shot('result', 'posted');
    const [ics] = await Promise.all([page.waitForEvent('download'), page.click('#export-ics')]);
    check('Add to calendar downloads the summons export', fs.readFileSync(await ics.path(), 'utf8') === (await agent.call('venire.summons.export_ics', { id: SMN })).ics);

    // ---- 15. questionnaire locked (fresh state) ----
    begin('13-questionnaire-locked');
    await reset();
    await advance(at('2026-11-27', '08:00'), 'clock-locked');
    await open('/portal');
    await shot('start', 'home');
    check('home says the questionnaire is locked', /can no longer be completed online/.test(await page.innerText('#app')) && /Locked/.test(await text('#tile-questionnaire')));
    await act(() => page.click('#tile-questionnaire'));
    await shot('result', 'questionnaire-locked');
    check('the questionnaire page is read-only and explains why', (await page.locator('#questionnaire-locked').count()) === 1 && (await page.locator('#app form').count()) === 0);
    await live('locked questionnaire');
    const lockedSave = await agent.call('venire.questionnaire.save', { id: SMN, patch: { email: 'late@example.com' }, expected_version: await version(), request_id: 'late-save' });
    check('over MCP the same questionnaire is questionnaire_locked', lockedSave.status === 'questionnaire_locked');

    // ---- every link on every page opens a real page ----
    for (const href of [...hrefs].filter(h => !h.startsWith('#'))) {
      if (!href.startsWith('/')) { check('link ' + href + ' stays on the site', false, href); continue; }
      await open(href);
      check('link ' + href + ' opens a page', (await text('h1')) !== 'Page not found');
    }
    check('the browser console stayed clean', problems.length === 0, problems.join(' | '));
  } catch (error) {
    check('browser run completed', false, error.stack);
  } finally {
    await browser?.close();
    await agent?.close(); await infra?.close(); await host?.close();
    prepared.cleanup(); fs.rmSync(stateDir, { recursive: true, force: true });
  }
  const passed = results.filter(r => r.ok).length;
  const report = { app: 'venire', checks: results.length, passed, failed: results.length - passed, results, sequences };
  if (OUTPUT) { fs.mkdirSync(path.dirname(OUTPUT), { recursive: true }); fs.writeFileSync(OUTPUT, JSON.stringify(report, null, 2) + '\n'); }
  console.log(passed + ' of ' + results.length + ' browser checks passed');
  process.exitCode = passed === results.length ? 0 : 1;
})();
