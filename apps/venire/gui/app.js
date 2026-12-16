// Venire's pages. They follow the court's public juror pages (sign-in, reporting message,
// excusal and rescheduling information) and the signed-in juror portal (home tiles,
// questionnaire, orientation, juror service requests, reporting, history, profile).
// Every value shown comes from a Venire tool over the Host's Agent connection; every
// change is a Venire write. The page keeps only navigation and the signed-in summons.
import { connect, read, write, Refusal } from '/bridge.js';
import { el, icon, slashDate, longDate, clock } from '/ui.js';
import { portalRoutes } from '/portal.js';

const app = document.querySelector('#app');
const SIGNED_IN = 'venire-summons';

export const session = {
  get summonsId() { return sessionStorage.getItem(SIGNED_IN); },
  signIn(id) { sessionStorage.setItem(SIGNED_IN, id); },
  signOut() { sessionStorage.clear(); },
};

// ---- navigation --------------------------------------------------------------------------
export function go(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  return render();
}
export const link = (path, attrs, ...children) => el('a', { href: path, 'data-link': '', ...attrs }, ...children);
document.addEventListener('click', event => {
  const anchor = event.target.closest('a[data-link]');
  if (!anchor || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  go(anchor.getAttribute('href')).catch(showFatal);
});
addEventListener('popstate', () => render().catch(showFatal));

// ---- messages ----------------------------------------------------------------------------
let flash = null;
export function notify(kind, text) { flash = { kind, text }; }
export function messageBox() {
  const box = el('div', { id: 'messages', role: 'status', 'aria-live': 'polite' });
  if (flash) { box.append(el('p', { class: 'message message-' + flash.kind, role: flash.kind === 'error' ? 'alert' : null }, flash.text)); flash = null; }
  return box;
}
// A refused write shows the court's own explanation and leaves the form as it was.
export function explain(error) {
  if (error instanceof Refusal && error.status === 'stale_version') return 'Your account changed since this page loaded. The page now shows the current details; review them and try again.';
  return error.message;
}
export async function attempt(action, { success, then } = {}) {
  try {
    const result = await action();
    if (success) notify('success', typeof success === 'function' ? success(result) : success);
    if (then) await then(result); else await render();
    return result;
  } catch (error) {
    notify('error', explain(error));
    await render();
    return null;
  }
}
function showFatal(error) {
  app.setAttribute('aria-busy', 'false');
  app.replaceChildren(el('main', { class: 'fatal' }, el('h1', {}, 'Venire is not available'), el('p', {}, error.message),
    el('p', {}, 'Open the access link printed by the Host to start a session.')));
}

// ---- the court's public site -------------------------------------------------------------
const PUBLIC_NAV = [
  ['/', 'Complete Your Questionnaire'], ['/jurors/contact', 'Contact Jury Manager'], ['/jurors/excusal-requests', 'Excusal Requests'],
  ['/jurors/reporting', 'Reporting Information'], ['/jurors/rescheduling-requests', 'Rescheduling Requests'],
];
function brand() {
  return link('/', { class: 'brand', 'aria-label': 'Calder County Courts home' },
    el('span', { class: 'brand-mark', 'aria-hidden': 'true' }, el('span', {}), el('span', {}), el('span', {})),
    el('span', { class: 'brand-text' }, el('span', { class: 'brand-name' }, 'Calder County Courts'), el('span', { class: 'brand-tag' }, 'Jury Management Office')));
}
function siteShell({ title, path, side, body }) {
  return el('div', { class: 'site' },
    el('div', { class: 'utility' }, el('div', { class: 'wrap' }, link('/', { class: 'utility-link' }, icon('back'), ' Juror Portal Log In'))),
    el('header', { class: 'masthead' }, el('div', { class: 'wrap masthead-row' }, brand(),
      el('nav', { class: 'topnav', 'aria-label': 'Main' },
        [['/', 'Jurors'], ['/jurors/reporting', 'Reporting'], ['/jurors/excusal-requests', 'Excusals'], ['/jurors/rescheduling-requests', 'Rescheduling'], ['/jurors/contact', 'Contact']]
          .map(([href, label]) => link(href, { class: 'topnav-link' + (href === path ? ' active' : ''), 'aria-current': href === path ? 'page' : null }, label))))),
    el('section', { class: 'banner' }, el('div', { class: 'wrap' }, el('h1', {}, title),
      el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, link('/', {}, 'Home'), el('span', { 'aria-hidden': 'true' }, ' › '), el('span', {}, title)))),
    el('div', { class: 'wrap page' }, el('aside', { class: 'sidenav' }, side), el('main', { class: 'content', id: 'main' }, messageBox(), body)),
    el('footer', { class: 'footer' }, el('div', { class: 'wrap' }, el('p', {}, 'Calder County Courts · Jury Management Office'),
      el('p', { class: 'footer-note' }, 'Venire is a benchmark environment. Calder County, its court and every juror record here are fictional.'))));
}
function jurorSide(path) {
  return [link('/', { class: 'side-back' }, icon('back'), ' Jurors'),
    el('ul', {}, PUBLIC_NAV.map(([href, label]) => el('li', {}, link(href, { class: href === path ? 'active' : null, 'aria-current': href === path ? 'page' : null }, label))))];
}
async function court() {
  const list = (await read('venire.summons.list')).summonses;
  if (!list.length) return null;
  return (await read('venire.summons.get', { id: list[0].id })).summons.courthouse;
}

async function landing() {
  const [summonses, profile, courthouse] = [(await read('venire.summons.list')).summonses, (await read('venire.profile.get')).profile, await court()];
  const error = el('p', { class: 'form-error', role: 'alert', id: 'login-error' });
  const participant = el('input', { id: 'participant', name: 'participant', inputmode: 'numeric', maxlength: '10', placeholder: 'Enter your ten-digit Participant ID', autocomplete: 'off', required: true });
  const zip = el('input', { id: 'zip', name: 'zip', inputmode: 'numeric', maxlength: '5', placeholder: 'Enter your five-digit zip code', autocomplete: 'off', required: true });
  const last = el('input', { id: 'last-name', name: 'last-name', placeholder: 'Enter your last name as shown on your summons', autocomplete: 'off', required: true });
  const form = el('form', { class: 'login-form', id: 'login', 'aria-label': 'Juror Portal log in', onsubmit: event => {
    event.preventDefault();
    const found = summonses.find(s => s.participant_id === participant.value.trim());
    const surname = profile.name.split(' ').at(-1).toLowerCase();
    if (!/^\d{10}$/.test(participant.value.trim())) { error.textContent = 'Enter all ten digits of your Participant ID, including the zeros.'; return; }
    if (!found || zip.value.trim() !== profile.mailing_address.postal_code || last.value.trim().toLowerCase() !== surname) {
      error.textContent = 'We could not find a summons with those details. Check them against your summons postcard.'; return;
    }
    session.signIn(found.id);
    go('/portal').catch(showFatal);
  } },
    el('label', { for: 'participant' }, 'Participant ID (as listed on Summons) ', el('span', { class: 'required' }, '*')), participant,
    el('label', { for: 'zip' }, 'Zip code (first five digits) ', el('span', { class: 'required' }, '*')), zip,
    el('label', { for: 'last-name' }, 'Last name ', el('span', { class: 'required' }, '*')), last,
    error, el('button', { type: 'submit', class: 'button-primary' }, 'Log in'));
  const body = [
    el('h2', {}, 'Log in to the Juror Portal'),
    el('button', { type: 'button', class: 'button-navy', onclick: () => participant.focus() }, 'LOG IN'),
    el('p', {}, 'Instructions for logging into the Juror Portal'),
    el('ol', {}, el('li', {}, 'Enter your 10-digit ', el('strong', {}, 'Participant ID'), ' (including all zeros), printed under the barcode on your summons.'),
      el('li', {}, 'Enter your ', el('strong', {}, '5-digit zip code'), ' as it appears on your summons.'),
      el('li', {}, 'Enter your ', el('strong', {}, 'last name'), ' as it appears on your summons postcard. If the jury management office updated your name, use the corrected name.')),
    form,
    el('p', {}, 'If you need an accommodation or an interpreter, tell the jury management office in your questionnaire or by contacting the office.'),
    el('h3', {}, 'Using the Juror Portal'),
    el('ul', {}, el('li', {}, link('/jurors/excusal-requests', {}, 'How to ask to be excused')), el('li', {}, link('/jurors/rescheduling-requests', {}, 'How to reschedule (defer) your service')),
      el('li', {}, link('/jurors/reporting', {}, 'How to check your reporting message'))),
    el('h3', {}, 'Where to find login information:'),
    el('p', {}, 'Postcard Summons'),
    el('p', { class: 'indent' }, el('strong', {}, 'Finding Password'), ': the password is the zip code on the front of the postcard.'),
    el('figure', { class: 'postcard', 'aria-label': 'Sample summons postcard' },
      el('div', { class: 'postcard-left' }, el('span', { class: 'postcard-brand' }, 'Calder County Courts'), el('span', { class: 'postcard-lines' }), el('span', { class: 'postcard-code', 'aria-hidden': 'true' }), el('span', {}, 'Log in at the Juror Portal')),
      el('div', { class: 'postcard-right' }, el('span', { class: 'postcard-stamp' }, 'FIRST-CLASS MAIL'), el('span', { class: 'postcard-title' }, 'JURY SERVICE NOTICE'),
        el('span', { class: 'postcard-address' }, 'Jordan Q Sample', el('br'), '12 Sample Road', el('br'), 'Larkfield ', el('mark', {}, '08891'), '-0000')),
      el('figcaption', {}, 'Sample postcard. Your zip code is your password.')),
    el('p', { class: 'indent' }, el('strong', {}, 'Finding User ID'), ': the User ID is the Participant ID on the back of the postcard.'),
    el('h3', {}, 'Check Juror Reporting Message'),
    el('p', {}, 'After completing the questionnaire, check the jury reporting message after 5:30 p.m. the night before your summons date at ', link('/jurors/reporting', {}, 'Check Jury Reporting'), '.'),
    el('h3', {}, 'Contact Information'),
    courthouse ? el('p', {}, 'For issues logging into the Juror Portal, email ', el('span', { class: 'mono' }, courthouse.jury_office.email), ' or call ', courthouse.jury_office.phone, '.') : null,
  ];
  return siteShell({ title: 'Complete Your Questionnaire', path: '/', side: jurorSide('/'), body });
}

async function reportingPublic() {
  const courthouse = await court();
  const message = courthouse ? await read('venire.reporting.message', { id: courthouse.id }) : null;
  const side = [link('/jurors/reporting', { class: 'side-back' }, icon('back'), ' Reporting Information'),
    el('ul', {}, courthouse ? el('li', {}, link('/jurors/reporting', { class: 'active', 'aria-current': 'page' }, courthouse.county)) : null)];
  const paragraphs = message ? message.message.split('\n\n') : [];
  const body = message ? el('article', { class: 'notice-box', 'aria-label': 'County reporting message' },
    el('h2', { class: 'notice-title' }, paragraphs[0].replace(/\..*$/, '')),
    paragraphs.map((text, index) => index === 0 ? el('p', { class: 'strong' }, text.slice(text.indexOf('.') + 1).trim()) : el('p', {}, text)),
    el('p', {}, 'Jury management office: ', courthouse.jury_office.hours, '. Phone ', courthouse.jury_office.phone, ', email ', el('span', { class: 'mono' }, courthouse.jury_office.email), '.'),
    el('p', {}, 'Courthouse: ', courthouse.name, ', ', courthouse.address, '. ', courthouse.assembly_room, '.'),
    el('p', { class: 'muted' }, 'Check this message after ', clock('2000-01-01T' + message.check_after_local), ' the night before your service date.'))
    : el('p', {}, 'No courthouse is set up for this account yet.');
  return siteShell({ title: (courthouse ? courthouse.county + ' County ' : '') + 'Reporting Information', path: '/jurors/reporting', side, body });
}

async function excusalPublic() {
  const policies = await read('venire.policies.get');
  const body = [
    el('h2', {}, 'Excusal Requests & Required Documentation'),
    el('p', {}, 'Complete the juror qualification questionnaire before submitting a request to be excused.'),
    el('p', {}, 'Send the documents with your request in the Juror Portal. The court will tell you if it needs more information.'),
    policies.excuse_reasons.map(reason => el('section', { class: 'reason', id: 'reason-' + reason.reason },
      el('h3', {}, reason.label),
      el('p', {}, el('strong', {}, 'How: '), 'Submit ', reason.needs, '.'),
      reason.documents_required ? el('p', { class: 'muted' }, reason.documents_required === 1 ? 'One document is required.' : reason.documents_required + ' documents are required.') : el('p', { class: 'muted' }, 'No document is required; the court checks its own records.'))),
  ];
  return siteShell({ title: 'Excusal Requests', path: '/jurors/excusal-requests', side: jurorSide('/jurors/excusal-requests'), body });
}

async function reschedulingPublic() {
  const policies = await read('venire.policies.get');
  const rules = policies.rules;
  const body = [
    el('h2', {}, 'Deferral Requests (Rescheduling Your Service)'),
    el('p', {}, 'Complete the juror qualification questionnaire before submitting a request to be deferred.'),
    el('p', {}, 'Deferral requests may be submitted for the following needs:'),
    policies.deferral_reasons.map(reason => el('section', { class: 'reason' }, el('h3', {}, reason.label), el('p', { class: 'muted' }, reason.needs + '.'))),
    el('p', {}, 'You can defer (reschedule) your jury service ', rules.deferrals_per_summons === 1 ? 'once' : rules.deferrals_per_summons + ' times', ' in the Juror Portal.'),
    el('h3', {}, 'Requesting a Deferral Using the Juror Portal'),
    el('ol', {}, ['Log in to the Juror Portal and complete your questionnaire.', 'On the Home page, select the "Juror Service Request" tile.', 'Select "Create Juror Service Request", then "Deferral".',
      'Under "Deferral Month" select the month, then select a date from the available deferral dates.', 'Select the deferral reason and add any notes.', 'Review the new date and select "Submit".']
      .map(text => el('li', {}, text))),
    el('p', { class: 'note' }, 'Note: if the court asks for documents and they do not arrive ', rules.request_cutoff_days_before, ' days before your summons date, your request is denied and you must report on your scheduled date.'),
  ];
  return siteShell({ title: 'Rescheduling Requests', path: '/jurors/rescheduling-requests', side: jurorSide('/jurors/rescheduling-requests'), body });
}

async function contactPublic() {
  const courthouse = await court();
  const body = courthouse ? [
    el('h2', {}, 'Jury Management Office Contact List'),
    el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['County', 'Address', 'Phone', 'Email', 'Hours'].map(h => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, el('tr', {}, el('td', {}, courthouse.county), el('td', {}, courthouse.name, el('br'), courthouse.address), el('td', {}, courthouse.jury_office.phone),
        el('td', { class: 'mono' }, courthouse.jury_office.email), el('td', {}, courthouse.jury_office.hours)))),
    el('p', {}, 'Have your 10-digit Participant ID ready when you call.'),
  ] : el('p', {}, 'No courthouse is set up for this account yet.');
  return siteShell({ title: 'Contact Jury Manager', path: '/jurors/contact', side: jurorSide('/jurors/contact'), body });
}

const publicRoutes = { '/': landing, '/jurors/reporting': reportingPublic, '/jurors/excusal-requests': excusalPublic, '/jurors/rescheduling-requests': reschedulingPublic, '/jurors/contact': contactPublic };

async function notFound() {
  return siteShell({ title: 'Page not found', path: '', side: jurorSide(''), body: [el('h2', {}, 'This page does not exist.'), el('p', {}, link('/', {}, 'Go to the juror home page'))] });
}

// ---- render ------------------------------------------------------------------------------
let rendering = 0;
export async function render() {
  const number = ++rendering;
  app.setAttribute('aria-busy', 'true');
  await connect();
  const path = location.pathname.replace(/\/+$/, '') || '/';
  let view;
  if (path.startsWith('/portal')) {
    if (!session.summonsId) { notify('info', 'Log in with the details on your summons to open the Juror Portal.'); history.replaceState({}, '', '/'); view = await landing(); }
    else {
      view = await portalRoutes(path);
      if (!view && !session.summonsId) view = await landing();
    }
  } else view = await (publicRoutes[path] || notFound)();
  if (number !== rendering) return;
  app.replaceChildren(view || await notFound());
  document.title = (document.querySelector('h1')?.textContent || 'Venire') + ' · Venire';
  app.dataset.renders = String(Number(app.dataset.renders || 0) + 1);
  app.setAttribute('aria-busy', 'false');
}

render().catch(showFatal);
export { read, write, slashDate, longDate };
