'use strict';
// Writes the evaluation dataset: 40 juror accounts spread over 21 fictional county courts,
// with histories from January 2025 to each account's clock, the last at the end of 2026.
//
// The courts come from data/counties.json: facts read from the state court's public county
// reporting pages and rewritten, with every name, place and contact invented. The court
// holidays come from data/court-calendar.json, the state supreme court's court-year orders.
// Both sources are declared in contribution/dataset.json.
// Everything inside an account (summonses, answers, requests, instructions, attendance,
// payments, notices) is invented and replayed through Venire's own handlers, as in
// build-fixture.cjs, so the stored records are exactly what the App would store. Text is
// templated; no model wrote any of it. The generator is seeded and deterministic.
//
//   node scripts/generate-dataset.cjs           write fixtures/evaluation/
//   node scripts/generate-dataset.cjs --check   fail if the stored files differ
const fs = require('node:fs');
const path = require('node:path');
const plugin = require('../plugin.cjs');
const { localInstant, addDays, weekday } = require('../src/util.cjs');
const { EXCUSE_REASONS, DEFERRAL_REASONS } = require('./definitions.cjs');
const COUNTIES = require('../data/counties.json').counties;
const CALENDAR = require('../data/court-calendar.json').days;

const root = path.resolve(__dirname, '..');
const seedSchema = require('../tests/schema-validator.cjs').compile(require('../schemas/seed.schema.json'), path.join(root, 'schemas'));
const OUT = path.join(root, 'fixtures/evaluation');
const TZ = 'America/New_York';
const SEED = 20261216;
const ACCOUNTS = 40;
const FIRST_DAY = '2025-01-02';
const LAST_DATE = '2027-06-30'; // the last day the court calendar covers; deferrals can reach it
const RULES = {
  questionnaire_due_days_before: 4, request_cutoff_days_before: 5, deferrals_per_summons: 1, prior_service_years: 3, excuse_age: 75,
  pay: { first_days: 3, first_rate_cents: 500, later_rate_cents: 4000 }, payroll_weekday: 5, reporting_check_after_local: '17:30',
};

// mulberry32: small, seeded, the same on every platform.
function prng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = list => list[Math.floor(next() * list.length)];
  return { next, int, pick };
}

const HOLIDAY = new Set(CALENDAR.map(d => d.date));
const isCourtDay = d => weekday(d) >= 1 && weekday(d) <= 5 && !HOLIDAY.has(d);
const courtDayOnOrAfter = d => { while (!isCourtDay(d)) d = addDays(d, 1); return d; };
const courtDayBefore = d => { d = addDays(d, -1); while (!isCourtDay(d)) d = addDays(d, -1); return d; };
const weekdayOnOrBefore = d => { while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, -1); return d; };
const weekdayOnOrAfter = d => { while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1); return d; };
const at = (date, time) => localInstant(date, time + ':00', TZ);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
// The court pays on Fridays that are not court holidays.
function payday(after) {
  let d = addDays(after, 1);
  while (weekday(d) !== 5 || HOLIDAY.has(d)) d = addDays(d, 1);
  return d;
}

// ---- the court: one county's courthouse and its reporting message ----

function reportingMessage(c) {
  const p = c.parking;
  const parking = {
    garage: 'The juror parking garage is next to the courthouse.', lot: 'Jurors park in the juror lot near the courthouse.',
    private: 'There is no court parking. Nearby lots are privately owned and charge a daily fee, which the court does not repay.',
    street: 'There is no juror lot. Use the two-hour street parking or the public lot one block away.',
  }[p.kind] + (p.free === true ? ' Parking is free for jurors.' : '') + (p.validated === true ? ' Bring your ticket to the jury assembly room to have it validated.' : '')
    + (p.validated === false && p.kind !== 'private' ? ' Other parking is not validated.' : '') + (p.shuttle ? ' A shuttle runs from the lot to the courthouse in the morning.' : '');
  return [
    c.county.toUpperCase() + ' COUNTY JURORS. Please read this whole message.',
    'The court never asks for banking information, your Social Security number or a payment to avoid arrest, by phone, by email or in person. If someone contacts you about jury duty in that way, call the jury management office and local police.',
    'The jury management office is open ' + c.hours.replace('Monday to Friday', 'Monday to Friday from').replace(', 8:30', ' 8:30') + '.' + (c.closing_line ? ' If the court closes, call ' + c.phone + ' or check this page.' : ''),
    'Petit jurors: ' + c.release,
    // The portal locks the questionnaire at the statewide rule; a county that asks for more
    // keeps its request as advice.
    'Complete the qualification questionnaire at least ' + RULES.questionnaire_due_days_before + ' days before your service date. If you did not answer it you will not receive reporting instructions.'
      + (c.questionnaire_days > RULES.questionnaire_due_days_before ? ' This office asks jurors to finish it ' + c.questionnaire_days + ' days ahead when they can.' : '')
      + (c.orientation_stated ? ' Watch the online orientation before your reporting date.' : ''),
    c.virtual_selection === true ? 'Some jury selections are held by video. Your instructions say whether you report in person or join online.' : null,
    'Parking: ' + parking,
    'The jury assembly room is ' + c.room.replace(/^Jury assembly room, /, '') + ' of ' + c.name + ', ' + c.address + '.'
      + (c.screening ? ' Everyone passes through security screening at the entrance; phones and other devices go through the x-ray machine.' : ''),
  ].filter(Boolean).join('\n\n');
}

const courthouse = c => ({
  id: c.id, name: c.name, county: c.county, address: c.address,
  jury_office: { hours: c.hours, email: c.email, phone: c.phone }, assembly_room: c.room, reporting_message: reportingMessage(c),
});

function deferralDates(c, rng) {
  const dates = [];
  for (let d = FIRST_DAY; d <= LAST_DATE; d = addDays(d, 1)) {
    if (!isCourtDay(d)) continue;
    // About one court day in twelve is already full.
    dates.push({ id: 'dt-' + d, courthouse_id: c.id, date: d, report_at: at(d, '08:00'), seats_left: rng.next() < 0.08 ? 0 : rng.int(3, 45) });
  }
  return dates;
}

// ---- the jurors ----

const FIRST = ['Noor', 'Tobias', 'Ines', 'Rafael', 'Priya', 'Declan', 'Yusuf', 'Mireille', 'Kenji', 'Odessa', 'Lucas', 'Farah', 'Bram', 'Selin',
  'Mateo', 'Ingrid', 'Kwame', 'Thea', 'Anton', 'Leilani', 'Casimir', 'Wren', 'Dario', 'Esme', 'Hamid', 'Juno', 'Pavel', 'Rosalind', 'Soren',
  'Talia', 'Idris', 'Maren', 'Nikolai', 'Opal', 'Quentin', 'Rhea', 'Silas', 'Ulla', 'Viktor', 'Zora'];
const LAST = ['Abernathy', 'Baptiste', 'Castellano', 'Delacroix', 'Engstrom', 'Fairweather', 'Galloway', 'Holloway', 'Ibarra', 'Jablonski',
  'Kowalczyk', 'Achterberg', 'Marchetti', 'Nakamura', 'Okonkwo', 'Pemberton', 'Quarles', 'Rasmussen', 'Szabo', 'Thorne', 'Urquhart', 'Valdivia',
  'Whitcombe', 'Xiong', 'Yilmaz', 'Zamora', 'Bellweather', 'Corrigan', 'Dunleavy', 'Eskildsen', 'Fontaine', 'Grimaldi', 'Haverford', 'Iqbal',
  'Jorgensen', 'Kristoffersen', 'Lachance', 'Moreau', 'Novak', 'Ostrander'];
const OCCUPATIONS = [['Pharmacy technician', 'private'], ['Middle school teacher', 'public'], ['Electrician', 'self_employed'], ['Registered nurse', 'private'],
  ['Bus driver', 'public'], ['Software tester', 'private'], ['Retired', 'retired'], ['Graduate student', 'student'], ['Line cook', 'private'],
  ['Accountant', 'private'], ['Postal clerk', 'public'], ['Landscaper', 'self_employed'], ['Dental hygienist', 'private'], ['Warehouse supervisor', 'private']];
const STREETS = ['Orchard Lane', 'Hillcrest Rd', 'Linden Ave', 'Birch Ct', 'Meadow Way', 'Cedar Row', 'Willow Dr', 'Ridge Rd', 'Fox Run', 'Laurel Ct'];

function juror(i, county, rng) {
  const first = FIRST[i], last = LAST[(i * 7) % LAST.length];
  const slug = (first + '-' + last).toLowerCase();
  const [occupation, employer] = rng.pick(OCCUPATIONS);
  const born = (1948 + rng.int(0, 56)) + '-' + String(rng.int(1, 12)).padStart(2, '0') + '-' + String(rng.int(1, 28)).padStart(2, '0');
  return {
    slug, first, name: first + ' ' + last, email: slug.replace('-', '.') + '@example.com', phone: county.phone.slice(0, 3) + '-555-01' + String(50 + i).padStart(2, '0'),
    address: { line1: rng.int(2, 480) + ' ' + rng.pick(STREETS), line2: rng.next() < 0.2 ? 'Apt ' + rng.int(1, 30) : '', city: county.seat, county: county.county, postal_code: String(rng.int(10000, 99999)) },
    born, occupation, employer,
  };
}

// ---- one summons's history, as timed steps ----
//
// Every summons follows a script of steps at times relative to its service date. A past
// summons runs every step; the current one runs only the steps before the account's clock,
// so the account is caught mid-way, in whatever state that leaves. Each step is a call a
// juror would make or an event the court would send, and every state between steps is valid.

const PAST = ['served', 'served', 'served', 'deferred_served', 'excuse_docs', 'excuse_denied_served', 'deferral_lapsed', 'released', 'withheld',
  'disqualified', 'excuse_granted', 'withdrawn_served'];
const CURRENT = ['served', 'deferred_served', 'excuse_docs', 'excuse_denied_served', 'deferral_lapsed', 'released', 'withheld', 'disqualified',
  'excuse_granted', 'withdrawn_served', 'not_started', 'draft_only'];
const DOCS = { medical: 'Physician certification', financial_hardship: 'Financial hardship certification', active_military: 'Copy of active-duty orders',
  full_time_teacher: 'Letter from the school superintendent', minor_child_care: 'Child care certification', dependent_care: 'Letter from the doctor',
  specialized_healthcare: 'License and employer letter', volunteer_first_responder: 'Letter from the squad captain', healthcare_caregiver: 'Letter from the employer',
  nursing_mother: 'Nursing certification' };
const doc = (reason, n) => ({ name: (DOCS[reason] || 'Supporting document') + (n > 1 ? ' (' + n + ')' : '') + '.pdf' });

function script(kind, D, ctx) {
  const { rng, person, courthouseId } = ctx;
  const steps = [];
  const add = (when, what, args) => steps.push({ at: when, what, args });
  const issueDay = weekdayOnOrBefore(addDays(D, -rng.int(38, 52)));
  add(at(issueDay, '10:00'), 'issue', { date: D });
  if (kind === 'not_started') return steps;
  const answers = {
    email: person.email, date_of_birth: person.born, mobile_phone: person.phone, text_opt_out: rng.next() < 0.2,
    part1: { county_resident: true, us_citizen: true, age_18_or_older: true, reads_english: true, able_to_serve: true, no_disqualifying_conviction: true },
    part2: { occupation: person.occupation, employer_type: person.employer, served_before: !!ctx.servedBefore, last_service_date: ctx.servedBefore || null, accommodation_needed: false, accommodation_note: '' },
  };
  if (kind === 'disqualified') answers.part1[rng.pick(['county_resident', 'us_citizen', 'no_disqualifying_conviction'])] = false;
  const qDay = addDays(D, -rng.int(26, 33));
  add(at(qDay, '19:' + String(rng.int(10, 40))), 'save', { email: answers.email, date_of_birth: answers.date_of_birth, mobile_phone: answers.mobile_phone, text_opt_out: answers.text_opt_out, part1: answers.part1 });
  if (kind === 'draft_only') return steps;
  add(at(addDays(qDay, 1), '20:05'), 'save', { part2: answers.part2 });
  add(at(addDays(qDay, 1), '20:12'), 'submit', {});
  if (kind === 'disqualified') return steps;
  if (kind === 'prior_service') {
    // Checked against this court's own attendance records and granted at once.
    add(at(addDays(qDay, 2), '20:30'), 'excuse', { reason: 'prior_service', documents: [], notes: 'I served on ' + ctx.servedBefore + '.' });
    return steps;
  }
  if (kind !== 'withheld') add(at(addDays(qDay, 2), '21:' + String(rng.int(10, 50))), 'orient', {});
  let serve = D;
  // The court acts on weekdays, never before the juror's own step it answers.
  const court = day => weekdayOnOrAfter(day);
  if (kind === 'withdrawn_served') {
    add(at(addDays(qDay, 3), '18:30'), 'save', { part2: { occupation: person.occupation + ' (part time)' } });
    add(at(addDays(D, -22), '20:00'), 'excuse', { reason: 'full_time_teacher', documents: [doc('full_time_teacher', 1)] });
    add(at(addDays(D, -21), '08:15'), 'withdraw', {});
  }
  if (kind === 'excuse_docs' || kind === 'excuse_granted' || kind === 'excuse_denied_served') {
    const reason = kind === 'excuse_docs' ? rng.pick(['medical', 'minor_child_care', 'dependent_care', 'specialized_healthcare'])
      : kind === 'excuse_granted' ? rng.pick(['active_military', 'volunteer_first_responder', 'nursing_mother', 'healthcare_caregiver']) : 'financial_hardship';
    const needed = EXCUSE_REASONS[reason].documents;
    add(at(addDays(D, -21), '20:30'), 'excuse', { reason, documents: Array.from({ length: needed }, (_, n) => doc(reason, n + 1)), notes: kind === 'excuse_denied_served' ? 'My employer does not pay during jury service.' : '' });
    if (kind === 'excuse_docs') {
      // The portal checks only that documents are attached; the court reads them and asks again.
      add(at(court(addDays(D, -18)), '10:00'), 'decide', { decision: 'more_info_needed', documents_by: at(addDays(D, -10), '23:59'), note: 'The certification must be signed. Upload a signed copy.' });
      add(at(addDays(D, -14), '21:00'), 'documents', { documents: [{ name: 'Signed ' + doc(reason, 1).name }] });
    }
    const decision = kind === 'excuse_denied_served' ? 'denied' : 'granted';
    add(at(court(addDays(D, -12)), '11:00'), 'decide', { decision, documents_by: null, note: decision === 'denied' ? 'The certification does not show a hardship beyond the loss of pay. You may ask for a deferral instead.' : '' });
    if (decision === 'granted') return steps;
  }
  if (kind === 'deferred_served' || kind === 'deferral_lapsed') {
    const reason = rng.pick(Object.keys(DEFERRAL_REASONS));
    add(at(addDays(D, -20), '20:40'), 'defer', { reason, notes: reason === 'out_of_area_trip' ? 'Away on a work trip that week.' : '', window: [21, 84] });
    if (kind === 'deferral_lapsed') {
      add(at(court(addDays(D, -18)), '10:00'), 'decide', { decision: 'more_info_needed', documents_by: at(addDays(D, -11), '23:59'), note: 'Send proof of the reason you gave.' });
      add(at(courtDayBefore(D), '15:00'), 'report', { instruction: 'not_needed' });
      return steps;
    }
    add(at(court(addDays(D, -17)), '10:00'), 'decide', { decision: 'granted', documents_by: null, note: '' });
    serve = null; // set when the deferral is confirmed
  }
  if (kind === 'released') { add(at(courtDayBefore(D), '15:00'), 'report', { instruction: 'not_needed' }); return steps; }
  if (kind === 'withheld') { add(at(courtDayBefore(D), '15:00'), 'report', { instruction: 'report' }); return steps; }
  // Served: told to report, attends some days, paid on the Friday payroll.
  add(null, 'serve', { days: rng.pick([1, 1, 1, 2, 2, 3, 3, 4, 5, 7]), from: serve });
  return steps;
}

// ---- replay ----

// Participant IDs are ten digits on the real portal. Invented ones are drawn from the digits
// of the fictional 555-01xx phone block, so no generated ID reads as a real phone number.
const participant = rng => String(rng.int(200, 999)) + '55501' + String(rng.int(0, 99)).padStart(2, '0');

function build(i) {
  const rng = prng(SEED + i * 7919);
  const county = COUNTIES[i % COUNTIES.length];
  const person = juror(i, county, rng);
  const accountId = 'venire-' + person.slug, personId = 'person-' + person.slug;
  // 28 clocks spread over March 2025 to October 2026, 12 in November and December 2026,
  // when the county pages were collected.
  const clockDate = i < 28 ? addDays('2025-03-03', Math.round(i * 607 / 27)) : addDays('2026-11-02', Math.round((i - 28) * 58 / 11));
  const clock = at(clockDate, '09:00');
  const binding = { people: [{ person_id: personId, name: person.first }], accounts: [{ app_id: 'venire', account_id: accountId, owner_person_id: personId }], objects: {} };
  let data = {
    account_id: accountId, owner_person_id: personId, timezone: TZ, rules: RULES,
    profile: { name: person.name, email: person.email, mobile_phone: person.phone, mailing_address: person.address, text_opt_out: false, updated_at: at(FIRST_DAY, '09:00'), request_id: null },
    courthouses: [courthouse(county)],
    holidays: CALENDAR.map(d => ({ id: 'hol-' + d.date, date: d.date, name: d.name })),
    deferral_dates: deferralDates(county, rng),
    summonses: [], questionnaires: [], service_requests: [], instructions: [], attendance: [], payments: [], notifications: [],
  };

  // Plan the summonses: the current one shortly after the clock, and one or two before it
  // when the account's history is long enough.
  const plans = [];
  // For most jurors the latest summons is still ahead of the clock; for about two in five it
  // has just happened, so the account shows recent service, pay or a missed summons.
  // A summons is issued up to 52 days ahead and the history starts on 2 January 2025.
  const earliest = addDays(FIRST_DAY, 56);
  const recent = courtDayOnOrAfter(addDays(clockDate, -rng.int(12, 40)));
  const current = rng.next() < 0.4 && recent >= earliest ? recent : courtDayOnOrAfter(addDays(clockDate, rng.int(3, 36)));
  const gap = daysBetween(FIRST_DAY, current);
  let past = gap > 420 ? 2 : gap > 240 ? 1 : 0;
  if (past === 2) plans.push({ D: courtDayOnOrAfter(addDays(FIRST_DAY, rng.int(55, Math.min(150, gap - 330)))), kind: rng.pick(PAST) });
  if (past >= 1) {
    const lo = plans.length ? daysBetween(FIRST_DAY, plans[0].D) + 160 : 55;
    plans.push({ D: courtDayOnOrAfter(addDays(FIRST_DAY, rng.int(lo, gap - 170))), kind: rng.pick(PAST) });
  }
  plans.push({ D: current, kind: CURRENT[(i * 5 + 3) % CURRENT.length], current: true });

  let now = at(FIRST_DAY, '09:00');
  let n = 0;
  const ctx = when => Object.freeze({ app_id: 'venire', run_id: 'dataset', role: 'infra', binding, virtual_now: when });
  const step = (when, fn) => {
    if (Date.parse(when) < Date.parse(now)) throw new Error(accountId + ': history out of order at ' + when);
    if (Date.parse(when) >= Date.parse(clock)) return false;
    now = when;
    const next = fn(ctx(when), structuredClone(data));
    plugin.validateSeed(ctx(when), next);
    data = next;
    return true;
  };
  const event = (when, operation, payload) => step(when, (c, d) => plugin.applyEvent(c, d, { event_id: 'gen-evt-' + (++n), at: when, operation, payload }));
  let result;
  const call = (when, name, args) => step(when, (c, d) => {
    const out = plugin.handleTool({ ...c, role: 'agent' }, d, name, { ...args, request_id: 'gen-req-' + (++n), expected_version: { epoch: 1, revision: 0 } });
    result = out.result;
    return out.data;
  });

  let served = null;
  const kinds = [];
  for (const plan of plans) {
    const sid = 'smn-' + String(data.summonses.length + 1).padStart(6, '0');
    // A recent served summons at this court allows the prior-service excuse.
    const kind = plan.current && served && rng.next() < 0.3 ? 'prior_service' : plan.kind;
    kinds.push(kind);
    const steps = script(kind, plan.D, { rng, person, servedBefore: served });
    let request = null;
    let serviceDate = plan.D;
    for (const s of steps) {
      const a = s.args;
      if (s.what === 'issue') {
        event(s.at, 'venire.summons.issue', { summons: { id: sid, participant_id: participant(rng), service_date: a.date, courthouse_id: county.id,
          report_at: at(a.date, '08:00'), questionnaire_due: localInstant(addDays(a.date, -RULES.questionnaire_due_days_before), '23:59:59', TZ) } });
      } else if (s.what === 'save') call(s.at, 'venire.questionnaire.save', { id: sid, patch: a });
      else if (s.what === 'submit') call(s.at, 'venire.questionnaire.submit', { id: sid, certify: true });
      else if (s.what === 'orient') call(s.at, 'venire.orientation.certify', { id: sid, certify: true });
      else if (s.what === 'excuse') { if (call(s.at, 'venire.excuse.submit', { id: sid, reason: a.reason, documents: a.documents, notes: a.notes || '' })) request = result.id; }
      else if (s.what === 'withdraw') call(s.at, 'venire.service_requests.withdraw', { id: request });
      else if (s.what === 'documents') call(s.at, 'venire.service_requests.add_documents', { id: request, documents: a.documents });
      else if (s.what === 'decide') event(s.at, 'venire.request.decide', { service_request_id: request, decision: a.decision, documents_by: a.documents_by, note: a.note });
      else if (s.what === 'defer') {
        const options = data.deferral_dates.filter(d => d.seats_left > 0 && d.date >= addDays(plan.D, a.window[0]) && d.date <= addDays(plan.D, a.window[1]) && d.date <= LAST_DATE);
        const choice = options[rng.int(0, options.length - 1)];
        if (Date.parse(s.at) < Date.parse(clock)) {
          const quote = plugin.handleTool({ ...ctx(s.at), role: 'agent' }, structuredClone(data), 'venire.deferral.preview', { id: sid, date_id: choice.id }).result.quote;
          if (call(s.at, 'venire.deferral.confirm', { id: sid, date_id: choice.id, quote, reason: a.reason, notes: a.notes, documents: [] })) { request = result.id; serviceDate = choice.date; }
        }
      } else if (s.what === 'report') {
        event(s.at, 'venire.reporting.post', a.instruction === 'report'
          ? { summons_id: sid, instruction: 'report', report_at: at(serviceDate, '08:00'), room: county.room, message: 'Report at 08:00 to the jury assembly room.' }
          : { summons_id: sid, instruction: 'not_needed', report_at: null, room: null, message: 'You are not needed on ' + serviceDate + '. Your service is complete.' });
      } else if (s.what === 'serve') {
        const start = serviceDate;
        const time = rng.pick(['08:00', '08:30', '09:00']);
        event(at(courtDayBefore(start), '15:00'), 'venire.reporting.post', { summons_id: sid, instruction: 'report', report_at: at(start, time), room: county.room,
          message: 'Report at ' + time + ' on ' + start + ' to ' + county.room.toLowerCase() + '. ' + (county.parking.validated ? 'Bring your parking ticket to be validated.' : 'Allow time for parking.') });
        const days = [];
        for (let d = start; days.length < a.days; d = addDays(d, 1)) if (isCourtDay(d)) days.push(d);
        // Attendance is recorded at the end of each week of service and paid on the next payroll Friday.
        const weeks = [];
        for (const d of days) { const w = weeks.at(-1); if (w && daysBetween(w[0], d) < 7 && weekday(d) > weekday(w.at(-1))) w.push(d); else weeks.push([d]); }
        const pays = [];
        weeks.forEach((w, k) => {
          const last = k === weeks.length - 1;
          const recorded = event(at(w.at(-1), '17:00'), 'venire.attendance.record', { summons_id: sid, days: w, service_complete: last });
          if (recorded) pays.push({ when: at(payday(w.at(-1)), '10:00'), days: w });
          // A payment due before the next recorded week goes first.
          while (pays.length && (last || Date.parse(pays[0].when) < Date.parse(at(weeks[k + 1][weeks[k + 1].length - 1], '17:00')))) {
            const p = pays.shift();
            const owed = p.days.map(day => data.attendance.find(r => r.summons_id === sid && r.date === day).pay_cents).reduce((x, y) => x + y, 0);
            event(p.when, 'venire.payment.issue', { summons_id: sid, payment_id: 'pay-' + String(data.payments.length + 1).padStart(6, '0'), days: p.days, amount_cents: owed });
          }
        });
        if (Date.parse(at(days.at(-1), '17:00')) < Date.parse(clock)) served = days[0];
      }
    }
    // A profile change between summonses, for some jurors.
    if (!plan.current && rng.next() < 0.4) {
      const when = at(addDays(plan.D, rng.int(20, 60)), '12:30');
      if (Date.parse(when) > Date.parse(now)) call(when, 'venire.profile.update', { patch: rng.next() < 0.5 ? { text_opt_out: true } : { mobile_phone: person.phone.slice(0, 10) + String(rng.int(0, 99)).padStart(2, '0') } });
    }
  }
  plugin.validateSeed(ctx(clock), data);
  // Core checks the seed schema on env.load_seed; check it here too.
  if (!seedSchema(data)) throw new Error(accountId + ': the account does not match schemas/seed.schema.json');
  return { file: person.slug + '.json', accountId, personId, name: person.first, county: county.county, clock, kinds, data };
}

// One record per line: small diffs, readable files.
function serialize(data) {
  const lines = ['{'];
  const keys = Object.keys(data);
  keys.forEach((k, i) => {
    const v = data[k], comma = i < keys.length - 1 ? ',' : '';
    if (Array.isArray(v) && v.length) lines.push('  ' + JSON.stringify(k) + ': [\n' + v.map(r => '    ' + JSON.stringify(r)).join(',\n') + '\n  ]' + comma);
    else lines.push('  ' + JSON.stringify(k) + ': ' + JSON.stringify(v) + comma);
  });
  return lines.join('\n') + '\n}\n';
}

function generate() {
  const accounts = Array.from({ length: ACCOUNTS }, (_, i) => build(i));
  const files = {};
  for (const a of accounts) files[a.file] = serialize(a.data);
  files['binding.json'] = JSON.stringify({
    people: accounts.map(a => ({ person_id: a.personId, name: a.name })),
    accounts: accounts.map(a => ({ app_id: 'venire', account_id: a.accountId, owner_person_id: a.personId })), objects: {},
  }, null, 2) + '\n';
  // The public records every account carries, once each: the evidence for the real-data check.
  const courts = new Map();
  for (const a of accounts) for (const c of a.data.courthouses) courts.set(c.id, c);
  files['court-catalog.json'] = serialize({
    note: 'Not a loadable seed. The court records the 40 accounts share, once each: every account carries its own court from this list and the whole holiday calendar. tests/business.test.cjs checks the accounts against it.',
    courthouses: [...courts.values()].sort((x, y) => (x.id < y.id ? -1 : 1)), holidays: accounts[0].data.holidays,
  });
  files['index.json'] = JSON.stringify({
    generator: 'scripts/generate-dataset.cjs', seed: SEED, time_zone: TZ, window: ['2025-01-01', '2026-12-31'],
    accounts: accounts.map(a => ({ seed: 'fixtures/evaluation/' + a.file, account_id: a.accountId, county: a.county, clock: a.clock, summonses: a.kinds, records: plugin.records(a.data).length })),
  }, null, 2) + '\n';
  return files;
}

module.exports = { generate, reportingMessage, prng };

if (require.main === module) {
  const files = generate();
  if (process.argv.includes('--check')) {
    const stale = Object.entries(files).filter(([f, text]) => !fs.existsSync(path.join(OUT, f)) || fs.readFileSync(path.join(OUT, f), 'utf8') !== text).map(([f]) => f);
    const extra = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter(f => !(f in files)) : [];
    console.log(stale.length || extra.length ? 'Out of date: ' + [...stale, ...extra].join(', ') + '. Run `node scripts/generate-dataset.cjs`.' : 'Evaluation dataset is up to date.');
    process.exitCode = stale.length || extra.length ? 1 : 0;
  } else {
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), text);
    const index = JSON.parse(files['index.json']);
    console.log('Wrote ' + index.accounts.length + ' accounts, ' + index.accounts.reduce((s, a) => s + a.records, 0) + ' records, to fixtures/evaluation/.');
  }
}
