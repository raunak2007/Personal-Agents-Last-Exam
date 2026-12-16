'use strict';
// Workflows 6 and 8: the service and payment history with the attendance letter, and the
// iCalendar export of a summons. All reads: they derive what they show from the stored
// records and ctx.virtual_now and change nothing.
const { fail, find, local, today } = require('./util.cjs');
const { courthouseOf, requestView, reasonLabel } = require('./views.cjs');

const money = cents => (cents / 100).toFixed(2);
const paidOn = (data, a) => (a.payment_id ? local(data.payments.find(p => p.id === a.payment_id).issued_at, data.timezone).date : null);
const attendanceView = (data, a) => ({ id: a.id, summons_id: a.summons_id, date: a.date, pay_cents: a.pay_cents, status: a.status, payment_id: a.payment_id, paid_on: paidOn(data, a) });

// The order a page lists entries that fall on the same date.
const ORDER = ['summons_issued', 'questionnaire_submitted', 'orientation_completed', 'request_submitted', 'request_decided', 'reporting_instruction', 'attended', 'payment_issued'];

function serviceHistory(ctx, data, summonses) {
  const ids = new Set(summonses.map(s => s.id));
  const on = iso => local(iso, data.timezone).date;
  const entries = [];
  const add = (date, summonsId, kind, text) => entries.push({ date, summons_id: summonsId, kind, text });
  for (const s of summonses) add(on(s.issued_at), s.id, 'summons_issued', 'Summons issued for service on ' + local(s.report_at, data.timezone).longDate + '.');
  for (const q of data.questionnaires) {
    if (ids.has(q.summons_id) && q.status === 'submitted') add(on(q.submitted_at), q.summons_id, 'questionnaire_submitted', 'Juror qualification questionnaire submitted.');
  }
  for (const s of summonses) {
    if (s.orientation.status === 'completed') add(on(s.orientation.certified_at), s.id, 'orientation_completed', 'Juror orientation video watched and certified.');
  }
  for (const stored of data.service_requests.filter(r => ids.has(r.summons_id))) {
    const r = requestView(ctx, data, stored);
    add(on(r.submitted_at), r.summons_id, 'request_submitted', (r.kind === 'excuse' ? 'Excuse' : 'Deferral') + ' request ' + r.id + ' submitted: ' + reasonLabel(r) + '.');
    if (r.decided_at) add(on(r.decided_at), r.summons_id, 'request_decided', (r.kind === 'excuse' ? 'Excuse' : 'Deferral') + ' request ' + r.id + ' ' + r.status + '.');
  }
  for (const i of data.instructions) {
    if (!ids.has(i.summons_id) || i.status !== 'posted') continue;
    add(on(i.posted_at), i.summons_id, 'reporting_instruction', i.instruction === 'report'
      ? 'Reporting instruction: report in person at ' + local(i.report_at, data.timezone).time + ' on ' + local(i.report_at, data.timezone).longDate + '.'
      : 'Reporting instruction: service not needed.');
  }
  for (const a of data.attendance) if (ids.has(a.summons_id)) add(a.date, a.summons_id, 'attended', 'Attended jury service. Pay for the day: ' + money(a.pay_cents) + '.');
  for (const p of data.payments) {
    if (ids.has(p.summons_id)) add(on(p.issued_at), p.summons_id, 'payment_issued', 'Payment of ' + money(p.amount_cents) + ' issued for ' + p.days.length + ' day' + (p.days.length === 1 ? '' : 's') + ' of service.');
  }
  return entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.summons_id < b.summons_id ? -1 : a.summons_id > b.summons_id ? 1 : 0)));
}

function history(ctx, data, args) {
  const summonses = args.summons_id === undefined ? data.summonses : [find(data.summonses, args.summons_id, 'Summons')];
  const ids = new Set(summonses.map(s => s.id));
  const attendance = data.attendance.filter(a => ids.has(a.summons_id)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    attendance: attendance.map(a => attendanceView(data, a)),
    payments: data.payments.filter(p => ids.has(p.summons_id)),
    totals: {
      paid_cents: attendance.filter(a => a.status === 'paid').reduce((sum, a) => sum + a.pay_cents, 0),
      due_cents: attendance.filter(a => a.status === 'due').reduce((sum, a) => sum + a.pay_cents, 0),
    },
    service_history: serviceHistory(ctx, data, summonses),
  };
}

function letter(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  const days = data.attendance.filter(a => a.summons_id === summons.id).map(a => a.date).sort();
  if (!days.length) fail('no_attendance', 'No day of attendance is recorded for ' + summons.id + ', so there is no attendance letter. On-call jurors who did not report have none.');
  const courthouse = courthouseOf(data, summons), issued = today(ctx, data);
  const dayList = days.map(d => local(d + 'T12:00:00Z', 'UTC').longDate);
  const text = [
    local(ctx.virtual_now, data.timezone).longDate,
    'To whom it may concern:',
    'This letter confirms that ' + data.profile.name + ' (participant ID ' + summons.participant_id + ') attended jury service at the ' + courthouse.name + ', ' + courthouse.address +
      ', on ' + days.length + ' day' + (days.length === 1 ? '' : 's') + ': ' + dayList.join('; ') + '.',
    'Jury Management Office, ' + courthouse.name + '. ' + courthouse.jury_office.hours + '.',
  ].join('\n\n');
  return { letter: { summons_id: summons.id, participant_id: summons.participant_id, name: data.profile.name, courthouse_name: courthouse.name, days, issued_on: issued, text } };
}

// ---- iCalendar export ------------------------------------------------------------------------
// The subset Calendar's import accepts: one VEVENT with UTC times, UID, DTSTAMP, SUMMARY,
// LOCATION, SEQUENCE and STATUS. A service day runs from the report time for nine hours.
const SERVICE_HOURS = 9;
const CANCELLED = ['excused', 'disqualified', 'released'];
const utc = iso => new Date(Date.parse(iso)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const escape = text => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

function exportIcs(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  const courthouse = courthouseOf(data, summons);
  const uid = summons.id + '@venire.pale.example';
  const status = CANCELLED.includes(summons.status) ? 'CANCELLED' : 'CONFIRMED';
  const end = new Date(Date.parse(summons.report_at) + SERVICE_HOURS * 3600000).toISOString();
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PALE//Venire//EN', 'BEGIN:VEVENT',
    'UID:' + uid,
    'DTSTAMP:' + utc(ctx.virtual_now),
    'DTSTART:' + utc(summons.report_at),
    'DTEND:' + utc(end),
    'SUMMARY:' + escape('Jury service: ' + courthouse.name),
    'LOCATION:' + escape(courthouse.address),
    'SEQUENCE:' + summons.sequence,
    'STATUS:' + status,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n') + '\r\n';
  return { summons_id: summons.id, uid, sequence: summons.sequence, event_status: status, ics };
}

module.exports = {
  CANCELLED,
  tools: {
    'venire.history.get': history,
    'venire.attendance.letter': letter,
    'venire.summons.export_ics': exportIcs,
  },
};
