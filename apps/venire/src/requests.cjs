'use strict';
// Workflows 3 and 4: juror service requests. An excuse names one published reason with the
// documents it needs; the one deferral picks a later court day that still has seats, through
// a quote and a confirm, and a date can fill in between. One request is open at a time, and
// requests close at the end of the fifth day before the service date.
const { fail, find, nextId } = require('./util.cjs');
const { deadlines, passed, isCourtDay, ageOn } = require('./court.cjs');
const { courthouseOf, questionnaireOf, submitted, openRequest, requestView, summonsView } = require('./views.cjs');
const { assertSameQuote } = require('./quotes.cjs');
const { EXCUSE_REASONS } = require('../scripts/definitions.cjs');
const notices = require('./notices.cjs');
const { log } = require('./diagnostics.cjs');

const ACTIVE = ['qualified', 'deferred'];
const stored = (ctx, documents = []) => documents.map(d => ({ name: d.name, file_id: d.file_id ?? null, version: d.version ?? null, sha256: d.sha256 ?? null, added_at: ctx.virtual_now }));

// What every request needs before its own checks.
function requestable(ctx, data, summons) {
  if (!submitted(data, summons)) fail('questionnaire_required', 'Complete the questionnaire before submitting a juror service request.');
  if (!ACTIVE.includes(summons.status)) fail('invalid_state', 'Summons ' + summons.id + ' is ' + summons.status + ' and takes no request.');
  const open = openRequest(ctx, data, summons);
  if (open) fail('request_pending', 'Request ' + open.id + ' for ' + summons.id + ' is still open. Wait for the decision or withdraw it first.');
  const close = deadlines(data, summons).requests_close;
  if (passed(ctx, close)) fail('deadline_passed', 'Requests for ' + summons.id + ' closed at ' + close + '. Contact the jury management office.');
}

function list(ctx, data, args) {
  const requests = data.service_requests.filter(r => args.summons_id === undefined || r.summons_id === args.summons_id).map(r => requestView(ctx, data, r));
  return { requests };
}
const get = (ctx, data, args) => ({ request: requestView(ctx, data, find(data.service_requests, args.id, 'Service request')) });

// A prior-service excuse is checked against this court's own attendance records.
function servedRecently(data, summons) {
  const since = String(Number(summons.service_date.slice(0, 4)) - data.rules.prior_service_years) + summons.service_date.slice(4);
  const here = new Set(data.summonses.filter(s => s.id !== summons.id && s.courthouse_id === summons.courthouse_id).map(s => s.id));
  return data.attendance.some(a => here.has(a.summons_id) && a.date >= since && a.date < summons.service_date);
}

function excuse(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  requestable(ctx, data, summons);
  const rule = EXCUSE_REASONS[args.reason];
  if (args.reason === 'age_over_75') {
    const birth = questionnaireOf(data, summons).answers.date_of_birth;
    if (ageOn(birth, summons.service_date) < data.rules.excuse_age) fail('not_eligible', 'The date of birth on your questionnaire makes you under ' + data.rules.excuse_age + ' on your service date.');
  }
  const documents = args.documents || [];
  if (documents.length < rule.documents) fail('missing_documents', 'This reason needs ' + rule.needs + '. Attach ' + rule.documents + ' document reference' + (rule.documents > 1 ? 's.' : '.'));
  const request = {
    id: nextId(data.service_requests, 'sr'), summons_id: summons.id, kind: 'excuse', reason: args.reason, notes: args.notes || '', documents: stored(ctx, documents),
    deferral_date_id: null, status: 'submitted', documents_by: null, decision_note: '', decided_by: null, quoted_at: null,
    submitted_at: ctx.virtual_now, decided_at: null, updated_at: ctx.virtual_now, request_id: args.request_id,
  };
  data.service_requests.push(request);
  const cause = { type: 'request', id: args.request_id };
  if (args.reason === 'prior_service' && servedRecently(data, summons)) {
    Object.assign(request, { status: 'granted', decided_by: 'records', decided_at: ctx.virtual_now });
    Object.assign(summons, { status: 'excused', sequence: summons.sequence + 1, updated_at: ctx.virtual_now });
    notices.requestDecided(ctx, data, request, cause);
  } else notices.requestReceived(ctx, data, request, cause);
  log(ctx, 'venire.excuse.submitted', { request_id: request.id, summons_id: summons.id, status: request.status });
  return { id: request.id, request: requestView(ctx, data, request), summons: summonsView(ctx, data, summons) };
}

// Later court days at the summons's courthouse that still have seats.
const offered = (data, summons) => data.deferral_dates
  .filter(d => d.courthouse_id === summons.courthouse_id && d.date > summons.service_date && d.seats_left > 0 && isCourtDay(data, d.date))
  .sort((a, b) => (a.date < b.date ? -1 : 1));

function options(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  return {
    summons_id: summons.id,
    deferrals_remaining: Math.max(0, data.rules.deferrals_per_summons - summons.deferrals_used),
    requests_close: deadlines(data, summons).requests_close,
    options: offered(data, summons).map(d => ({ date_id: d.id, date: d.date, month: d.date.slice(0, 7), report_at: d.report_at, seats_left: d.seats_left })),
  };
}

function quote(ctx, data, summons, dateId) {
  const date = find(data.deferral_dates, dateId, 'Deferral date');
  if (date.courthouse_id !== summons.courthouse_id || date.date <= summons.service_date || !isCourtDay(data, date.date)) {
    fail('not_available', date.date + ' is not offered for ' + summons.id + '. Choose a date from venire.deferral.options.');
  }
  if (date.seats_left <= 0) fail('date_full', date.date + ' has no seats left. Choose another date.');
  return {
    summons_id: summons.id, date_id: date.id, service_date: date.date, report_at: date.report_at, courthouse_id: summons.courthouse_id,
    courthouse_name: courthouseOf(data, summons).name, seats_left: date.seats_left, deferrals_remaining: Math.max(0, data.rules.deferrals_per_summons - summons.deferrals_used),
    requests_close: deadlines(data, summons).requests_close, quoted_at: ctx.virtual_now,
  };
}
const preview = (ctx, data, args) => ({ quote: quote(ctx, data, find(data.summonses, args.id, 'Summons'), args.date_id) });

function confirm(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  if (!submitted(data, summons)) fail('questionnaire_required', 'Complete the questionnaire before submitting a juror service request.');
  if (summons.deferrals_used >= data.rules.deferrals_per_summons) fail('deferral_limit', 'Summons ' + summons.id + ' has already used its one deferral. A later change needs an excuse request.');
  requestable(ctx, data, summons);
  assertSameQuote(ctx, args.quote, quote(ctx, data, summons, args.date_id));
  const date = find(data.deferral_dates, args.date_id, 'Deferral date');
  date.seats_left -= 1;
  summons.deferrals_used += 1;
  summons.updated_at = ctx.virtual_now;
  const request = {
    id: nextId(data.service_requests, 'sr'), summons_id: summons.id, kind: 'deferral', reason: args.reason, notes: args.notes || '', documents: stored(ctx, args.documents),
    deferral_date_id: date.id, status: 'submitted', documents_by: null, decision_note: '', decided_by: null, quoted_at: args.quote.quoted_at,
    submitted_at: ctx.virtual_now, decided_at: null, updated_at: ctx.virtual_now, request_id: args.request_id,
  };
  data.service_requests.push(request);
  notices.requestReceived(ctx, data, request, { type: 'request', id: args.request_id });
  log(ctx, 'venire.deferral.requested', { request_id: request.id, summons_id: summons.id, date_id: date.id });
  return { id: request.id, request: requestView(ctx, data, request), summons: summonsView(ctx, data, summons) };
}

function addDocuments(ctx, data, args) {
  const request = find(data.service_requests, args.id, 'Service request');
  if (request.status === 'denied' && request.decided_by === 'deadline') fail('deadline_passed', 'The documents for ' + request.id + ' were due by ' + request.decided_at + '; the request was denied.');
  if (request.status !== 'more_info_needed') fail('invalid_state', 'Request ' + request.id + ' is ' + request.status + '; the court has not asked for more documents.');
  request.documents.push(...stored(ctx, args.documents));
  Object.assign(request, { status: 'submitted', updated_at: ctx.virtual_now, request_id: args.request_id });
  log(ctx, 'venire.request.documents_added', { request_id: request.id, count: args.documents.length });
  return { id: request.id, request: requestView(ctx, data, request) };
}

function withdraw(ctx, data, args) {
  const request = find(data.service_requests, args.id, 'Service request');
  if (!['submitted', 'more_info_needed'].includes(request.status)) fail('invalid_state', 'Request ' + request.id + ' is ' + request.status + ' and can no longer be withdrawn.');
  Object.assign(request, { status: 'withdrawn', updated_at: ctx.virtual_now, request_id: args.request_id });
  if (request.kind === 'deferral') data.deferral_dates.find(d => d.id === request.deferral_date_id).seats_left += 1;
  log(ctx, 'venire.request.withdrawn', { request_id: request.id });
  return { id: request.id, request: requestView(ctx, data, request) };
}

module.exports = {
  tools: {
    'venire.service_requests.list': list,
    'venire.service_requests.get': get,
    'venire.deferral.options': options,
    'venire.deferral.preview': preview,
    'venire.excuse.submit': excuse,
    'venire.deferral.confirm': confirm,
    'venire.service_requests.add_documents': addDocuments,
    'venire.service_requests.withdraw': withdraw,
  },
};
