// Small DOM and formatting helpers. Text is always set as text, never parsed as HTML.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = !!value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Venire's timestamps carry the court's own offset, so the local date and time are the
// first characters of the string. Reading them directly keeps the page in court time
// whatever the browser's time zone is.
const parts = value => {
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
};
export const slashDate = value => { if (!value) return '—'; const p = parts(value); return String(p.m).padStart(2, '0') + '/' + String(p.d).padStart(2, '0') + '/' + p.y; };
export const weekdayDate = value => { const p = parts(value); return WEEKDAYS[p.weekday] + ' - ' + slashDate(value); };
export const longDate = value => { if (!value) return '—'; const p = parts(value); return WEEKDAYS[p.weekday] + ', ' + MONTHS[p.m - 1] + ' ' + p.d + ', ' + p.y; };
export const monthLabel = month => { const [y, m] = month.split('-').map(Number); return MONTHS[m - 1] + ' ' + y; };
export function clock(value) {
  if (!value || String(value).length < 16) return '—';
  let h = Number(String(value).slice(11, 13));
  const min = String(value).slice(14, 16), suffix = h < 12 ? 'a.m.' : 'p.m.';
  h = h % 12 || 12;
  return h + ':' + min + ' ' + suffix;
}
export const dateTime = value => value ? slashDate(value) + ' ' + clock(value) : '—';
export const money = cents => (cents / 100).toFixed(2);
export const yesNo = value => value === true ? 'Yes' : value === false ? 'No' : '—';

export const STATUS_LABELS = {
  issued: 'Summoned', qualified: 'Confirmed', disqualified: 'Disqualified', excused: 'Excused', deferred: 'Deferred',
  overdue: 'Questionnaire overdue', served: 'Served', released: 'Service not needed',
  submitted: 'Submitted', more_info_needed: 'More information needed', granted: 'Granted', denied: 'Denied', withdrawn: 'Withdrawn',
  not_started: 'Not started', draft: 'In progress', locked: 'Locked', completed: 'Completed', not_completed: 'Not completed',
  not_posted: 'Not posted yet', posted: 'Posted', withheld: 'Withheld',
};
export const statusLabel = value => STATUS_LABELS[value] || String(value || '—').replace(/_/g, ' ');

export function download(filename, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { href: url, download: filename, class: 'visually-hidden' }, filename);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Tile and menu icons are plain glyphs: the content policy disables SVG.
const GLYPHS = { video: '▶', questionnaire: '☰', request: '+', history: '§', profile: '●', notices: '✉', reporting: '⌂', info: 'i', back: '←', calendar: '▦', refresh: '↻', letter: '▤', edit: '✎' };
export const icon = name => el('span', { class: 'icon icon-' + name, 'aria-hidden': 'true' }, GLYPHS[name] || '•');
