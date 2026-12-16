'use strict';
// Notices are Venire records, created in the same commit as the change that causes them.
// Venire never delivers them itself and keeps no delivery status: a trusted runner may
// publish them to Mail later, and they stay readable here either way. A notice never
// repeats a request's reason, notes or document names, so a mail copy discloses no more
// than the portal shows, and every notice ends with the court's warning about scams.
const { nextId, local } = require('./util.cjs');
const { courthouseOf, notificationView } = require('./views.cjs');
const { log } = require('./diagnostics.cjs');

const WARNING = 'The court never asks for banking information, your Social Security number or payment by phone or email.';

// cause: { type: 'request' | 'event' | 'deadline', id } names what produced the record.
function notify(ctx, data, kind, objectType, objectId, title, text, cause, at = ctx.virtual_now) {
  const id = nextId(data.notifications, 'ntf');
  data.notifications.push({ id, kind, created_at: at, source_object: { object_type: objectType, object_id: objectId }, title, text: text + ' ' + WARNING, cause });
  log(ctx, 'venire.notice.prepared', { notice_id: id, kind, object_id: objectId });
  return id;
}

const when = (data, summons) => {
  const t = local(summons.report_at, data.timezone);
  return { short: t.shortDate + ' ' + t.date.slice(0, 4) + ' at ' + t.time, long: t.longDate + ' at ' + t.time + ' (UTC' + t.offset + ')' };
};
const place = (data, summons) => { const c = courthouseOf(data, summons); return 'the ' + c.name + ', ' + c.address; };
const pid = summons => 'participant ID ' + summons.participant_id;

function summonsIssued(ctx, data, summons, cause) {
  const w = when(data, summons), due = local(summons.questionnaire_due, data.timezone);
  return notify(ctx, data, 'summons.issued', 'summons', summons.id, 'Jury summons: report ' + w.short,
    'You have been summoned for jury service on ' + w.long + ' at ' + place(data, summons) + ' (' + pid(summons) + '). Complete your juror qualification questionnaire by ' +
    due.time + ' on ' + due.longDate + ', then watch the orientation video and certify it.', cause);
}

function questionnaireReceived(ctx, data, summons, cause) {
  const result = summons.status === 'disqualified'
    ? 'Based on your answers you are not qualified to serve on this summons, and you do not need to report.'
    : 'Next, watch the juror orientation video and certify it. Reporting instructions are sent only after both are complete.';
  return notify(ctx, data, 'questionnaire.received', 'summons', summons.id, 'Questionnaire received for ' + pid(summons),
    'We received your juror qualification questionnaire for ' + pid(summons) + '. ' + result, cause);
}

function orientationCompleted(ctx, data, summons, cause) {
  return notify(ctx, data, 'orientation.completed', 'summons', summons.id, 'Juror orientation completed',
    'Your certification that you watched the juror orientation video for ' + pid(summons) + ' was recorded.', cause);
}

const KIND_WORDS = { excuse: 'excuse', deferral: 'deferral' };
function requestReceived(ctx, data, request, cause) {
  const summons = data.summonses.find(s => s.id === request.summons_id);
  return notify(ctx, data, 'request.received', 'service_request', request.id, 'Juror service request received',
    'We received your ' + KIND_WORDS[request.kind] + ' request ' + request.id + ' for ' + pid(summons) + '. Until the court decides it, your service date of ' +
    when(data, summons).long + ' stands. You will be notified by email if more information is needed and when a decision is made.', cause);
}

function requestDecided(ctx, data, request, cause, at) {
  const summons = data.summonses.find(s => s.id === request.summons_id);
  let title, text;
  if (request.status === 'granted' && request.kind === 'deferral') {
    const w = when(data, summons);
    title = 'Jury service deferred: report ' + w.short;
    text = 'Your deferral request for ' + pid(summons) + ' was granted. Your new service date is ' + w.long + ' at ' + place(data, summons) +
      '. This was your one deferral for this summons; a later change needs an excuse request.';
  } else if (request.status === 'granted') {
    title = 'Excused from jury service';
    text = 'Your excuse request for ' + pid(summons) + ' was granted. You are excused from this summons and do not need to report.';
  } else if (request.status === 'more_info_needed') {
    const by = local(request.documents_by, data.timezone);
    title = 'More information needed for your juror service request';
    text = 'The court needs more documents for request ' + request.id + ' (' + pid(summons) + '). Send them by ' + by.time + ' on ' + by.longDate +
      ', or the request is denied and you must report on your service date.';
  } else {
    title = 'Juror service request denied';
    text = 'Your ' + KIND_WORDS[request.kind] + ' request ' + request.id + ' for ' + pid(summons) + ' was denied' +
      (request.decided_by === 'deadline' ? ' because the requested documents did not arrive in time' : '') + '. You must report on ' + when(data, summons).long + '.';
  }
  if (request.decision_note && request.decided_by === 'court') text += ' Note from the court: ' + request.decision_note.trim().replace(/([^.!?])$/, '$1.');
  return notify(ctx, data, 'request.decided', 'service_request', request.id, title, text, cause, at);
}

function reportingPosted(ctx, data, summons, instruction, cause) {
  const title = instruction.instruction === 'report' ? 'Reporting instructions: report ' + when(data, summons).short : 'Reporting instructions: your service is not needed';
  const text = instruction.instruction === 'report'
    ? 'Report in person on ' + local(instruction.report_at, data.timezone).longDate + ' at ' + local(instruction.report_at, data.timezone).time + ' to ' + instruction.room + ' at ' + place(data, summons) + '. ' + instruction.message
    : 'Your jury service for ' + pid(summons) + ' is not needed. You do not need to report. ' + instruction.message;
  return notify(ctx, data, 'reporting.posted', 'summons', summons.id, title, text, cause);
}

const money = cents => (cents / 100).toFixed(2);
function paymentIssued(ctx, data, payment, cause) {
  const summons = data.summonses.find(s => s.id === payment.summons_id);
  const days = [...payment.days].sort(), first = local(days[0] + 'T12:00:00Z', 'UTC').longDate, last = local(days.at(-1) + 'T12:00:00Z', 'UTC').longDate;
  const span = days.length === 1 ? 'on ' + first : 'from ' + first + ' to ' + last;
  return notify(ctx, data, 'payment.issued', 'payment', payment.id, 'Juror payment issued: ' + money(payment.amount_cents),
    'A payment of ' + money(payment.amount_cents) + ' for ' + days.length + ' day' + (days.length === 1 ? '' : 's') + ' of jury service ' + span + ' (' + pid(summons) +
    ') was issued on ' + local(payment.issued_at, data.timezone).longDate + '.', cause);
}

function profileUpdated(ctx, data, labels, cause) {
  const what = labels.length === 1 ? labels[0] : labels.slice(0, -1).join(', ') + ' and ' + labels.at(-1);
  return notify(ctx, data, 'profile.updated', 'profile', data.account_id, 'Your juror profile was updated',
    'Your ' + what + ' ' + (labels.length === 1 ? 'was' : 'were') + ' updated in your juror profile. If you did not make this change, contact the jury management office.', cause);
}

const list = (ctx, data) => ({ notifications: data.notifications.map(notificationView) });

module.exports = { notify, summonsIssued, questionnaireReceived, orientationCompleted, requestReceived, requestDecided, reportingPosted, paymentIssued, profileUpdated, tools: { 'venire.notifications.list': list } };
