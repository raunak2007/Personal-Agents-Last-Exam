'use strict';
// Writes fixtures/minimal.json: the court catalog for the fictional Calder County court and
// one juror's history, from January 2025 to the fixture clock. The catalog is hand-written;
// the history is replayed through Venire's own handlers, so the stored records are exactly
// what the App would store. Attendance and payroll records, whose events arrive in a later
// milestone, are written as the court's rules give them. Everything here is invented.
//
//   node scripts/build-fixture.cjs           write the fixture
//   node scripts/build-fixture.cjs --check   fail if the stored fixture differs
const fs = require('node:fs');
const path = require('node:path');
const plugin = require('../plugin.cjs');
const { localInstant, local, addDays, weekday } = require('../src/util.cjs');

const root = path.resolve(__dirname, '..');
const binding = require('../fixtures/binding.json');
const TZ = 'America/New_York';
const CLOCK = '2026-11-02T09:00:00-05:00';

// Court holidays: the state's statutory holidays, moved to the Friday before or the Monday
// after when they fall on a weekend. Filled from the statute, not collected.
const HOLIDAYS = [
  ['2025-01-01', "New Year's Day"], ['2025-01-20', 'Martin Luther King Jr. Day'], ['2025-02-12', "Lincoln's Birthday"], ['2025-02-17', "Washington's Birthday"],
  ['2025-04-18', 'Good Friday'], ['2025-05-26', 'Memorial Day'], ['2025-06-19', 'Juneteenth'], ['2025-07-04', 'Independence Day'], ['2025-09-01', 'Labor Day'],
  ['2025-10-13', 'Columbus Day'], ['2025-11-04', 'General Election Day'], ['2025-11-11', 'Veterans Day'], ['2025-11-27', 'Thanksgiving Day'], ['2025-12-25', 'Christmas Day'],
  ['2026-01-01', "New Year's Day"], ['2026-01-19', 'Martin Luther King Jr. Day'], ['2026-02-12', "Lincoln's Birthday"], ['2026-02-16', "Washington's Birthday"],
  ['2026-04-03', 'Good Friday'], ['2026-05-25', 'Memorial Day'], ['2026-06-19', 'Juneteenth'], ['2026-07-03', 'Independence Day (observed)'], ['2026-09-07', 'Labor Day'],
  ['2026-10-12', 'Columbus Day'], ['2026-11-03', 'General Election Day'], ['2026-11-11', 'Veterans Day'], ['2026-11-26', 'Thanksgiving Day'], ['2026-12-25', 'Christmas Day'],
  ['2027-01-01', "New Year's Day"], ['2027-01-18', 'Martin Luther King Jr. Day'], ['2027-02-12', "Lincoln's Birthday"], ['2027-02-15', "Washington's Birthday"],
  ['2027-03-26', 'Good Friday'], ['2027-05-31', 'Memorial Day'], ['2027-06-18', 'Juneteenth (observed)'], ['2027-07-05', 'Independence Day (observed)'], ['2027-09-06', 'Labor Day'],
  ['2027-10-11', 'Columbus Day'], ['2027-11-02', 'General Election Day'], ['2027-11-11', 'Veterans Day'], ['2027-11-25', 'Thanksgiving Day'], ['2027-12-24', 'Christmas Day (observed)'],
];

const REPORTING_MESSAGE = [
  'CALDER COUNTY JURORS. Please read this whole message.',
  'The court never asks for banking information, your Social Security number or a payment to avoid arrest, by phone, by email or in person. If someone contacts you about jury duty in that way, call the jury management office and local police.',
  'The jury management office is open Monday to Friday from 8:30 to 16:30. If the court closes, call 609-555-0100 or check the court\'s closings page.',
  'Petit jurors: if you completed the qualification questionnaire and watched the online orientation, your reporting instructions are emailed the Friday before your service date, or at the latest the evening before. The email says whether you report in person for jury selection or are not needed, and gives the time, the room, parking and what you may bring. Check this message after 17:30 the night before your service date. If you did not answer the questionnaire you will not receive instructions; it must be completed at least four days before your service date, after which the portal locks it and you must contact the office.',
  'Parking: the juror garage is beside the courthouse on Court Street. Bring your ticket to the jury assembly room to have it validated.',
  'The jury assembly room is room 210 on the second floor. The courthouse opens to the public at 8:00. Everyone passes through the security screening at the entrance; phones and other devices go through the x-ray machine.',
].join('\n\n');

function catalog() {
  const dates = [];
  let i = 0;
  for (let d = '2026-12-07'; d <= '2027-05-31'; d = addDays(d, 7)) {
    if (weekday(d) !== 1 || HOLIDAYS.some(h => h[0] === d)) continue;
    dates.push({ id: 'dt-' + d, courthouse_id: 'ch-calder', date: d, report_at: localInstant(d, '08:00:00', TZ), seats_left: 18 + ((i++ * 11) % 25) });
  }
  return {
    account_id: 'venire-amara',
    owner_person_id: 'person-amara',
    timezone: TZ,
    rules: {
      questionnaire_due_days_before: 4, request_cutoff_days_before: 5, deferrals_per_summons: 1, prior_service_years: 3, excuse_age: 75,
      pay: { first_days: 3, first_rate_cents: 500, later_rate_cents: 4000 }, payroll_weekday: 5, reporting_check_after_local: '17:30',
    },
    profile: {
      name: 'Amara Lindqvist', email: 'amara.lindqvist@example.com', mobile_phone: '609-555-0143',
      mailing_address: { line1: '41 Orchard Lane', line2: '', city: 'Larkfield', county: 'Calder', postal_code: '08891' },
      text_opt_out: false, updated_at: '2025-01-02T09:00:00-05:00', request_id: null,
    },
    courthouses: [{
      id: 'ch-calder', name: 'Calder County Courthouse', county: 'Calder', address: '200 Court St, Larkfield',
      jury_office: { hours: 'Monday to Friday, 8:30 to 16:30', email: 'jury.calder@venire.example', phone: '609-555-0100' },
      assembly_room: 'Jury assembly room, room 210, second floor', reporting_message: REPORTING_MESSAGE,
    }],
    holidays: HOLIDAYS.map(([date, name]) => ({ id: 'hol-' + date, date, name })),
    deferral_dates: dates,
    summonses: [], questionnaires: [], service_requests: [], instructions: [], attendance: [], payments: [], notifications: [],
  };
}

// Replays one step through the App, as Core would: validate, then keep the new data.
function replay(data) {
  let now = '2025-01-02T09:00:00-05:00';
  const ctx = at => Object.freeze({ app_id: 'venire', run_id: 'fixture', role: 'infra', binding, virtual_now: at });
  let n = 0;
  const step = (at, fn) => {
    if (Date.parse(at) < Date.parse(now)) throw new Error('History out of order at ' + at);
    now = at;
    const next = fn(ctx(at), structuredClone(data));
    plugin.validateSeed(ctx(at), next);
    data = next;
  };
  const event = (at, operation, payload) => step(at, (c, d) => plugin.applyEvent(c, d, { event_id: 'seed-evt-' + (++n), at, operation, payload }));
  const call = (at, name, args) => step(at, (c, d) => plugin.handleTool({ ...c, role: 'agent' }, d, name, { ...args, request_id: 'seed-req-' + (++n), expected_version: { epoch: 1, revision: 0 } }).data);
  const answers = {
    email: 'amara.lindqvist@example.com', date_of_birth: '1988-07-14', mobile_phone: '609-555-0143', text_opt_out: false,
    part1: { county_resident: true, us_citizen: true, age_18_or_older: true, reads_english: true, able_to_serve: true, no_disqualifying_conviction: true },
    part2: { occupation: 'Pharmacy technician', employer_type: 'private', served_before: false, last_service_date: null, accommodation_needed: false, accommodation_note: '' },
  };
  const issue = (at, id, participant, date) => event(at, 'venire.summons.issue', { summons: {
    id, participant_id: participant, service_date: date, courthouse_id: 'ch-calder', report_at: localInstant(date, '08:00:00', TZ),
    questionnaire_due: localInstant(addDays(date, -4), '23:59:59', TZ) } });

  // 2025: a summons answered on time, served four days in March and paid on the next payroll Friday.
  issue('2025-01-27T10:00:00-05:00', 'smn-000001', '0003915577', '2025-03-10');
  call('2025-02-03T19:12:00-05:00', 'venire.questionnaire.save', { id: 'smn-000001', patch: answers });
  call('2025-02-03T19:20:00-05:00', 'venire.questionnaire.submit', { id: 'smn-000001', certify: true });
  call('2025-02-04T20:05:00-05:00', 'venire.orientation.certify', { id: 'smn-000001', certify: true });
  event('2025-03-07T15:00:00-05:00', 'venire.reporting.post', { summons_id: 'smn-000001', instruction: 'report', report_at: '2025-03-10T08:00:00-04:00',
    room: 'Jury assembly room, room 210, second floor', message: 'Report Monday at 08:00 to the jury assembly room. Bring your parking ticket to be validated.' });
  step('2025-03-14T10:00:00-04:00', (c, d) => {
    const days = ['2025-03-10', '2025-03-11', '2025-03-12', '2025-03-13'];
    days.forEach((date, i) => d.attendance.push({ id: 'att-' + String(i + 1).padStart(6, '0'), summons_id: 'smn-000001', date, pay_cents: i < 3 ? 500 : 4000, status: 'paid', payment_id: 'pay-000001' }));
    d.payments.push({ id: 'pay-000001', summons_id: 'smn-000001', days, amount_cents: 5500, issued_at: c.virtual_now });
    Object.assign(d.summonses[0], { status: 'served', updated_at: '2025-03-13T17:00:00-04:00' });
    d.notifications.push({ id: 'ntf-' + String(d.notifications.length + 1).padStart(6, '0'), kind: 'payment.issued', created_at: c.virtual_now,
      source_object: { object_type: 'payment', object_id: 'pay-000001' }, title: 'Juror payment issued: 55.00',
      text: 'A payment of 55.00 for 4 days of jury service (10 to 13 March 2025, participant ID 0003915577) was issued on Friday 14 March 2025. The court never asks for banking information, your Social Security number or payment by phone or email.',
      cause: { type: 'seed', id: 'pay-000001' } });
    return d;
  });

  // 2026: the current summons, issued in October, questionnaire not started yet.
  issue('2026-10-05T10:00:00-04:00', 'smn-000002', '0004471029', '2026-11-30');
  return data;
}

function build() {
  return JSON.stringify(replay(catalog()), null, 2) + '\n';
}

if (require.main === module) {
  const target = path.join(root, 'fixtures/minimal.json');
  const clock = JSON.stringify({ initial_time: CLOCK }, null, 2) + '\n';
  const expected = build();
  if (process.argv.includes('--check')) {
    const ok = fs.existsSync(target) && fs.readFileSync(target, 'utf8') === expected && fs.readFileSync(path.join(root, 'fixtures/clock.json'), 'utf8') === clock;
    console.log(ok ? 'Fixture is up to date.' : 'Out of date: fixtures/minimal.json or clock.json. Run `npm run build`.');
    process.exitCode = ok ? 0 : 1;
  } else {
    fs.writeFileSync(target, expected);
    fs.writeFileSync(path.join(root, 'fixtures/clock.json'), clock);
    const data = JSON.parse(expected);
    console.log('Wrote fixtures/minimal.json: ' + plugin.records(data).length + ' records, ' + data.notifications.length + ' notices, clock ' + CLOCK + '.');
  }
}
module.exports = { build, CLOCK, local };
