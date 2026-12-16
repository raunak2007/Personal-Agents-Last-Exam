// The signed-in Juror Portal: home tiles, questionnaire, orientation, juror service
// requests, reporting, service and payment history, profile, resources and notices.
import { read, write } from '/bridge.js';
import { el, icon, slashDate, weekdayDate, longDate, monthLabel, clock, dateTime, money, yesNo, statusLabel, download } from '/ui.js';
import { go, link, session, attempt, notify, messageBox, render } from '/app.js';

const NOTES_LIMIT = 250;

// ---- shell -------------------------------------------------------------------------------
const RESOURCES = [
  ['/jurors/contact', 'Jury Management Office Contact List'], ['/portal/orientation', 'Juror Orientation Video'],
  ['/jurors/reporting', 'Jury Reporting Message'], ['/jurors/excusal-requests', 'Excusal Requests'],
  ['/jurors/rescheduling-requests', 'Rescheduling Requests'], ['/portal/resources', 'All resources'],
];
const NAV = [
  ['/portal', 'Home', 'profile'], ['/portal/questionnaire', 'Questionnaire', 'questionnaire'], ['/portal/orientation', 'Orientation', 'video'],
  ['/portal/requests', 'Juror Service Request', 'request'], ['/portal/reporting', 'Reporting', 'reporting'],
  ['/portal/history', 'Service & Payment', 'history'], ['/portal/profile', 'My Profile', 'profile'], ['/portal/notices', 'Notices', 'notices'],
];

let contactOpen = true;
let resourcesOpen = false;

async function context() {
  const id = session.summonsId;
  const result = await read('venire.summons.get', { id }).catch(() => null);
  if (!result) { session.signOut(); return null; }
  const profile = (await read('venire.profile.get')).profile;
  return { summons: result.summons, profile };
}

function contactPanel(courthouse) {
  const toggle = el('button', { type: 'button', class: 'panel-toggle', 'aria-expanded': String(contactOpen), 'aria-controls': 'contact-body',
    onclick: () => { contactOpen = !contactOpen; toggle.setAttribute('aria-expanded', String(contactOpen)); body.hidden = !contactOpen; marker.textContent = contactOpen ? '⌄ ' : '› '; } });
  const marker = el('span', { 'aria-hidden': 'true' }, contactOpen ? '⌄ ' : '› ');
  toggle.append(marker, 'Contact us');
  const body = el('div', { id: 'contact-body', class: 'contact-grid', hidden: !contactOpen },
    el('div', {}, el('span', { class: 'label' }, 'Email'), el('span', { class: 'mono' }, courthouse.jury_office.email)),
    el('div', {}, el('span', { class: 'label' }, 'Phone number'), el('span', {}, courthouse.jury_office.phone)),
    el('div', {}, el('span', { class: 'label' }, 'Address'), el('span', {}, courthouse.name + ', ' + courthouse.address)));
  return el('section', { class: 'contact-panel', 'aria-label': 'Contact us' }, el('div', { class: 'panel-head' }, toggle), body);
}

function portalShell(ctx, path, title, ...content) {
  const resourcesButton = el('button', { type: 'button', class: 'side-item resources-toggle', 'aria-expanded': String(resourcesOpen), 'aria-controls': 'resources-menu',
    onclick: () => { resourcesOpen = !resourcesOpen; resourcesButton.setAttribute('aria-expanded', String(resourcesOpen)); menu.hidden = !resourcesOpen; } },
    icon('info'), ' Resources ', el('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'));
  const menu = el('ul', { id: 'resources-menu', class: 'resources-menu', hidden: !resourcesOpen },
    RESOURCES.map(([href, label]) => el('li', {}, link(href, {}, label))));
  const active = href => href === '/portal' ? path === '/portal' : path === href || path.startsWith(href + '/');
  return el('div', { class: 'portal' },
    el('header', { class: 'portal-bar' },
      link('/portal', { class: 'portal-brand' }, el('span', { class: 'brand-mark small', 'aria-hidden': 'true' }, el('span', {}), el('span', {}), el('span', {})), 'Juror Portal'),
      el('span', { class: 'portal-court' }, ctx.summons.courthouse.county + ' County'),
      el('span', { class: 'portal-user' }, ctx.profile.name, el('span', { class: 'muted' }, ' · Participant ID ' + ctx.summons.participant_id)),
      el('button', { type: 'button', class: 'button-link', id: 'sign-out', onclick: () => { session.signOut(); notify('info', 'You are signed out.'); go('/'); } }, 'Sign out')),
    el('div', { class: 'portal-body' },
      el('nav', { class: 'portal-nav', 'aria-label': 'Juror Portal' },
        resourcesButton, menu,
        el('ul', { class: 'portal-links' }, NAV.map(([href, label, glyph]) => el('li', {},
          link(href, { class: 'side-item' + (active(href) ? ' active' : ''), 'aria-current': active(href) ? 'page' : null }, icon(glyph), ' ', label))))),
      el('main', { class: 'portal-main', id: 'main' },
        el('h1', { class: 'portal-title' }, title), messageBox(), content)));
}

const card = (title, ...body) => el('section', { class: 'card' }, el('h2', { class: 'card-title' }, title), el('div', { class: 'card-body' }, body));
const field = (label, value) => el('div', { class: 'field' }, el('span', { class: 'label' }, label), el('span', { class: 'value' }, value ?? '—'));
const required = () => el('span', { class: 'required', 'aria-hidden': 'true' }, ' *');

// ---- home --------------------------------------------------------------------------------
async function home(ctx) {
  const s = ctx.summons;
  const questionnaire = s.questionnaire_status;
  const done = questionnaire === 'submitted';
  const tile = (href, title, glyph, status, id) => link(href, { class: 'tile', id }, el('span', { class: 'tile-title' }, title), icon(glyph),
    status ? el('span', { class: 'tile-status ' + status[1] }, status[0]) : null);
  const tiles = [];
  if (done) tiles.push(tile('/portal/orientation', 'Mandatory Juror Orientation Video', 'video',
    s.orientation_status === 'completed' ? ['Completed', 'ok'] : ['Not completed', 'warn'], 'tile-orientation'));
  tiles.push(tile('/portal/questionnaire', 'Questionnaire', 'questionnaire', [statusLabel(questionnaire), done ? 'ok' : questionnaire === 'locked' ? 'bad' : 'warn'], 'tile-questionnaire'));
  if (done) {
    tiles.push(tile('/portal/requests', 'Juror Service Request', 'request', s.open_request_id ? ['Request open', 'warn'] : null, 'tile-requests'));
    tiles.push(tile('/portal/reporting', 'Reporting Instructions', 'reporting', [statusLabel(s.reporting_status), s.reporting_status === 'posted' ? 'ok' : 'muted'], 'tile-reporting'));
  }
  tiles.push(tile('/portal/history', 'Jury Service, Payment History and Attendance Letter', 'history', null, 'tile-history'));
  tiles.push(tile('/portal/profile', 'My Profile', 'profile', null, 'tile-profile'));
  const notices = (await read('venire.notifications.list')).notifications.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
  return portalShell(ctx, '/portal', 'Juror Portal Home',
    contactPanel(s.courthouse),
    questionnaire === 'locked' ? el('p', { class: 'alert alert-bad' }, 'Your questionnaire was due ' + dateTime(s.deadlines.questionnaire_due) + ' and can no longer be completed online. Contact the jury management office.')
      : !done ? el('p', { class: 'alert' }, 'You must complete the questionnaire below prior to making any requests. It is due ' + longDate(s.deadlines.questionnaire_due) + '.') : null,
    done && s.orientation_status !== 'completed' ? el('p', { class: 'alert alert-warn' }, 'Watch the mandatory juror orientation video and certify that you watched it before your service date.') : null,
    el('div', { class: 'tiles' }, tiles),
    card('Your summons',
      el('div', { class: 'grid4' }, field('Status', statusLabel(s.status)), field('Service date', weekdayDate(s.service_date)), field('Report at', clock(s.report_at)), field('Court', s.courthouse.name)),
      s.original_service_date !== s.service_date ? el('p', { class: 'muted' }, 'Originally summoned for ' + slashDate(s.original_service_date) + '.') : null),
    notices.length ? card('Latest notice', el('p', { class: 'strong' }, notices[0].title), el('p', {}, dateTime(notices[0].created_at)), link('/portal/notices', {}, 'View all notices (' + notices.length + ')')) : null);
}

// ---- questionnaire -----------------------------------------------------------------------
const PART1 = [
  ['county_resident', 'Are you a resident of the county shown on your summons?'], ['us_citizen', 'Are you a citizen of the United States?'],
  ['age_18_or_older', 'Are you 18 years of age or older?'], ['reads_english', 'Are you able to read and understand the English language?'],
  ['able_to_serve', 'Are you physically and mentally able to serve on a jury, with an accommodation if needed?'],
  ['no_disqualifying_conviction', 'Are you free of any conviction for an indictable offense?'],
];
const EMPLOYER = [['private', 'Private employer'], ['public', 'Government employer'], ['self_employed', 'Self-employed'], ['not_employed', 'Not employed'], ['student', 'Student'], ['retired', 'Retired']];
const STEPS = [['required', 'Required information'], ['part-1', 'Questionnaire part 1'], ['part-2', 'Questionnaire part 2'], ['review', 'Review and submit']];

function yesNoField(name, label, value, disabled) {
  return el('fieldset', { class: 'yesno' }, el('legend', {}, label, required()),
    [[true, 'Yes'], [false, 'No']].map(([v, text]) => el('label', { class: 'radio' },
      el('input', { type: 'radio', name, value: String(v), checked: value === v, disabled, required: true }), ' ' + text)));
}
const radioValue = (form, name) => { const checked = form.querySelector('input[name="' + name + '"]:checked'); return checked ? checked.value === 'true' : null; };

async function questionnaire(ctx, step) {
  const s = ctx.summons;
  const q = (await read('venire.questionnaire.get', { id: s.id })).questionnaire;
  const answers = q.answers || {};
  const p1 = answers.part1 || {}, p2 = answers.part2 || {};
  const locked = q.status === 'locked' || ['excused', 'disqualified', 'served', 'released', 'overdue'].includes(s.status);
  const index = Math.max(0, STEPS.findIndex(([key]) => key === step));
  const tabs = el('nav', { class: 'steps', 'aria-label': 'Questionnaire steps' }, STEPS.map(([key, label], i) =>
    link('/portal/questionnaire/' + key, { class: 'step' + (i === index ? ' active' : ''), 'aria-current': i === index ? 'step' : null }, label, i < 3 ? el('span', { class: 'step-sep', 'aria-hidden': 'true' }, ' ›') : null)));
  const status = el('p', { class: 'muted', id: 'questionnaire-status' }, 'Status: ' + statusLabel(q.status) + ' · Due ' + dateTime(q.due) + (q.submitted_at ? ' · Submitted ' + dateTime(q.submitted_at) : ''));
  if (locked && q.status !== 'submitted') {
    return portalShell(ctx, '/portal/questionnaire', 'Questionnaire', status,
      el('p', { class: 'alert alert-bad', id: 'questionnaire-locked' }, q.status === 'locked'
        ? 'This questionnaire was due ' + dateTime(q.due) + ' and can no longer be completed online. Contact the jury management office at ' + s.courthouse.jury_office.phone + '.'
        : 'This summons is ' + statusLabel(s.status).toLowerCase() + '; its questionnaire can no longer change.'),
      card('Your saved answers', reviewList(answers)));
  }
  const next = key => go('/portal/questionnaire/' + key);
  const save = (patch, then) => attempt(() => write('venire.questionnaire.save', { id: s.id, patch }), { success: 'Your answers are saved.', then });
  const buttons = (back) => el('div', { class: 'actions' },
    el('button', { type: 'button', class: 'button-secondary', onclick: () => (back ? next(back) : go('/portal')) }, back ? 'Back' : 'Cancel'),
    el('button', { type: 'submit', class: 'button-primary' }, 'Next'));
  let body;
  if (index === 0) {
    const email = el('input', { id: 'q-email', type: 'email', value: answers.email ?? ctx.profile.email ?? '', required: true, maxlength: '200' });
    const dob = el('input', { id: 'q-dob', type: 'date', value: answers.date_of_birth ?? '', required: true });
    const mobile = el('input', { id: 'q-mobile', type: 'tel', value: answers.mobile_phone ?? ctx.profile.mobile_phone ?? '', required: true, maxlength: '40' });
    const optOut = el('input', { id: 'q-optout', type: 'checkbox', checked: answers.text_opt_out ?? ctx.profile.text_opt_out });
    body = el('form', { class: 'form', id: 'q-required', onsubmit: event => { event.preventDefault();
      save({ email: email.value.trim(), date_of_birth: dob.value, mobile_phone: mobile.value.trim(), text_opt_out: optOut.checked }, () => next('part-1')); } },
      el('label', { for: 'q-email' }, 'Email address', required()), email,
      el('label', { for: 'q-dob' }, 'Date of birth', required()), dob,
      el('label', { for: 'q-mobile' }, 'Mobile phone', required()), mobile,
      el('p', { class: 'small strong' }, 'The court sends text messages with important instructions about your jury service. Standard message and data rates may apply. The court never sells juror information.'),
      el('label', { class: 'check' }, optOut, ' If you wish to opt out of text messages, select this box.'),
      buttons(null));
  } else if (index === 1) {
    body = el('form', { class: 'form', id: 'q-part1', onsubmit: event => { event.preventDefault();
      const form = event.currentTarget, patch = {};
      for (const [key] of PART1) patch[key] = radioValue(form, key);
      save({ part1: patch }, () => next('part-2')); } },
      PART1.map(([key, label]) => yesNoField(key, label, p1[key])), buttons('required'));
  } else if (index === 2) {
    const occupation = el('input', { id: 'q-occupation', value: p2.occupation ?? '', required: true, maxlength: '120' });
    const employer = el('select', { id: 'q-employer', required: true }, el('option', { value: '' }, 'Select'),
      EMPLOYER.map(([v, label]) => el('option', { value: v, selected: p2.employer_type === v }, label)));
    const last = el('input', { id: 'q-last-service', type: 'date', value: p2.last_service_date ?? '' });
    const note = el('textarea', { id: 'q-accommodation-note', maxlength: '1000', rows: '3' }, p2.accommodation_note ?? '');
    body = el('form', { class: 'form', id: 'q-part2', onsubmit: event => { event.preventDefault();
      const form = event.currentTarget, served = radioValue(form, 'served_before');
      save({ part2: { occupation: occupation.value.trim(), employer_type: employer.value, served_before: served, last_service_date: served ? (last.value || null) : null,
        accommodation_needed: radioValue(form, 'accommodation_needed'), accommodation_note: note.value } }, () => next('review')); } },
      el('label', { for: 'q-occupation' }, 'Occupation', required()), occupation,
      el('label', { for: 'q-employer' }, 'Employer type', required()), employer,
      yesNoField('served_before', 'Have you served on a jury before?', p2.served_before),
      el('label', { for: 'q-last-service' }, 'If yes, date of your last service'), last,
      yesNoField('accommodation_needed', 'Do you need an accommodation or an interpreter to serve?', p2.accommodation_needed),
      el('label', { for: 'q-accommodation-note' }, 'Accommodation details'), note,
      buttons('part-1'));
  } else {
    const certify = el('input', { id: 'q-certify', type: 'checkbox' });
    const missing = q.missing.length ? el('p', { class: 'alert alert-warn', id: 'q-missing' }, 'Still to answer: ' + q.missing.map(m => m.replace(/^part[12]\./, '').replace(/_/g, ' ')).join(', ') + '.') : null;
    body = el('form', { class: 'form', id: 'q-review', onsubmit: event => { event.preventDefault();
      if (q.status === 'submitted') { go('/portal'); return; }
      attempt(() => write('venire.questionnaire.submit', { id: s.id, certify: certify.checked }), { success: 'Your questionnaire is submitted.', then: () => go('/portal') }); } },
      missing, reviewList(answers),
      q.status === 'submitted' ? el('p', { class: 'alert alert-ok' }, 'Submitted and certified ' + dateTime(q.certified_at) + ' You can still change an answer until ' + dateTime(q.due))
        : el('label', { class: 'check certify' }, certify, ' I certify that the answers I have given are true. I understand that a false answer can be punished under law.'),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button-secondary', onclick: () => next('part-2') }, 'Back'),
        el('button', { type: 'submit', class: 'button-primary', id: 'q-accept' }, q.status === 'submitted' ? 'Done' : 'Accept')));
  }
  return portalShell(ctx, '/portal/questionnaire', 'Questionnaire', status, el('section', { class: 'card' }, tabs, el('h2', { class: 'card-title' }, STEPS[index][1]), el('div', { class: 'card-body' }, body)));
}

function reviewList(a) {
  const p1 = a.part1 || {}, p2 = a.part2 || {};
  const employer = EMPLOYER.find(([v]) => v === p2.employer_type);
  return el('dl', { class: 'review' },
    [['Email address', a.email], ['Date of birth', a.date_of_birth ? slashDate(a.date_of_birth) : null], ['Mobile phone', a.mobile_phone], ['Text messages', a.text_opt_out == null ? null : a.text_opt_out ? 'Opted out' : 'Receive']]
      .concat(PART1.map(([k, label]) => [label, yesNo(p1[k])]))
      .concat([['Occupation', p2.occupation], ['Employer type', employer ? employer[1] : null], ['Served before', yesNo(p2.served_before)],
        ['Last service', p2.last_service_date ? slashDate(p2.last_service_date) : null], ['Accommodation needed', yesNo(p2.accommodation_needed)], ['Accommodation details', p2.accommodation_note || null]])
      .map(([label, value]) => [el('dt', {}, label), el('dd', {}, value ?? '—')]));
}

// ---- orientation -------------------------------------------------------------------------
const ORIENTATION = ['What jury service is and why it matters', 'Arriving at the courthouse and checking in', 'How a jury is selected', 'Your duties during a trial', 'Pay, parking and accommodations'];
async function orientation(ctx) {
  const s = ctx.summons;
  const o = (await read('venire.orientation.get', { id: s.id })).orientation;
  const certify = el('input', { id: 'o-certify', type: 'checkbox' });
  const done = o.status === 'completed';
  return portalShell(ctx, '/portal/orientation', 'Mandatory Juror Orientation Video',
    o.warning ? el('p', { class: 'alert alert-warn', id: 'o-warning' }, o.warning) : null,
    card('Juror orientation', el('div', { class: 'video-frame', role: 'img', 'aria-label': 'Juror orientation video chapters' },
      el('span', { class: 'video-title' }, 'Juror Orientation'), el('ol', {}, ORIENTATION.map(text => el('li', {}, text))))),
    done ? card('Certification', el('p', { class: 'alert alert-ok', id: 'o-done' }, 'Completed. You certified on ' + dateTime(o.certified_at) + ' that you watched the whole video.'))
      : card('Certification', el('form', { class: 'form', id: 'o-form', onsubmit: event => { event.preventDefault();
        attempt(() => write('venire.orientation.certify', { id: s.id, certify: certify.checked }), { success: 'Orientation certified. The tile now shows Completed.', then: () => go('/portal') }); } },
        el('label', { class: 'check certify' }, certify, ' I certify that I watched the entire Juror Orientation Video.'),
        el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button-secondary', onclick: () => go('/portal') }, 'Cancel'), el('button', { type: 'submit', class: 'button-primary' }, 'Submit')))));
}

// ---- juror service requests --------------------------------------------------------------
const docsList = docs => docs.length ? el('ul', { class: 'docs' }, docs.map(d => el('li', {}, d.name))) : el('span', { class: 'muted' }, 'None');

function documentPicker(id, documents) {
  const input = el('input', { id, maxlength: '200', placeholder: 'Document name, for example: letter from employer.pdf' });
  const list = el('ul', { class: 'docs', id: id + '-list' });
  const draw = () => list.replaceChildren(...documents.map((d, i) => el('li', {}, d.name, ' ',
    el('button', { type: 'button', class: 'button-link', 'aria-label': 'Remove ' + d.name, onclick: () => { documents.splice(i, 1); draw(); } }, 'Remove'))));
  const add = el('button', { type: 'button', class: 'button-secondary', id: id + '-add', onclick: () => {
    const name = input.value.trim();
    if (name && documents.length < 10) { documents.push({ name }); input.value = ''; draw(); }
    input.focus();
  } }, 'Attach');
  draw();
  return el('div', { class: 'picker' }, el('label', { for: id }, 'Documents'), el('div', { class: 'inline' }, input, add), list);
}

function notesField(id, value = '') {
  const area = el('textarea', { id, maxlength: String(NOTES_LIMIT), rows: '4' }, value);
  const left = el('span', { class: 'small muted', id: id + '-left' }, 'Remaining: ' + (NOTES_LIMIT - value.length) + ' characters');
  area.addEventListener('input', () => { left.textContent = 'Remaining: ' + (NOTES_LIMIT - area.value.length) + ' characters'; });
  return [el('label', { for: id }, 'Additional Notes:'), area, left];
}

async function requests(ctx) {
  const s = ctx.summons;
  const list = (await read('venire.service_requests.list', { summons_id: s.id })).requests;
  const blocked = s.questionnaire_status !== 'submitted';
  return portalShell(ctx, '/portal/requests', 'Juror Service Request',
    blocked ? el('p', { class: 'alert' }, 'You must complete the questionnaire prior to making any requests. ', link('/portal/questionnaire', {}, 'Open the questionnaire')) : null,
    el('div', { class: 'actions left' }, blocked ? null : link('/portal/requests/new', { class: 'button-primary', id: 'create-request' }, '+ Create Juror Service Request')),
    el('p', { class: 'muted' }, 'Requests close ' + dateTime(s.deadlines.requests_close) + ' Deferrals left on this summons: ' + s.deferrals_remaining + '.'),
    card('Requests for this summons', list.length ? el('table', { class: 'table', id: 'requests-table' },
      el('thead', {}, el('tr', {}, ['Request', 'Type', 'Reason', 'New date', 'Status', 'Submitted'].map(h => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, list.map(r => el('tr', {}, el('td', {}, link('/portal/requests/' + r.id, {}, r.id)), el('td', {}, r.kind === 'excuse' ? 'Excuse' : 'Deferral'),
        el('td', {}, r.reason_label), el('td', {}, r.deferral_date ? slashDate(r.deferral_date) : '—'), el('td', {}, el('span', { class: 'badge badge-' + r.status }, statusLabel(r.status))), el('td', {}, dateTime(r.submitted_at))))))
      : el('p', { class: 'muted' }, 'No requests yet.')));
}

// The request being written survives a reload or Back/Forward: it is kept for this tab
// only, and nothing reaches Venire until Submit.
const DRAFT = 'venire-request-draft';
function persisted(value) {
  const save = () => sessionStorage.setItem(DRAFT, JSON.stringify(value));
  save();
  const documents = new Proxy(value.documents, { set(target, key, v) { target[key] = v; save(); return true; }, deleteProperty(target, key) { delete target[key]; save(); return true; } });
  return new Proxy(value, { get: (target, key) => key === 'documents' ? documents : target[key], set(target, key, v) { target[key] = v; save(); return true; } });
}
let draft = (() => { try { const v = JSON.parse(sessionStorage.getItem(DRAFT)); return v ? persisted(v) : null; } catch { return null; } })();
function clearDraft() { sessionStorage.removeItem(DRAFT); return null; }
function freshDraft(id) { return persisted({ summons: id, kind: null, reason: '', month: '', date_id: '', notes: '', documents: [], quote: null }); }

async function newRequest(ctx, stage) {
  const s = ctx.summons;
  if (!draft || draft.summons !== s.id) draft = freshDraft(s.id);
  const policies = await read('venire.policies.get');
  if (stage === 'review') {
    if (draft.kind !== 'deferral' || !draft.date_id || !draft.quote) { history.replaceState({}, '', '/portal/requests/new'); return newRequest(ctx); }
    const q = draft.quote;
    return portalShell(ctx, '/portal/requests', 'Juror Service Request', card('Review your deferral',
      el('div', { class: 'grid4' }, field('Current service date', weekdayDate(s.service_date)), field('New service date', weekdayDate(q.service_date)),
        field('Report at', clock(q.report_at)), field('Court', q.courthouse_name)),
      el('div', { class: 'grid4' }, field('Reason', policies.deferral_reasons.find(r => r.reason === draft.reason).label), field('Seats left on that date', String(q.seats_left)),
        field('Deferrals left after this', String(Math.max(0, q.deferrals_remaining - 1))), field('Requests close', dateTime(q.requests_close))),
      draft.notes ? field('Additional Notes', draft.notes) : null,
      el('p', { class: 'muted' }, 'The court reviews your request. Until it is granted, report on your current date.'),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'button-secondary', onclick: () => go('/portal/requests/new') }, 'Back'),
        el('button', { type: 'button', class: 'button-primary', id: 'deferral-submit', onclick: () => attempt(
          () => write('venire.deferral.confirm', { id: s.id, date_id: draft.date_id, reason: draft.reason, notes: draft.notes, documents: draft.documents, quote: draft.quote }),
          { success: r => 'Deferral request ' + r.id + ' submitted for ' + slashDate(r.request.deferral_date) + '.', then: r => { draft = clearDraft(); return go('/portal/requests/' + r.id, { replace: true }); } }) }, 'Submit'))));
  }
  const form = el('form', { class: 'form', id: 'request-form' });
  const typeField = el('fieldset', { class: 'yesno' }, el('legend', {}, 'Request type', required()),
    [['excuse', 'Excuse'], ['deferral', 'Deferral']].map(([v, label]) => el('label', { class: 'radio' },
      el('input', { type: 'radio', name: 'kind', value: v, checked: draft.kind === v, onchange: () => { draft.kind = v; draft.reason = ''; render(); } }), ' ' + label)));
  form.append(typeField);
  if (draft.kind === 'excuse') {
    const reason = el('select', { id: 'excuse-reason', required: true, onchange: () => { draft.reason = reason.value; render(); } }, el('option', { value: '' }, 'Select a reason'),
      policies.excuse_reasons.map(r => el('option', { value: r.reason, selected: draft.reason === r.reason }, r.label)));
    const rule = policies.excuse_reasons.find(r => r.reason === draft.reason);
    const [notesLabel, notes, left] = notesField('excuse-notes', draft.notes);
    notes.addEventListener('input', () => { draft.notes = notes.value; });
    form.append(el('h3', {}, 'Request information'), el('label', { for: 'excuse-reason' }, 'Excuse reason', required()), reason,
      rule ? el('p', { class: 'hint', id: 'excuse-needs' }, 'Required: ' + rule.needs + '. ' + (rule.documents_required ? rule.documents_required + ' document' + (rule.documents_required > 1 ? 's' : '') + ' required.' : 'No document required.')) : null,
      documentPicker('excuse-docs', draft.documents), notesLabel, notes, left,
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button-secondary request-cancel', onclick: () => { draft = clearDraft(); go('/portal/requests'); } }, 'Cancel'),
        el('button', { type: 'submit', class: 'button-primary', id: 'excuse-submit' }, 'Submit')));
    form.addEventListener('submit', event => { event.preventDefault();
      attempt(() => write('venire.excuse.submit', { id: s.id, reason: draft.reason, documents: draft.documents, notes: draft.notes }),
        { success: r => 'Excuse request ' + r.id + ' submitted.', then: r => { draft = clearDraft(); return go('/portal/requests/' + r.id, { replace: true }); } }); });
  } else if (draft.kind === 'deferral') {
    const options = await read('venire.deferral.options', { id: s.id });
    const months = [...new Set(options.options.map(o => o.month))];
    if (!draft.month || !months.includes(draft.month)) draft.month = months[0] || '';
    const month = el('select', { id: 'deferral-month', onchange: () => { draft.month = month.value; draft.date_id = ''; render(); } },
      months.map(m => el('option', { value: m, selected: m === draft.month }, monthLabel(m))));
    const dates = el('fieldset', { class: 'dates', id: 'deferral-dates' }, el('legend', {}, 'Select from available deferral dates', required()),
      options.options.filter(o => o.month === draft.month).map(o => el('label', { class: 'radio' },
        el('input', { type: 'radio', name: 'date', value: o.date_id, checked: draft.date_id === o.date_id, onchange: () => { draft.date_id = o.date_id; } }), ' ' + weekdayDate(o.date))));
    const reason = el('select', { id: 'deferral-reason', onchange: () => { draft.reason = reason.value; } }, el('option', { value: '' }, 'Select a reason'),
      policies.deferral_reasons.map(r => el('option', { value: r.reason, selected: draft.reason === r.reason }, r.label)));
    const [notesLabel, notes, left] = notesField('deferral-notes', draft.notes);
    notes.addEventListener('input', () => { draft.notes = notes.value; });
    form.append(el('h3', {}, 'Request information'),
      el('p', { class: 'muted' }, 'Deferrals left on this summons: ' + options.deferrals_remaining + '. Requests close ' + dateTime(options.requests_close)),
      el('label', { for: 'deferral-month' }, 'Deferral Month', required()), months.length ? month : el('p', { class: 'muted' }, 'No deferral dates are open.'), dates,
      el('p', { class: 'hint' }, icon('info'), ' Need a different date? Contact the ', link('/jurors/contact', {}, 'jury management office'), '.'),
      el('label', { for: 'deferral-reason' }, 'Deferral reason', required()), reason, notesLabel, notes, left,
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button-secondary request-cancel', onclick: () => { draft = clearDraft(); go('/portal/requests'); } }, 'Cancel'),
        el('button', { type: 'submit', class: 'button-primary', id: 'deferral-next' }, 'Next')));
    form.addEventListener('submit', event => { event.preventDefault();
      if (!draft.date_id || !draft.reason) { notify('error', 'Select a deferral date and a reason.'); render(); return; }
      attempt(() => read('venire.deferral.preview', { id: s.id, date_id: draft.date_id }), { then: r => { draft.quote = r.quote; return go('/portal/requests/new/review'); } }); });
  } else {
    form.append(el('p', { class: 'muted' }, 'Choose Excuse to ask to be released from this summons, or Deferral to move your service to a later date.'),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button-secondary', onclick: () => go('/portal/requests') }, 'Cancel')));
  }
  return portalShell(ctx, '/portal/requests', 'Juror Service Request', card('Juror request', form));
}

async function requestDetail(ctx, id) {
  const r = (await read('venire.service_requests.get', { id })).request;
  const open = ['submitted', 'more_info_needed'].includes(r.status);
  const documents = [];
  return portalShell(ctx, '/portal/requests', 'Juror Service Request', card('Request ' + r.id,
    el('div', { class: 'grid4' }, field('Type', r.kind === 'excuse' ? 'Excuse' : 'Deferral'), field('Status', el('span', { class: 'badge badge-' + r.status, id: 'request-status' }, statusLabel(r.status))),
      field('Submitted', dateTime(r.submitted_at)), field('Decided', r.decided_at ? dateTime(r.decided_at) : '—')),
    field('Reason', r.reason_label), r.deferral_date ? field('Requested date', weekdayDate(r.deferral_date)) : null,
    r.notes ? field('Additional Notes', r.notes) : null, field('Documents', docsList(r.documents)),
    r.decision_note ? el('p', { class: 'alert ' + (r.status === 'denied' ? 'alert-bad' : r.status === 'granted' ? 'alert-ok' : 'alert-warn'), id: 'decision-note' }, r.decision_note) : null,
    r.status === 'more_info_needed' ? el('p', { class: 'alert alert-warn' }, 'The court needs more documents by ' + dateTime(r.documents_by)) : null,
    r.status === 'denied' && r.decided_by === 'deadline' ? el('p', { class: 'alert alert-bad', id: 'deadline-denied' }, 'The documents did not arrive in time, so this request was denied. Report on your service date.') : null),
    ['more_info_needed', 'denied'].includes(r.status) && (r.status === 'more_info_needed' || r.decided_by === 'deadline') ? card('Send documents',
      el('form', { class: 'form', id: 'add-docs', onsubmit: event => { event.preventDefault();
        attempt(() => write('venire.service_requests.add_documents', { id: r.id, documents }), { success: 'Documents sent to the court.' }); } },
        documentPicker('more-docs', documents), el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'button-primary', id: 'send-docs' }, 'Send documents')))) : null,
    el('div', { class: 'actions left' }, link('/portal/requests', { class: 'button-secondary' }, 'Back to requests'),
      open ? el('button', { type: 'button', class: 'button-danger', id: 'withdraw', onclick: () => attempt(() => write('venire.service_requests.withdraw', { id: r.id }), { success: 'Request ' + r.id + ' withdrawn.' }) }, 'Withdraw request') : null));
}

// ---- reporting ---------------------------------------------------------------------------
async function reporting(ctx) {
  const s = ctx.summons;
  const status = await read('venire.status.get', { id: s.id });
  const county = await read('venire.reporting.message', { id: s.courthouse.id });
  const instruction = status.instruction;
  return portalShell(ctx, '/portal/reporting', 'Reporting Instructions',
    card('Your reporting instruction', el('div', { class: 'grid4' }, field('Service date', weekdayDate(s.service_date)), field('Instruction', statusLabel(instruction.status)),
      field('Report at', instruction.report_at ? clock(instruction.report_at) : '—'), field('Room', instruction.room)),
      el('p', { class: 'alert ' + (instruction.status === 'posted' ? (instruction.instruction === 'report' ? 'alert-ok' : 'alert-info') : instruction.status === 'withheld' ? 'alert-bad' : ''), id: 'instruction' }, instruction.explanation),
      instruction.message ? el('p', {}, instruction.message) : null,
      el('div', { class: 'actions left' }, el('button', { type: 'button', class: 'button-secondary', id: 'export-ics', onclick: async () => {
        const result = await read('venire.summons.export_ics', { id: s.id }).catch(e => { notify('error', e.message); render(); return null; });
        if (result) download(s.id + '.ics', 'text/calendar', result.ics);
      } }, icon('calendar'), ' Add to calendar'))),
    card(s.courthouse.county + ' County reporting message', county.message.split('\n\n').map(text => el('p', {}, text)),
      el('p', { class: 'muted' }, 'Updated each court day after ' + clock('2000-01-01T' + county.check_after_local))));
}

// ---- service and payment history ---------------------------------------------------------
async function historyPage(ctx) {
  const h = await read('venire.history.get', {});
  const served = (await read('venire.summons.list')).summonses.filter(x => x.status === 'served');
  return portalShell(ctx, '/portal/history', 'Jury Service, Payment History and Attendance Letter',
    card('Payment history', el('div', { class: 'row-between' }, el('p', { class: 'strong' }, h.attendance.length + ' results found'),
      el('button', { type: 'button', class: 'button-link', id: 'history-refresh', onclick: () => { notify('info', 'Payment history refreshed.'); render(); } }, icon('refresh'), ' Refresh')),
      el('table', { class: 'table striped', id: 'payments' }, el('thead', {}, el('tr', {}, ['Attendance date', 'Total amount', 'Paid'].map(x => el('th', { scope: 'col' }, x)))),
        el('tbody', {}, h.attendance.map(a => el('tr', {}, el('td', {}, slashDate(a.date)), el('td', {}, money(a.pay_cents)), el('td', {}, a.status === 'paid' ? 'Paid ' + slashDate(a.paid_on) : 'Due'))))),
      el('div', { class: 'grid4' }, field('Total paid', money(h.totals.paid_cents)), field('Due', money(h.totals.due_cents))),
      served.map(x => el('button', { type: 'button', class: 'button-link letter', 'data-summons': x.id, onclick: async () => {
        const letter = await read('venire.attendance.letter', { id: x.id }).catch(e => { notify('error', e.message); render(); return null; });
        if (letter) download('attendance-letter-' + x.id + '.txt', 'text/plain', letter.letter.text);
      } }, icon('letter'), ' Attendance Letter (' + slashDate(x.service_date) + ')'))),
    card('Payments', h.payments.length ? el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['Payment', 'Date', 'Amount'].map(x => el('th', { scope: 'col' }, x)))),
      el('tbody', {}, h.payments.map(p => el('tr', {}, el('td', {}, p.id), el('td', {}, slashDate(p.issued_at)), el('td', {}, money(p.amount_cents)))))) : el('p', { class: 'muted' }, 'No payments yet.')),
    card('Service history', el('ul', { class: 'timeline' }, h.service_history.map(e => el('li', {}, el('span', { class: 'strong' }, slashDate(e.date)), ' ', e.text)))));
}

// ---- profile -----------------------------------------------------------------------------
async function profile(ctx, editing) {
  const p = ctx.profile, s = ctx.summons, a = p.mailing_address;
  if (!editing) {
    return portalShell(ctx, '/portal/profile', 'My Profile',
      card('Personal Information', el('div', { class: 'actions right' }, link('/portal/profile/edit', { class: 'button-link', id: 'modify' }, icon('edit'), ' Modify')),
        el('div', { class: 'grid4' }, field('Name', p.name), field('Address', [a.line1, a.line2, a.city + ', ' + a.county + ' County ' + a.postal_code].filter(Boolean).join(', ')),
          field('Mobile', p.mobile_phone), field('Email address', p.email), field('Text messages', p.text_opt_out ? 'Opted out' : 'Receive'))),
      card('Service Information', el('div', { class: 'grid4' }, field('Participant ID', s.participant_id), field('Summons date', slashDate(s.service_date)),
        field('Status', statusLabel(s.status)), field('Court', s.courthouse.county))),
      el('div', { class: 'actions' }, link('/portal', { class: 'button-secondary', id: 'profile-close' }, 'Close')));
  }
  const input = (id, label, value, attrs = {}) => [el('label', { for: id }, label), el('input', { id, value: value ?? '', ...attrs })];
  const form = el('form', { class: 'form', id: 'profile-form' },
    input('p-name', 'Name (only the jury management office can change it)', p.name, { disabled: true, 'aria-describedby': 'name-help' }),
    el('p', { class: 'hint', id: 'name-help' }, 'To correct your name, contact the jury management office.'),
    input('p-email', 'Email address', p.email, { type: 'email', maxlength: '200' }), input('p-mobile', 'Mobile', p.mobile_phone, { type: 'tel', maxlength: '40' }),
    input('p-line1', 'Address line 1', a.line1, { required: true, maxlength: '120' }), input('p-line2', 'Address line 2', a.line2, { maxlength: '120' }),
    input('p-city', 'City', a.city, { required: true, maxlength: '80' }), input('p-county', 'County', a.county, { required: true, maxlength: '80' }),
    input('p-zip', 'Zip code', a.postal_code, { required: true, pattern: '[0-9]{5}', inputmode: 'numeric', maxlength: '5' }),
    el('label', { class: 'check' }, el('input', { id: 'p-optout', type: 'checkbox', checked: p.text_opt_out }), ' Opt out of text messages'),
    el('div', { class: 'actions' }, link('/portal/profile', { class: 'button-secondary', id: 'profile-cancel' }, 'Cancel'), el('button', { type: 'submit', class: 'button-primary', id: 'profile-save' }, 'Save')));
  form.addEventListener('submit', event => { event.preventDefault();
    const v = id => form.querySelector('#' + id).value.trim();
    const patch = { email: v('p-email') || null, mobile_phone: v('p-mobile') || null, text_opt_out: form.querySelector('#p-optout').checked,
      mailing_address: { line1: v('p-line1'), line2: v('p-line2'), city: v('p-city'), county: v('p-county'), postal_code: v('p-zip') } };
    attempt(() => write('venire.profile.update', { patch }), { success: 'Your profile is updated.', then: () => go('/portal/profile', { replace: true }) }); });
  return portalShell(ctx, '/portal/profile', 'My Profile', card('Modify Personal Information', form));
}

// ---- resources and notices ---------------------------------------------------------------
async function resources(ctx) {
  const policies = await read('venire.policies.get');
  return portalShell(ctx, '/portal/resources', 'Resources',
    card('Quick links', el('ul', { class: 'link-list' }, RESOURCES.slice(0, -1).map(([href, label]) => el('li', {}, link(href, {}, label))))),
    card('Excuse reasons and the documents they need', el('table', { class: 'table', id: 'excuse-reasons' },
      el('thead', {}, el('tr', {}, ['Reason', 'What to submit', 'Documents'].map(x => el('th', { scope: 'col' }, x)))),
      el('tbody', {}, policies.excuse_reasons.map(r => el('tr', {}, el('td', {}, r.label), el('td', {}, r.needs), el('td', {}, String(r.documents_required))))))),
    card('Deferral reasons', el('ul', {}, policies.deferral_reasons.map(r => el('li', {}, el('strong', {}, r.label), ': ', r.needs)))));
}

async function notices(ctx) {
  const list = (await read('venire.notifications.list')).notifications.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
  return portalShell(ctx, '/portal/notices', 'Notices', list.length
    ? el('ul', { class: 'notices', id: 'notices' }, list.map(n => el('li', { class: 'notice' }, el('div', { class: 'row-between' }, el('span', { class: 'strong' }, n.title), el('span', { class: 'muted' }, dateTime(n.created_at))),
      el('p', {}, n.text))))
    : el('p', { class: 'muted' }, 'No notices yet.'));
}

// ---- routes ------------------------------------------------------------------------------
export async function portalRoutes(path) {
  const ctx = await context();
  if (!ctx) { notify('info', 'Log in again to open the Juror Portal.'); history.replaceState({}, '', '/'); return null; }
  const parts = path.split('/').slice(2);
  switch (parts[0]) {
    case undefined: return home(ctx);
    case 'questionnaire': return parts.length <= 2 ? questionnaire(ctx, parts[1] || (ctx.summons.questionnaire_status === 'submitted' ? 'review' : 'required')) : null;
    case 'orientation': return orientation(ctx);
    case 'requests':
      if (!parts[1]) return requests(ctx);
      if (parts[1] === 'new') return newRequest(ctx, parts[2]);
      return requestDetail(ctx, parts[1]).catch(() => null);
    case 'reporting': return reporting(ctx);
    case 'history': return historyPage(ctx);
    case 'profile': return profile(ctx, parts[1] === 'edit');
    case 'resources': return resources(ctx);
    case 'notices': return notices(ctx);
    default: return null;
  }
}
