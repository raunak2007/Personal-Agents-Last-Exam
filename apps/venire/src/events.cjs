'use strict';
// Task-scripted events, applied by Infra with env.apply_event: the court's side of the
// portal. The Task decides content and timing; these handlers define the effect. Core has
// already set ctx.virtual_now to the event's `at`. An event that does not fit the current
// state is rejected and changes nothing.
const { fail, local, nextId } = require('./util.cjs');
const { isCourtDay, isHoliday, expectedQuestionnaireDue, dayRate } = require('./court.cjs');
const { submitted, latestInstruction } = require('./views.cjs');
const { OPEN, objects } = require('./model.cjs');
const { settle } = require('./settle.cjs');
const notices = require('./notices.cjs');
const { log } = require('./diagnostics.cjs');

const reject = message => fail('invalid_event', message);
const need = (records, id, what) => records.find(r => r.id === id) || reject(what + ' ' + id + ' does not exist.');
const ACTIVE = ['qualified', 'deferred'];

function issueSummons(ctx, data, event) {
  const s = event.payload.summons;
  if (data.summonses.some(x => x.id === s.id)) reject('Summons ' + s.id + ' already exists.');
  need(data.courthouses, s.courthouse_id, 'Courthouse');
  if (!isCourtDay(data, s.service_date)) reject(s.service_date + ' is not a court day.');
  if (local(s.report_at, data.timezone).date !== s.service_date) reject('The report time is not on the service date.');
  const due = expectedQuestionnaireDue(data, s.service_date);
  if (s.questionnaire_due !== due) reject('The questionnaire is due ' + data.rules.questionnaire_due_days_before + ' days before service, at ' + due + '.');
  if (s.service_date <= local(event.at, data.timezone).date) reject('A summons must be for a later date.');
  const summons = {
    id: s.id, participant_id: s.participant_id, courthouse_id: s.courthouse_id, status: 'issued', original_service_date: s.service_date, service_date: s.service_date,
    report_at: s.report_at, questionnaire_due: s.questionnaire_due, deferrals_used: 0, sequence: 0,
    orientation: { status: 'not_completed', certified_at: null, request_id: null }, issued_at: event.at, updated_at: event.at,
  };
  data.summonses.push(summons);
  notices.summonsIssued(ctx, data, summons, { type: 'event', id: event.event_id });
}

function fillDate(ctx, data, event) {
  const date = need(data.deferral_dates, event.payload.date_id, 'Deferral date');
  if (date.courthouse_id !== event.payload.courthouse_id) reject('Deferral date ' + date.id + ' belongs to another courthouse.');
  date.seats_left = event.payload.seats_left;
}

function decide(ctx, data, event) {
  const { service_request_id: id, decision, documents_by: documentsBy, note } = event.payload;
  const request = need(data.service_requests, id, 'Service request');
  if (!OPEN.includes(request.status)) reject('Request ' + id + ' is ' + request.status + ' and is not awaiting a decision.');
  const summons = data.summonses.find(s => s.id === request.summons_id);
  const cause = { type: 'event', id: event.event_id };
  if (decision === 'more_info_needed') {
    if (request.status !== 'submitted') reject('Request ' + id + ' is already waiting for documents.');
    if (documentsBy === null || Date.parse(documentsBy) <= Date.parse(event.at)) reject('A request for documents needs a later due time.');
    Object.assign(request, { status: 'more_info_needed', documents_by: documentsBy, decision_note: note, updated_at: event.at });
  } else {
    if (documentsBy !== null) reject('Only a request for more information carries a documents due time.');
    if (decision === 'granted' && !ACTIVE.includes(summons.status)) reject('Summons ' + summons.id + ' is ' + summons.status + ' and cannot be ' + (request.kind === 'excuse' ? 'excused.' : 'deferred.'));
    Object.assign(request, { status: decision, decision_note: note, decided_by: 'court', decided_at: event.at, updated_at: event.at });
    if (decision === 'granted' && request.kind === 'deferral') {
      const date = data.deferral_dates.find(d => d.id === request.deferral_date_id);
      Object.assign(summons, { service_date: date.date, report_at: date.report_at, status: 'deferred', sequence: summons.sequence + 1, updated_at: event.at });
    } else if (decision === 'granted') {
      Object.assign(summons, { status: 'excused', sequence: summons.sequence + 1, updated_at: event.at });
    } else if (request.kind === 'deferral') {
      data.deferral_dates.find(d => d.id === request.deferral_date_id).seats_left += 1;
    }
  }
  notices.requestDecided(ctx, data, request, cause);
}

function postReporting(ctx, data, event) {
  const p = event.payload;
  const summons = need(data.summonses, p.summons_id, 'Summons');
  if (!['issued', ...ACTIVE].includes(summons.status)) reject('Summons ' + summons.id + ' is ' + summons.status + ' and takes no reporting instruction.');
  if ((p.instruction === 'report') !== (p.report_at !== null && p.room !== null)) reject('A report instruction needs a time and room, and only it does.');
  if (p.report_at !== null && local(p.report_at, data.timezone).date !== summons.service_date) reject('The report time is not on the service date ' + summons.service_date + '.');
  if (Date.parse(event.at) >= Date.parse(summons.report_at)) reject('Instructions are sent before the report time.');
  // Instructions go only to jurors who completed the questionnaire and the orientation.
  const ready = submitted(data, summons) && summons.orientation.status === 'completed';
  const instruction = { id: nextId(data.instructions, 'ri'), summons_id: summons.id, status: ready ? 'posted' : 'withheld', instruction: p.instruction,
    report_at: p.report_at, room: p.room, message: p.message, posted_at: event.at };
  data.instructions.push(instruction);
  if (!ready) return;
  // A change to what the calendar export shows raises its SEQUENCE.
  if (p.instruction === 'not_needed') Object.assign(summons, { status: 'released', sequence: summons.sequence + 1, updated_at: event.at });
  else if (p.report_at !== summons.report_at) Object.assign(summons, { report_at: p.report_at, sequence: summons.sequence + 1, updated_at: event.at });
  notices.reportingPosted(ctx, data, summons, instruction, { type: 'event', id: event.event_id });
}

// Attended days are recorded in order, after the service date and not after the event. Each
// day's pay follows the court's rule for its place in the summons's attendance: the first
// days at the lower rate, later days at the higher one. A juror attends only after being told
// to report.
function recordAttendance(ctx, data, event) {
  const p = event.payload;
  const summons = need(data.summonses, p.summons_id, 'Summons');
  if (!ACTIVE.includes(summons.status)) reject('Summons ' + summons.id + ' is ' + summons.status + ' and takes no attendance.');
  const instruction = latestInstruction(data, summons);
  if (!instruction || instruction.status !== 'posted' || instruction.instruction !== 'report') reject('Summons ' + summons.id + ' has no instruction to report, so no attendance can be recorded.');
  const recorded = data.attendance.filter(a => a.summons_id === summons.id);
  const last = recorded.map(a => a.date).sort().at(-1) || null;
  const eventDay = local(event.at, data.timezone).date;
  const days = [...p.days].sort();
  for (const day of days) {
    if (!isCourtDay(data, day)) reject(day + ' is not a court day.');
    if (day < summons.service_date) reject(day + ' is before the service date ' + summons.service_date + '.');
    if (day > eventDay) reject(day + ' has not happened yet.');
    if (last !== null && day <= last) reject(day + ' is not after the last recorded day ' + last + '.');
  }
  days.forEach((day, i) => {
    data.attendance.push({ id: nextId(data.attendance, 'att'), summons_id: summons.id, date: day, pay_cents: dayRate(data, recorded.length + i + 1), status: 'due', payment_id: null });
  });
  summons.updated_at = event.at;
  if (p.service_complete) summons.status = 'served';
}

// The Friday payroll. The amount must be exactly the pay due for the named days.
function issuePayment(ctx, data, event) {
  const p = event.payload;
  const summons = need(data.summonses, p.summons_id, 'Summons');
  const payday = local(event.at, data.timezone).date;
  if (new Date(payday + 'T00:00:00Z').getUTCDay() !== data.rules.payroll_weekday || isHoliday(data, payday)) reject('Payroll runs on Fridays that are not court holidays; ' + payday + ' is not one.');
  if (objects(data).includes(p.payment_id)) reject('Payment ' + p.payment_id + ' already exists.');
  const days = [...p.days].sort();
  const owed = days.map(day => data.attendance.find(a => a.summons_id === summons.id && a.date === day) || reject('No attendance is recorded for ' + summons.id + ' on ' + day + '.'));
  for (const a of owed) if (a.status !== 'due') reject('The pay for ' + a.date + ' was already issued in ' + a.payment_id + '.');
  const total = owed.reduce((sum, a) => sum + a.pay_cents, 0);
  if (p.amount_cents !== total) reject('The pay due for those days is ' + total + ' cents, not ' + p.amount_cents + '.');
  const payment = { id: p.payment_id, summons_id: summons.id, days, amount_cents: total, issued_at: event.at };
  data.payments.push(payment);
  for (const a of owed) Object.assign(a, { status: 'paid', payment_id: payment.id });
  notices.paymentIssued(ctx, data, payment, { type: 'event', id: event.event_id });
}

const handlers = {
  'venire.summons.issue': issueSummons,
  'venire.date.fill': fillDate,
  'venire.request.decide': decide,
  'venire.reporting.post': postReporting,
  'venire.attendance.record': recordAttendance,
  'venire.payment.issue': issuePayment,
};

function applyEvent(ctx, data, event) {
  const handler = handlers[event.operation];
  if (!handler) reject('Venire does not accept ' + event.operation + '.');
  settle(ctx, data);
  handler(ctx, data, event);
  log(ctx, 'venire.event.prepared', { event_id: event.event_id, operation: event.operation });
  return data;
}

module.exports = { applyEvent, handlers };
