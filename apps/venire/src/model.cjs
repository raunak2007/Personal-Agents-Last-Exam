'use strict';
// What a valid Venire account looks like beyond the JSON schema: references, court days,
// deadlines and the invariants every tool and event must preserve. Core runs validateSeed
// on history a Task loads and again on the data after every call, so a broken transition
// cannot commit.
const { fail, isDate, validTimeZone, local, ms } = require('./util.cjs');
const { isCourtDay, expectedQuestionnaireDue, dayRate } = require('./court.cjs');
const { EXCUSE_REASONS, DEFERRAL_REASONS } = require('../scripts/definitions.cjs');

// Every collection of ID-bearing records. One record, one object ID.
const COLLECTIONS = ['courthouses', 'holidays', 'deferral_dates', 'summonses', 'questionnaires', 'service_requests', 'instructions',
  'attendance', 'payments', 'notifications'];
const OPEN = ['submitted', 'more_info_needed'];
const DECIDED = ['granted', 'denied'];
const SOURCE_COLLECTION = { summons: 'summonses', service_request: 'service_requests', payment: 'payments' };

const records = data => COLLECTIONS.flatMap(name => data[name]);
const objects = data => records(data).map(record => record.id);
const invalid = message => fail('invalid_seed', message);

function validateSeed(ctx, data) {
  const owner = ctx.binding.people.some(p => p.person_id === data.owner_person_id);
  const account = ctx.binding.accounts.some(a => a.app_id === ctx.app_id && a.account_id === data.account_id && a.owner_person_id === data.owner_person_id);
  if (!owner || !account) invalid('Account and owner must exist in the supplied binding.');
  if (!validTimeZone(data.timezone)) invalid('Unknown time zone ' + data.timezone + '.');

  const all = objects(data);
  if (new Set(all).size !== all.length) invalid('Record IDs must be unique across the account.');
  const byId = name => new Map(data[name].map(r => [r.id, r]));
  const courthouses = byId('courthouses'), dates = byId('deferral_dates'), summonses = byId('summonses'), payments = byId('payments');
  const need = (map, id, what, kind) => { if (!map.has(id)) invalid(what + ' refers to missing ' + kind + ' ' + id + '.'); return map.get(id); };
  const localDate = iso => local(iso, data.timezone).date;

  const holidayDates = new Set();
  for (const h of data.holidays) {
    if (!isDate(h.date)) invalid('Holiday ' + h.id + ' has an impossible date.');
    if (holidayDates.has(h.date)) invalid('Two holidays share ' + h.date + '.');
    holidayDates.add(h.date);
  }
  const dateKeys = new Set();
  for (const d of data.deferral_dates) {
    need(courthouses, d.courthouse_id, 'Deferral date ' + d.id, 'courthouse');
    if (!isDate(d.date) || !isCourtDay(data, d.date)) invalid('Deferral date ' + d.id + ' is not a court day.');
    if (localDate(d.report_at) !== d.date) invalid('Deferral date ' + d.id + ' reports on another day.');
    const key = d.courthouse_id + '|' + d.date;
    if (dateKeys.has(key)) invalid('Courthouse ' + d.courthouse_id + ' lists ' + d.date + ' twice.');
    dateKeys.add(key);
  }

  const questionnaireOf = new Map();
  for (const q of data.questionnaires) {
    need(summonses, q.summons_id, 'Questionnaire ' + q.id, 'summons');
    if (questionnaireOf.has(q.summons_id)) invalid('Summons ' + q.summons_id + ' has two questionnaires.');
    questionnaireOf.set(q.summons_id, q);
    const submitted = q.status === 'submitted';
    if (submitted !== (q.submitted_at !== null) || submitted !== (q.certified_at !== null)) invalid('Questionnaire ' + q.id + ' must have submit and certification times exactly when submitted.');
    if (ms(q.updated_at) < ms(q.created_at)) invalid('Questionnaire ' + q.id + ' was updated before it was created.');
  }

  const deferralsOf = new Map(), openOf = new Map();
  for (const r of data.service_requests) {
    const summons = need(summonses, r.summons_id, 'Service request ' + r.id, 'summons');
    const reasons = r.kind === 'excuse' ? EXCUSE_REASONS : DEFERRAL_REASONS;
    if (!(r.reason in reasons)) invalid('Service request ' + r.id + ' has a reason that does not fit a' + (r.kind === 'excuse' ? 'n excuse.' : ' deferral.'));
    if (r.kind === 'deferral') {
      const d = need(dates, r.deferral_date_id, 'Deferral request ' + r.id, 'deferral date');
      if (d.courthouse_id !== summons.courthouse_id) invalid('Deferral request ' + r.id + ' is for another courthouse.');
      deferralsOf.set(r.summons_id, (deferralsOf.get(r.summons_id) || 0) + 1);
    } else if (r.deferral_date_id !== null) invalid('Excuse request ' + r.id + ' cannot name a deferral date.');
    if (OPEN.includes(r.status)) {
      if (openOf.has(r.summons_id)) invalid('Summons ' + r.summons_id + ' has two open requests.');
      openOf.set(r.summons_id, r.id);
    }
    if (r.status === 'more_info_needed' && r.documents_by === null) invalid('Service request ' + r.id + ' asks for documents without a due time.');
    if (DECIDED.includes(r.status) !== (r.decided_at !== null && r.decided_by !== null)) invalid('Service request ' + r.id + ' must have a decision time and source exactly when decided.');
    if (r.status === 'granted' && r.kind === 'deferral' && summons.service_date !== dates.get(r.deferral_date_id).date) invalid('Granted deferral ' + r.id + ' must have moved its summons.');
    if (r.status === 'granted' && r.kind === 'excuse' && summons.status !== 'excused') invalid('Granted excuse ' + r.id + ' must have excused its summons.');
  }

  for (const s of data.summonses) {
    need(courthouses, s.courthouse_id, 'Summons ' + s.id, 'courthouse');
    for (const d of [s.original_service_date, s.service_date]) if (!isDate(d) || !isCourtDay(data, d)) invalid('Summons ' + s.id + ' has a service date that is not a court day.');
    if (localDate(s.report_at) !== s.service_date) invalid('Summons ' + s.id + ' reports on another day than its service date.');
    if (s.questionnaire_due !== expectedQuestionnaireDue(data, s.original_service_date)) invalid('Summons ' + s.id + ' has a questionnaire due time that does not follow the court rule.');
    if (s.deferrals_used !== (deferralsOf.get(s.id) || 0) || s.deferrals_used > data.rules.deferrals_per_summons) invalid('Summons ' + s.id + ' counts its deferrals wrongly.');
    const moved = s.service_date !== s.original_service_date;
    if ((s.status === 'deferred' && !moved) || (moved && ['issued', 'qualified', 'disqualified'].includes(s.status))) invalid('Summons ' + s.id + ' must read deferred exactly while its moved date stands.');
    const q = questionnaireOf.get(s.id);
    const answered = q && q.status === 'submitted';
    if (s.status !== 'issued' && !answered) invalid('Summons ' + s.id + ' left issued without a submitted questionnaire.');
    if ((s.orientation.status === 'completed') !== (s.orientation.certified_at !== null)) invalid('Summons ' + s.id + ' must have a certification time exactly when orientation is completed.');
    if (s.orientation.status === 'completed' && !answered) invalid('Summons ' + s.id + ' completed orientation before the questionnaire.');
    if (ms(s.updated_at) < ms(s.issued_at)) invalid('Summons ' + s.id + ' was updated before it was issued.');
  }

  for (const i of data.instructions) {
    need(summonses, i.summons_id, 'Reporting instruction ' + i.id, 'summons');
    if ((i.instruction === 'report') !== (i.report_at !== null && i.room !== null)) invalid('Reporting instruction ' + i.id + ' needs a time and room exactly when it says report.');
  }

  const daysOf = new Map();
  for (const a of data.attendance) {
    need(summonses, a.summons_id, 'Attendance day ' + a.id, 'summons');
    const owner = summonses.get(a.summons_id);
    if (!isDate(a.date) || !isCourtDay(data, a.date)) invalid('Attendance day ' + a.id + ' is not a court day.');
    if (a.date < owner.service_date) invalid('Attendance day ' + a.id + ' is before its summons\'s service date.');
    if (!daysOf.has(a.summons_id)) daysOf.set(a.summons_id, []);
    daysOf.get(a.summons_id).push(a);
    if ((a.status === 'paid') !== (a.payment_id !== null)) invalid('Attendance day ' + a.id + ' must name its payment exactly when paid.');
    if (a.payment_id !== null && !need(payments, a.payment_id, 'Attendance day ' + a.id, 'payment').days.includes(a.date)) invalid('Payment ' + a.payment_id + ' does not cover attendance day ' + a.id + '.');
  }
  for (const days of daysOf.values()) {
    days.sort((x, y) => (x.date < y.date ? -1 : 1));
    days.forEach((a, i) => {
      if (i && days[i - 1].date === a.date) invalid('Summons ' + a.summons_id + ' records ' + a.date + ' twice.');
      if (a.pay_cents !== dayRate(data, i + 1)) invalid('Attendance day ' + a.id + ' pays ' + a.pay_cents + ', not the court rate for day ' + (i + 1) + '.');
    });
  }
  for (const p of data.payments) {
    need(summonses, p.summons_id, 'Payment ' + p.id, 'summons');
    const days = (daysOf.get(p.summons_id) || []).filter(a => p.days.includes(a.date));
    if (days.length !== p.days.length || days.some(a => a.payment_id !== p.id)) invalid('Payment ' + p.id + ' pays days that are not its own attended days.');
    if (p.amount_cents !== days.reduce((sum, a) => sum + a.pay_cents, 0)) invalid('Payment ' + p.id + ' does not equal the pay for its days.');
    const issued = localDate(p.issued_at);
    if (new Date(issued + 'T00:00:00Z').getUTCDay() !== data.rules.payroll_weekday || data.holidays.some(h => h.date === issued)) invalid('Payment ' + p.id + ' was not issued on a payroll day.');
  }

  for (const n of data.notifications) {
    if (n.source_object.object_type === 'profile') { if (n.source_object.object_id !== data.account_id) invalid('Notice ' + n.id + ' names another account\'s profile.'); continue; }
    need(byId(SOURCE_COLLECTION[n.source_object.object_type]), n.source_object.object_id, 'Notice ' + n.id, n.source_object.object_type.replace('_', ' '));
  }
}

// Venire stores Files IDs only as plain references a Task or the agent supplied; it declares
// no cross-App fixture references of its own.
const references = () => [];

module.exports = { COLLECTIONS, OPEN, DECIDED, validateSeed, records, objects, references };
