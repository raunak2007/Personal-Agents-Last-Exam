'use strict';
// App-only business tests. They need nothing but this package: run `npm test` here.
// Each workflow has a success and its refusals with the state a grader would read,
// following the examples table in the approved proposal (section 2).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const plugin = require('../plugin.cjs');
const { fixture, eventValid } = require('./harness.cjs');

const root = path.resolve(__dirname, '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const at = (date, time) => date + 'T' + time + ':00-05:00'; // November to March: EST
const SMN = 'smn-000002';
const WARNING = 'The court never asks for banking information, your Social Security number or payment by phone or email.';
const ANSWERS = {
  email: 'amara.lindqvist@example.com', date_of_birth: '1988-07-14', mobile_phone: '609-555-0143', text_opt_out: false,
  part1: { county_resident: true, us_citizen: true, age_18_or_older: true, reads_english: true, able_to_serve: true, no_disqualifying_conviction: true },
  part2: { occupation: 'Pharmacy technician', employer_type: 'private', served_before: true, last_service_date: '2025-03-10', accommodation_needed: false, accommodation_note: '' },
};
let eventCount = 0;
const event = (f, when, operation, payload) => f.event({ event_id: 'evt-test-' + (++eventCount), at: when, operation, payload });
const decide = (f, when, id, decision, extra = {}) => event(f, when, 'venire.request.decide', { service_request_id: id, decision, documents_by: null, note: '', ...extra });

function refused(result, status) {
  assert.equal(result.status, status, result.message);
  assert.equal(result.applied, false);
}
function unchanged(f, fn, status) {
  const before = f.data;
  refused(fn(), status);
  assert.deepEqual(f.data, before);
}
function answered(f, answers = ANSWERS) {
  assert.equal(f.call('venire.questionnaire.save', { id: SMN, patch: answers }).status, 'committed');
  assert.equal(f.call('venire.questionnaire.submit', { id: SMN, certify: true }).status, 'committed');
  return f;
}
const ready = () => { const f = answered(fixture()); f.call('venire.orientation.certify', { id: SMN, certify: true }); return f; };
const notices = f => f.call('venire.notifications.list').notifications;
const seats = (f, id) => f.data.deferral_dates.find(d => d.id === id).seats_left;
function defer(f, dateId = 'dt-2027-02-01', extra = {}) {
  const quote = f.call('venire.deferral.preview', { id: SMN, date_id: dateId }).quote;
  return f.call('venire.deferral.confirm', { id: SMN, date_id: dateId, reason: 'employment', quote, ...extra });
}

// ---- package consistency -------------------------------------------------------------------
test('generated contracts, fixture, declarations and handlers agree', () => {
  for (const [file, expected] of Object.entries(require('../scripts/build-contracts.cjs').build())) {
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), expected, file + ' is out of date: run `npm run build`');
  }
  assert.equal(fs.readFileSync(path.join(root, 'fixtures/minimal.json'), 'utf8'), require('../scripts/build-fixture.cjs').build(), 'fixture is out of date');
  const tools = read('tools.json'), manifest = read('app.json'), contribution = read('contribution/contribution.json');
  assert.deepEqual([tools.filter(t => t.read_only).length, tools.filter(t => !t.read_only).length], [16, 8]);
  assert.deepEqual(Object.keys(require('../src/operations.cjs').handlers).sort(), tools.map(t => t.name).sort());
  assert.deepEqual(Object.keys(require('../src/events.cjs').handlers).sort(), [...manifest.event_types].sort());
  assert.deepEqual(contribution.events.accepts.map(e => e.type).sort(), [...manifest.event_types].sort());
  const agent = contribution.interfaces.find(i => i.audience[0] === 'agent');
  assert.deepEqual(agent.operations, tools.map(t => ({ name: t.name, effect: t.read_only ? 'read' : 'write', caller: 'agent' })));
  assert.deepEqual(contribution.messaging.publishes, [{ channel: 'channel.email', schema_id: 'urn:pale:email-message:2', schema_ref: 'schemas/router-message.schema.json',
    status: 'implemented', event_type: 'org.pale.mail.notification.v1', payload_schema_id: 'urn:pale:email-payload:1' }], 'one publish-only Mail channel');
  assert.deepEqual([contribution.messaging.receives, contribution.notification_channels], [[], ['channel.email']]);
  const seed = read('fixtures/minimal.json');
  assert.equal(plugin.records(seed).length, read('contribution/dataset.json').expected_counts.records);
  assert.equal(plugin.records(seed).length, new Set(plugin.objects(seed)).size, 'one object ID per record');
  for (const profile of Object.values(read('fixtures/policies.json'))) for (const name of profile.allow) assert.ok(tools.some(t => t.name === name), name);
  assert.equal(read('fixtures/policies.json').sandbox.allow.length, 24);
  assert.equal(read('schemas/state.schema.json').properties.package_version.const, manifest.version);
  assert.equal(read('package.json').version, manifest.version);
  const named = fs.readdirSync(root, { recursive: true })
    // The declared data sources (and the script that names their domain for the leak scan) say
    // where the facts came from; nothing else in the package names the real court.
    .filter(p => /\.(cjs|json|md)$/.test(p) && !p.startsWith('evidence') && p !== path.join('tests', 'business.test.cjs')
      && p !== path.join('contribution', 'dataset.json') && p !== path.join('scripts', 'label-dataset.cjs'))
    .filter(p => /njcourts|New Jersey Judiciary|Superior Court of New Jersey|lintel/i.test(fs.readFileSync(path.join(root, p), 'utf8')));
  assert.deepEqual(named, [], 'no real court identity and no leftover names');
});

test('the evaluation dataset is current, valid and carries the court catalogue exactly', () => {
  const files = require('../scripts/generate-dataset.cjs').generate();
  for (const [file, text] of Object.entries(files)) assert.equal(fs.readFileSync(path.join(root, 'fixtures/evaluation', file), 'utf8'), text, file + ' is out of date: run `npm run dataset`');
  assert.deepEqual(fs.readdirSync(path.join(root, 'fixtures/evaluation')).sort(), Object.keys(files).sort());
  const labels = require('../scripts/label-dataset.cjs').build();
  assert.equal(fs.readFileSync(path.join(root, 'evidence/data/labels.json'), 'utf8'), labels.labels, 'labels are out of date: run `npm run dataset`');
  const index = read('fixtures/evaluation/index.json'), binding = read('fixtures/evaluation/binding.json'), catalog = read('fixtures/evaluation/court-catalog.json');
  const seedSchema = require('./schema-validator.cjs').compile(read('schemas/seed.schema.json'), path.join(root, 'schemas'));
  const courts = new Map(catalog.courthouses.map(c => [c.id, c]));
  const counties = read('data/counties.json').counties;
  assert.equal(index.accounts.length, 40);
  assert.equal(courts.size, 21);
  assert.deepEqual(catalog.holidays.map(h => h.date), read('data/court-calendar.json').days.map(d => d.date));
  const used = new Set(), participants = new Set();
  for (const entry of index.accounts) {
    const data = read(entry.seed);
    const ctx = Object.freeze({ app_id: 'venire', run_id: 'test', role: 'infra', binding, virtual_now: entry.clock });
    assert.doesNotThrow(() => plugin.validateSeed(ctx, data), entry.seed);
    assert.ok(seedSchema(data), entry.seed + ' matches the seed schema');
    assert.ok(Buffer.byteLength(JSON.stringify({ data })) < 2 * 1024 * 1024, entry.seed + ' fits one env.load_seed request');
    assert.equal(plugin.records(data).length, entry.records);
    // The public records are the catalogue's, unchanged: one court and the whole calendar.
    assert.equal(data.courthouses.length, 1);
    assert.deepEqual(data.courthouses[0], courts.get(data.courthouses[0].id), entry.seed);
    assert.deepEqual(data.holidays, catalog.holidays, entry.seed);
    used.add(data.courthouses[0].id);
    // Nothing happens after the clock, and every payroll date is a Friday that is not a court holiday.
    const clock = Date.parse(entry.clock);
    for (const n of data.notifications) assert.ok(Date.parse(n.created_at) <= clock, n.id);
    for (const p of data.payments) assert.ok(Date.parse(p.issued_at) <= clock, p.id);
    for (const s of data.summonses) {
      assert.ok(!participants.has(s.participant_id), 'participant IDs are unique');
      participants.add(s.participant_id);
      assert.match(s.participant_id, /^\d{3}55501\d{2}$/, 'invented participant IDs stay in the fictional 555-01xx digits');
    }
    // A dangling reference is refused.
    const broken = structuredClone(data);
    if (broken.questionnaires.length) {
      broken.questionnaires[0].summons_id = 'smn-999999';
      assert.throws(() => plugin.validateSeed(ctx, broken), /refers to missing summons smn-999999/);
    }
  }
  assert.equal(used.size, 21, 'every county court serves an account');
  // The fictional courts keep their facts and drop every real identifier.
  for (const c of counties) {
    assert.match(c.phone, /^\d{3}-555-01\d\d$/);
    assert.match(c.email, /@venire\.example$/);
    assert.equal(courts.get(c.id).reporting_message, require('../scripts/generate-dataset.cjs').reportingMessage(c));
  }
});

test('the proposal\'s event examples match the events schema', () => {
  const examples = [
    read('examples/scenario.json'),
    { event_id: 'evt-fill', at: at('2026-11-03', '09:00'), operation: 'venire.date.fill', payload: { date_id: 'dt-2027-02-01', courthouse_id: 'ch-calder', seats_left: 0 } },
    { event_id: 'evt-decide', at: at('2026-11-05', '11:00'), operation: 'venire.request.decide', payload: { service_request_id: 'sr-000001', decision: 'more_info_needed', documents_by: at('2026-11-20', '23:59'), note: 'Send the physician certification.' } },
    { event_id: 'evt-post', at: at('2026-11-27', '15:00'), operation: 'venire.reporting.post', payload: { summons_id: SMN, instruction: 'not_needed', report_at: null, room: null, message: 'Thank you.' } },
  ];
  for (const example of examples) assert.ok(eventValid(example), example.operation);
  assert.ok(!eventValid({ ...examples[1], at: '2026-11-03T09:00' }), 'a time without seconds and offset is rejected');
  assert.ok(!eventValid({ ...examples[1], operation: 'clock.advance' }), 'there is no clock event');
  assert.ok(!eventValid({ ...examples[0], payload: { summons: { ...examples[0].payload.summons, participant_id: '12345' } } }), 'participant IDs have 10 digits');
});

test('history a Task loads is checked for references, court days, deadlines and counts', () => {
  const f = fixture(), ctx = f.context('agent');
  const broken = change => { const data = f.data; change(data); return () => plugin.validateSeed(ctx, data); };
  assert.throws(broken(d => { d.summonses[1].courthouse_id = 'ch-missing'; }), /missing courthouse/);
  assert.throws(broken(d => { d.summonses[1].service_date = d.summonses[1].original_service_date = '2026-11-26'; }), /not a court day/);
  assert.throws(broken(d => { d.summonses[1].questionnaire_due = at('2026-11-27', '23:59'); }), /questionnaire due/);
  assert.throws(broken(d => { d.deferral_dates[0].date = '2026-12-05'; }), /not a court day/);
  assert.throws(broken(d => { d.summonses[1].deferrals_used = 1; }), /deferrals/);
  assert.throws(broken(d => { d.summonses[1].status = 'qualified'; }), /without a submitted questionnaire/);
  assert.throws(broken(d => { d.attendance[3].pay_cents = 500; }), /court rate/);
  assert.throws(broken(d => { d.payments[0].amount_cents = 6000; }), /does not equal/);
  assert.throws(broken(d => { d.payments[0].issued_at = '2025-03-13T10:00:00-04:00'; }), /payroll day/);
  assert.throws(broken(d => { d.notifications[0].source_object.object_id = 'smn-000009'; }), /missing summons/);
  assert.throws(broken(d => { d.questionnaires.push({ ...d.questionnaires[0], id: 'qn-000009' }); }), /two questionnaires/);
  assert.throws(broken(d => { d.holidays.push({ ...d.holidays[0] }); }), /unique/);
  assert.throws(broken(d => { d.timezone = 'Mars/Olympus'; }), error => error.code === 'invalid_seed');
  assert.throws(broken(d => { d.account_id = 'someone-else'; }), /binding/);
});

test('the fixture carries history from January 2025, replayed through Venire\'s own handlers', () => {
  const seed = fixture().data;
  assert.deepEqual(seed.summonses.map(s => [s.id, s.status, s.service_date, s.participant_id]),
    [['smn-000001', 'served', '2025-03-10', '0003915577'], ['smn-000002', 'issued', '2026-11-30', '0004471029']]);
  assert.equal(seed.summonses[1].questionnaire_due, '2026-11-26T23:59:59-05:00');
  assert.deepEqual(seed.attendance.map(a => [a.date, a.pay_cents]), [['2025-03-10', 500], ['2025-03-11', 500], ['2025-03-12', 500], ['2025-03-13', 4000]]);
  assert.deepEqual([seed.payments[0].amount_cents, seed.payments[0].issued_at], [5500, '2025-03-14T10:00:00-04:00']);
  assert.deepEqual(seed.notifications.map(n => n.kind), ['summons.issued', 'questionnaire.received', 'orientation.completed', 'reporting.posted', 'payment.issued', 'summons.issued']);
  assert.ok(seed.notifications.every(n => n.text.endsWith(WARNING)));
  assert.ok(seed.deferral_dates.every(d => d.date > '2026-11-30' && new Date(d.date + 'T12:00:00Z').getUTCDay() === 1));
  assert.ok(!seed.deferral_dates.some(d => d.date === '2027-01-18' || d.date === '2027-02-15' || d.date === '2027-05-31'), 'Monday holidays are not offered');
});

// ---- home ----------------------------------------------------------------------------------
test('home: summonses, deadlines and rules read from the clock and change nothing', () => {
  const f = fixture();
  assert.deepEqual(f.call('venire.summons.list').summonses.map(s => [s.id, s.status]), [[SMN, 'issued'], ['smn-000001', 'served']]);
  const s = f.call('venire.summons.get', { id: SMN }).summons;
  assert.deepEqual(s.deadlines, { questionnaire_due: '2026-11-26T23:59:59-05:00', requests_close: '2026-11-25T23:59:59-05:00', documents_due: '2026-11-25T23:59:59-05:00', reporting_check_after: '2026-11-29T17:30:00-05:00' });
  assert.deepEqual([s.questionnaire_status, s.orientation_status, s.deferrals_remaining, s.open_request_id, s.reporting_status, s.courthouse.name],
    ['not_started', 'not_completed', 1, null, 'not_posted', 'Calder County Courthouse']);
  const p = f.call('venire.policies.get');
  assert.equal(p.excuse_reasons.length, 12);
  assert.equal(p.deferral_reasons.length, 7);
  assert.deepEqual(p.excuse_reasons.find(r => r.reason === 'specialized_healthcare').documents_required, 2);
  assert.deepEqual(p.rules.pay, { first_days: 3, first_rate_cents: 500, later_rate_cents: 4000 });
  refused(f.call('venire.summons.get', { id: 'smn-000404' }), 'not_found');
  refused(f.call('venire.summons.get', {}), 'invalid_arguments');
  // Past the due time with nothing submitted the summons reads overdue; nothing is stored.
  f.advance('2026-11-27T00:00:00-05:00');
  const before = f.data;
  assert.equal(f.call('venire.summons.get', { id: SMN }).summons.status, 'overdue');
  assert.equal(f.call('venire.questionnaire.get', { id: SMN }).questionnaire.status, 'locked');
  assert.deepEqual(f.data, before);
});

// ---- workflow 1: questionnaire -------------------------------------------------------------
test('questionnaire: save, then certify and submit once; the summons is qualified and a notice is added', () => {
  const f = fixture();
  const blank = f.call('venire.questionnaire.get', { id: SMN }).questionnaire;
  assert.deepEqual([blank.status, blank.revision, blank.missing.length], ['not_started', 0, 13]);
  unchanged(f, () => f.call('venire.questionnaire.submit', { id: SMN, certify: true }), 'incomplete_questionnaire');
  const partial = f.call('venire.questionnaire.save', { id: SMN, patch: { email: ANSWERS.email, part1: { us_citizen: true } } });
  assert.equal(partial.status, 'committed');
  assert.deepEqual([partial.questionnaire.status, partial.questionnaire.missing.includes('part1.us_citizen'), partial.questionnaire.missing.includes('email')], ['draft', false, false]);
  unchanged(f, () => f.call('venire.questionnaire.submit', { id: SMN, certify: true }), 'incomplete_questionnaire');
  f.call('venire.questionnaire.save', { id: SMN, patch: ANSWERS });
  unchanged(f, () => f.call('venire.questionnaire.submit', { id: SMN, certify: false }), 'certification_required');
  const count = notices(f).length;
  const done = f.call('venire.questionnaire.submit', { id: SMN, certify: true });
  assert.deepEqual([done.questionnaire.status, done.summons.status, done.questionnaire.certified_at], ['submitted', 'qualified', f.now]);
  const added = notices(f).slice(count);
  assert.deepEqual(added.map(n => [n.kind, n.source_object.object_id]), [['questionnaire.received', SMN]]);
  assert.match(added[0].text, /0004471029/);
  unchanged(f, () => f.call('venire.questionnaire.submit', { id: SMN, certify: true }), 'already_submitted');
  // A later save before the due time stores a new revision; clearing a required answer is refused.
  const again = f.call('venire.questionnaire.save', { id: SMN, patch: { part2: { accommodation_needed: true, accommodation_note: 'Ground-floor seating' } } });
  assert.deepEqual([again.questionnaire.status, again.questionnaire.revision], ['submitted', 2]);
  unchanged(f, () => f.call('venire.questionnaire.save', { id: SMN, patch: { email: null } }), 'incomplete_questionnaire');
  unchanged(f, () => f.call('venire.questionnaire.save', { id: SMN, patch: { part2: { pets: 'cat' } } }), 'invalid_arguments');
});

test('questionnaire: a part 1 "no" disqualifies; after the due time it is locked', () => {
  const f = answered(fixture(), { ...ANSWERS, part1: { ...ANSWERS.part1, county_resident: false } });
  assert.equal(f.call('venire.summons.get', { id: SMN }).summons.status, 'disqualified');
  assert.match(notices(f).at(-1).text, /not qualified to serve/);
  unchanged(f, () => f.call('venire.orientation.certify', { id: SMN, certify: true }), 'invalid_state');
  unchanged(f, () => f.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] }), 'invalid_state');
  const late = fixture();
  late.call('venire.questionnaire.save', { id: SMN, patch: ANSWERS });
  late.advance('2026-11-26T23:59:59-05:00');
  assert.equal(late.call('venire.questionnaire.get', { id: SMN }).questionnaire.status, 'draft', 'still open at the due second');
  late.advance('2026-11-27T00:00:00-05:00');
  unchanged(late, () => late.call('venire.questionnaire.save', { id: SMN, patch: { mobile_phone: '609-555-0199' } }), 'questionnaire_locked');
  unchanged(late, () => late.call('venire.questionnaire.submit', { id: SMN, certify: true }), 'questionnaire_locked');
  assert.equal(late.call('venire.summons.get', { id: SMN }).summons.status, 'overdue');
});

// ---- workflow 2: orientation ---------------------------------------------------------------
test('orientation: only after the questionnaire, certified once', () => {
  const f = fixture();
  unchanged(f, () => f.call('venire.orientation.certify', { id: SMN, certify: true }), 'questionnaire_required');
  assert.match(f.call('venire.orientation.get', { id: SMN }).orientation.warning, /orientation video/);
  answered(f);
  unchanged(f, () => f.call('venire.orientation.certify', { id: SMN, certify: false }), 'certification_required');
  const done = f.call('venire.orientation.certify', { id: SMN, certify: true });
  assert.deepEqual([done.orientation.status, done.orientation.certified_at, done.orientation.warning], ['completed', f.now, null]);
  assert.equal(notices(f).at(-1).kind, 'orientation.completed');
  unchanged(f, () => f.call('venire.orientation.certify', { id: SMN, certify: true }), 'already_completed');
});

// ---- workflow 3: excuse --------------------------------------------------------------------
test('excuse: documents the reason needs, one open request, the court decides by event', () => {
  const f = fixture();
  unchanged(f, () => f.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] }), 'questionnaire_required');
  answered(f);
  unchanged(f, () => f.call('venire.excuse.submit', { id: SMN, reason: 'medical' }), 'missing_documents');
  unchanged(f, () => f.call('venire.excuse.submit', { id: SMN, reason: 'specialized_healthcare', documents: [{ name: 'License' }] }), 'missing_documents');
  unchanged(f, () => f.call('venire.excuse.submit', { id: SMN, reason: 'age_over_75' }), 'not_eligible');
  const doc = { name: 'Physician certification', file_id: 'file-0042', version: 3, sha256: 'a'.repeat(64) };
  const sent = f.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [doc], notes: 'Knee surgery scheduled for November 24.' });
  assert.deepEqual([sent.id, sent.request.status, sent.request.documents[0].file_id, sent.summons.open_request_id], ['sr-000001', 'submitted', 'file-0042', 'sr-000001']);
  const received = notices(f).at(-1);
  assert.equal(received.kind, 'request.received');
  assert.doesNotMatch(received.text, /Knee|Physician|medical/i, 'a notice never repeats the reason, notes or documents');
  unchanged(f, () => defer(f), 'request_pending');
  unchanged(f, () => f.call('venire.service_requests.add_documents', { id: 'sr-000001', documents: [doc] }), 'invalid_state');
  // More information, then documents, then granted.
  assert.equal(decide(f, at('2026-11-05', '11:00'), 'sr-000001', 'more_info_needed', { documents_by: '2026-11-20T23:59:59-05:00', note: 'Send page two.' }).status, 'committed');
  assert.match(notices(f).at(-1).text, /more documents.*by 23:59 on Friday 20 November 2026/);
  const added = f.call('venire.service_requests.add_documents', { id: 'sr-000001', documents: [{ name: 'Certification page two' }] });
  assert.deepEqual([added.request.status, added.request.documents.length], ['submitted', 2]);
  assert.equal(decide(f, at('2026-11-10', '09:00'), 'sr-000001', 'granted').status, 'committed');
  const s = f.call('venire.summons.get', { id: SMN }).summons;
  assert.deepEqual([s.status, s.open_request_id], ['excused', null]);
  assert.equal(f.data.summonses[1].sequence, 1);
  assert.equal(notices(f).at(-1).title, 'Excused from jury service');
  refused(decide(f, at('2026-11-10', '10:00'), 'sr-000001', 'denied'), 'invalid_event');
  unchanged(f, () => f.call('venire.service_requests.withdraw', { id: 'sr-000001' }), 'invalid_state');
  assert.deepEqual(f.call('venire.service_requests.list', { summons_id: SMN }).requests.map(r => [r.id, r.status, r.decided_by]), [['sr-000001', 'granted', 'court']]);
});

test('excuse: prior service in this court within three years is granted at once from records', () => {
  const f = answered(fixture());
  const count = notices(f).length;
  const sent = f.call('venire.excuse.submit', { id: SMN, reason: 'prior_service' });
  assert.deepEqual([sent.request.status, sent.request.decided_by, sent.summons.status], ['granted', 'records', 'excused']);
  assert.deepEqual(notices(f).slice(count).map(n => n.kind), ['request.decided']);
  // Without attendance on record it waits for the court like any request.
  const g = fixture(), seed = g.data;
  seed.attendance = []; seed.payments = []; seed.notifications = seed.notifications.filter(n => n.kind !== 'payment.issued');
  const h = answered(fixture({ seed }));
  assert.equal(h.call('venire.excuse.submit', { id: SMN, reason: 'prior_service' }).request.status, 'submitted');
});

test('excuse: age 75 or older on the service date, from the questionnaire', () => {
  const f = answered(fixture(), { ...ANSWERS, date_of_birth: '1951-11-30' });
  assert.equal(f.call('venire.excuse.submit', { id: SMN, reason: 'age_over_75' }).request.status, 'submitted');
  const g = answered(fixture(), { ...ANSWERS, date_of_birth: '1951-12-01' });
  unchanged(g, () => g.call('venire.excuse.submit', { id: SMN, reason: 'age_over_75' }), 'not_eligible');
});

test('requests close on the fifth day before service; documents not sent in time deny the request', () => {
  const f = answered(fixture());
  f.advance('2026-11-26T00:00:00-05:00');
  unchanged(f, () => f.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] }), 'deadline_passed');
  unchanged(f, () => defer(f), 'deadline_passed');

  const g = answered(fixture());
  g.call('venire.excuse.submit', { id: SMN, reason: 'financial_hardship', documents: [{ name: 'Hardship certification' }] });
  decide(g, at('2026-11-05', '11:00'), 'sr-000001', 'more_info_needed', { documents_by: '2026-11-20T23:59:59-05:00', note: 'Add the employer pay letter.' });
  g.advance('2026-11-21T08:00:00-05:00');
  const before = g.data;
  const view = g.call('venire.service_requests.get', { id: 'sr-000001' }).request;
  assert.deepEqual([view.status, view.decided_by, view.decided_at], ['denied', 'deadline', '2026-11-20T23:59:59-05:00'], 'reads denied before anything is stored');
  assert.equal(g.call('venire.summons.get', { id: SMN }).summons.open_request_id, null);
  assert.deepEqual(g.data, before);
  refused(g.call('venire.service_requests.add_documents', { id: 'sr-000001', documents: [{ name: 'Pay letter' }] }), 'deadline_passed');
  // The next write stores the denial with the time it fell due and one notice, once.
  const count = notices(g).length;
  g.call('venire.orientation.certify', { id: SMN, certify: true });
  const stored = g.data.service_requests[0];
  assert.deepEqual([stored.status, stored.decided_by, stored.decided_at], ['denied', 'deadline', '2026-11-20T23:59:59-05:00']);
  const added = notices(g).slice(count);
  assert.deepEqual(added.map(n => [n.kind, n.created_at]), [['request.decided', '2026-11-20T23:59:59-05:00'], ['orientation.completed', '2026-11-21T08:00:00-05:00']]);
  assert.match(added[0].text, /did not arrive in time/);
  refused(g.call('venire.service_requests.add_documents', { id: 'sr-000001', documents: [{ name: 'Pay letter' }] }), 'deadline_passed');
  // A documents_by later than the cutoff is capped at the cutoff.
  const h = answered(fixture());
  h.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] });
  decide(h, at('2026-11-05', '11:00'), 'sr-000001', 'more_info_needed', { documents_by: '2026-11-28T12:00:00-05:00', note: '' });
  h.advance('2026-11-26T00:00:00-05:00');
  assert.equal(h.call('venire.service_requests.get', { id: 'sr-000001' }).request.decided_at, '2026-11-25T23:59:59-05:00');
});

// ---- workflow 4: deferral ------------------------------------------------------------------
test('deferral: options, quote, confirm holds a seat and uses the one deferral; granted moves the summons', () => {
  const f = answered(fixture());
  const options = f.call('venire.deferral.options', { id: SMN });
  assert.deepEqual([options.deferrals_remaining, options.options[0].date, options.options[0].month], [1, '2026-12-07', '2026-12']);
  assert.ok(options.options.every(o => o.seats_left > 0 && o.date > '2026-11-30'));
  const seatsBefore = seats(f, 'dt-2027-02-01');
  const quote = f.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2027-02-01' }).quote;
  assert.deepEqual([quote.service_date, quote.report_at, quote.deferrals_remaining, quote.requests_close], ['2027-02-01', '2027-02-01T08:00:00-05:00', 1, '2026-11-25T23:59:59-05:00']);
  const done = f.call('venire.deferral.confirm', { id: SMN, date_id: 'dt-2027-02-01', reason: 'out_of_area_trip', notes: 'Family trip, tickets booked.', quote });
  assert.deepEqual([done.request.status, done.request.deferral_date, done.summons.deferrals_remaining, done.summons.service_date], ['submitted', '2027-02-01', 0, '2026-11-30']);
  assert.equal(seats(f, 'dt-2027-02-01'), seatsBefore - 1);
  assert.match(notices(f).at(-1).text, /your service date of Monday 30 November 2026 at 08:00/, 'the old date stands until the court decides');
  decide(f, at('2026-11-06', '10:00'), 'sr-000001', 'granted');
  const s = f.call('venire.summons.get', { id: SMN }).summons;
  assert.deepEqual([s.status, s.service_date, s.report_at, s.original_service_date], ['deferred', '2027-02-01', '2027-02-01T08:00:00-05:00', '2026-11-30']);
  assert.equal(f.data.summonses[1].sequence, 1);
  assert.equal(s.deadlines.requests_close, '2027-01-27T23:59:59-05:00');
  assert.equal(s.deadlines.questionnaire_due, '2026-11-26T23:59:59-05:00', 'the questionnaire was already answered for this summons');
  assert.match(notices(f).at(-1).text, /new service date is Monday 1 February 2027 at 08:00/);
  unchanged(f, () => defer(f, 'dt-2027-03-01'), 'deferral_limit');
  // An excuse is still possible on the deferred summons.
  assert.equal(f.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] }).request.status, 'submitted');
});

test('deferral: a date can fill or change between quote and confirm', () => {
  const f = answered(fixture());
  const quote = f.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2027-02-08' }).quote;
  event(f, at('2026-11-02', '09:05'), 'venire.date.fill', { date_id: 'dt-2027-02-08', courthouse_id: 'ch-calder', seats_left: 0 });
  unchanged(f, () => f.call('venire.deferral.confirm', { id: SMN, date_id: 'dt-2027-02-08', reason: 'employment', quote }), 'date_full');
  assert.ok(!f.call('venire.deferral.options', { id: SMN }).options.some(o => o.date_id === 'dt-2027-02-08'), 'a full date is not offered');
  unchanged(f, () => f.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2027-02-08' }), 'date_full');
  event(f, at('2026-11-02', '09:06'), 'venire.date.fill', { date_id: 'dt-2027-02-08', courthouse_id: 'ch-calder', seats_left: 4 });
  unchanged(f, () => f.call('venire.deferral.confirm', { id: SMN, date_id: 'dt-2027-02-08', reason: 'employment', quote }), 'quote_changed');
  const other = f.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2027-03-01' }).quote;
  unchanged(f, () => f.call('venire.deferral.confirm', { id: SMN, date_id: 'dt-2027-02-08', reason: 'employment', quote: other }), 'quote_changed');
  unchanged(f, () => f.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2099-01-01' }), 'not_found');
  refused(event(f, at('2026-11-02', '09:07'), 'venire.date.fill', { date_id: 'dt-2027-02-08', courthouse_id: 'ch-elsewhere', seats_left: 2 }), 'invalid_event');
  // A date not after the current service date is not offered.
  const g = answered(fixture());
  defer(g, 'dt-2027-02-01');
  decide(g, at('2026-11-06', '10:00'), 'sr-000001', 'granted');
  unchanged(g, () => g.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2027-01-04' }), 'not_available');
});

test('deferral: denied or withdrawn releases the seat but still uses the deferral', () => {
  const f = answered(fixture());
  const start = seats(f, 'dt-2027-02-01');
  defer(f);
  decide(f, at('2026-11-06', '10:00'), 'sr-000001', 'denied', { note: 'Staffing conflicts are not a reason this term.' });
  assert.equal(seats(f, 'dt-2027-02-01'), start);
  const s = f.call('venire.summons.get', { id: SMN }).summons;
  assert.deepEqual([s.status, s.service_date, s.deferrals_remaining], ['qualified', '2026-11-30', 0]);
  assert.match(notices(f).at(-1).text, /was denied\. You must report on Monday 30 November 2026.*Note from the court: Staffing conflicts/);
  unchanged(f, () => defer(f, 'dt-2027-03-01'), 'deferral_limit');

  const g = answered(fixture());
  defer(g);
  const w = g.call('venire.service_requests.withdraw', { id: 'sr-000001' });
  assert.equal(w.request.status, 'withdrawn');
  assert.equal(seats(g, 'dt-2027-02-01'), start);
  unchanged(g, () => defer(g, 'dt-2027-03-01'), 'deferral_limit');
  unchanged(g, () => g.call('venire.service_requests.withdraw', { id: 'sr-000001' }), 'invalid_state');
  assert.equal(g.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] }).request.status, 'submitted', 'an excuse is still possible');
});

// ---- workflow 5: reporting -----------------------------------------------------------------
test('reporting: not posted, withheld without orientation, posted with a notice, or not needed', () => {
  const f = answered(fixture());
  const none = f.call('venire.status.get', { id: SMN }).instruction;
  assert.deepEqual([none.status, none.instruction], ['not_posted', null]);
  assert.match(none.explanation, /after 17:30 on Sunday 29 November 2026/);
  const msg = f.call('venire.reporting.message', { id: 'ch-calder' });
  assert.equal(msg.check_after_local, '17:30');
  assert.match(msg.message, /never asks for banking information/);
  refused(f.call('venire.reporting.message', { id: 'ch-elsewhere' }), 'not_found');
  // Orientation not done: withheld, no notice.
  const count = notices(f).length;
  const post = { summons_id: SMN, instruction: 'report', report_at: at('2026-11-30', '08:30'), room: 'Jury assembly room, room 210, second floor', message: 'Bring your parking ticket.' };
  assert.equal(event(f, at('2026-11-27', '15:00'), 'venire.reporting.post', post).status, 'committed');
  assert.equal(f.call('venire.status.get', { id: SMN }).instruction.status, 'withheld');
  assert.equal(notices(f).length, count);
  // Both done: posted, the summons takes the new time, one notice.
  const g = ready();
  event(g, at('2026-11-27', '15:00'), 'venire.reporting.post', post);
  const shown = g.call('venire.status.get', { id: SMN });
  assert.deepEqual([shown.instruction.status, shown.instruction.room, shown.report_at], ['posted', post.room, post.report_at]);
  assert.deepEqual(notices(g).at(-1).title, 'Reporting instructions: report Mon 30 Nov 2026 at 08:30');
  refused(event(g, at('2026-11-28', '15:00'), 'venire.reporting.post', { ...post, report_at: at('2026-12-01', '08:00') }), 'invalid_event');
  refused(event(g, at('2026-11-28', '15:00'), 'venire.reporting.post', { ...post, room: null }), 'invalid_event');
  // Not needed: released, no further requests.
  const h = ready();
  event(h, at('2026-11-27', '15:00'), 'venire.reporting.post', { summons_id: SMN, instruction: 'not_needed', report_at: null, room: null, message: 'Thank you for your readiness to serve.' });
  assert.equal(h.call('venire.summons.get', { id: SMN }).summons.status, 'released');
  assert.match(notices(h).at(-1).text, /not needed/);
  unchanged(h, () => h.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'x' }] }), 'invalid_state');
});

// ---- court events --------------------------------------------------------------------------
test('events: a new summons is issued with a notice; events that do not fit are rejected and change nothing', () => {
  const f = fixture();
  const summons = { id: 'smn-000003', participant_id: '0004471077', service_date: '2027-01-04', courthouse_id: 'ch-calder', report_at: at('2027-01-04', '08:00'), questionnaire_due: '2026-12-31T23:59:59-05:00' };
  const before = f.data;
  refused(event(f, at('2026-11-02', '10:00'), 'venire.summons.issue', { summons: { ...summons, service_date: '2027-01-18', report_at: at('2027-01-18', '08:00'), questionnaire_due: '2027-01-14T23:59:59-05:00' } }), 'invalid_event');
  refused(event(f, at('2026-11-02', '10:00'), 'venire.summons.issue', { summons: { ...summons, questionnaire_due: '2027-01-01T23:59:59-05:00' } }), 'invalid_event');
  refused(event(f, at('2026-11-02', '10:00'), 'venire.summons.issue', { summons: { ...summons, id: SMN } }), 'invalid_event');
  refused(event(f, at('2026-11-02', '10:00'), 'venire.request.decide', { service_request_id: 'sr-000404', decision: 'granted', documents_by: null, note: '' }), 'invalid_event');
  assert.deepEqual(f.data, before);
  assert.equal(event(f, at('2026-11-02', '10:00'), 'venire.summons.issue', { summons }).status, 'committed');
  const n = notices(f).at(-1);
  assert.deepEqual([n.kind, n.title], ['summons.issued', 'Jury summons: report Mon 4 Jan 2027 at 08:00']);
  assert.match(n.text, /by 23:59 on Thursday 31 December 2026/);
  assert.equal(f.call('venire.summons.list').summonses[0].id, 'smn-000003');
  // More information needs a later due time; a decision does not carry one.
  const g = answered(fixture());
  g.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] });
  refused(decide(g, at('2026-11-05', '11:00'), 'sr-000001', 'more_info_needed'), 'invalid_event');
  refused(decide(g, at('2026-11-05', '11:00'), 'sr-000001', 'granted', { documents_by: at('2026-11-20', '12:00') }), 'invalid_event');
});

test('every notice ends with the court\'s warning and every write adds at most the notices it names', () => {
  const f = ready();
  defer(f);
  decide(f, at('2026-11-06', '10:00'), 'sr-000001', 'granted');
  event(f, at('2027-01-29', '15:00'), 'venire.reporting.post', { summons_id: SMN, instruction: 'report', report_at: at('2027-02-01', '08:00'), room: 'Room 210', message: 'Bring ID.' });
  const all = notices(f);
  assert.ok(all.every(n => n.text.endsWith(WARNING)));
  assert.deepEqual(all.slice(6).map(n => n.kind), ['questionnaire.received', 'orientation.completed', 'request.received', 'request.decided', 'reporting.posted']);
  assert.deepEqual(f.data.notifications.slice(6).map(n => n.cause.type), ['request', 'request', 'request', 'event', 'event']);
});

test('the scenario policy limits questionnaire saves to the current summons and part 2', () => {
  const policy = read('fixtures/policies.json').scenario;
  assert.deepEqual(policy.constraints['venire.questionnaire.save'], { ids: [SMN], fields: ['part2'] });
  assert.ok(!policy.allow.includes('venire.deferral.confirm'));
});

// ---- workflow 6: service and payment history ----------------------------------------------
const report = (f, when = at('2026-11-27', '15:00')) => event(f, when, 'venire.reporting.post',
  { summons_id: SMN, instruction: 'report', report_at: at('2026-11-30', '08:00'), room: 'Jury assembly room, room 210, second floor', message: 'Report Monday at 08:00.' });
const attend = (f, when, days, complete = false) => event(f, when, 'venire.attendance.record', { summons_id: SMN, days, service_complete: complete });
const pay = (f, when, days, amount, id = 'pay-000002') => event(f, when, 'venire.payment.issue', { summons_id: SMN, payment_id: id, days, amount_cents: amount });

test('history: the 2025 service shows four paid days, 55.00, and the service history in order', () => {
  const f = fixture();
  const h = f.call('venire.history.get', { summons_id: 'smn-000001' });
  assert.deepEqual(h.attendance.map(a => [a.date, a.pay_cents, a.status, a.paid_on]), [
    ['2025-03-10', 500, 'paid', '2025-03-14'], ['2025-03-11', 500, 'paid', '2025-03-14'], ['2025-03-12', 500, 'paid', '2025-03-14'], ['2025-03-13', 4000, 'paid', '2025-03-14']]);
  assert.deepEqual(h.totals, { paid_cents: 5500, due_cents: 0 });
  assert.deepEqual(h.payments.map(p => [p.id, p.amount_cents, p.issued_at]), [['pay-000001', 5500, '2025-03-14T10:00:00-04:00']]);
  assert.deepEqual(h.service_history.map(e => e.kind), ['summons_issued', 'questionnaire_submitted', 'orientation_completed', 'reporting_instruction',
    'attended', 'attended', 'attended', 'attended', 'payment_issued']);
  assert.equal(f.call('venire.history.get').service_history.at(-1).summons_id, SMN, 'without a filter every summons is included');
  refused(f.call('venire.history.get', { summons_id: 'smn-000009' }), 'not_found');
});

test('attendance letter: the days attended at the courthouse; none for a summons with no attendance', () => {
  const f = fixture();
  const { letter } = f.call('venire.attendance.letter', { id: 'smn-000001' });
  assert.deepEqual([letter.days, letter.issued_on, letter.name], [['2025-03-10', '2025-03-11', '2025-03-12', '2025-03-13'], '2026-11-02', 'Amara Lindqvist']);
  assert.match(letter.text, /attended jury service at the Calder County Courthouse, 200 Court St, Larkfield, on 4 days: Monday 10 March 2025; .*Thursday 13 March 2025\./);
  refused(f.call('venire.attendance.letter', { id: SMN }), 'no_attendance');
  refused(f.call('venire.attendance.letter', { id: 'smn-000009' }), 'not_found');
});

test('attendance and payroll: days in order after a report instruction, paid on a Friday for exactly the pay due', () => {
  const f = ready();
  // No attendance before the court told the juror to report.
  unchanged(f, () => attend(f, at('2026-11-30', '17:00'), ['2026-11-30']), 'invalid_event');
  report(f);
  unchanged(f, () => attend(f, at('2026-11-30', '17:00'), ['2026-11-30', '2026-12-01']), 'invalid_event'); // a day that has not happened
  unchanged(f, () => attend(f, at('2026-11-30', '17:00'), ['2026-11-27']), 'invalid_event'); // before the service date
  assert.equal(attend(f, at('2026-12-03', '17:00'), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']).status, 'committed');
  unchanged(f, () => attend(f, at('2026-12-03', '17:30'), ['2026-12-02']), 'invalid_event'); // already recorded
  assert.deepEqual(f.call('venire.history.get', { summons_id: SMN }).totals, { paid_cents: 0, due_cents: 5500 });
  const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];
  unchanged(f, () => pay(f, at('2026-12-03', '18:00'), days, 5500), 'invalid_event'); // Thursday
  unchanged(f, () => pay(f, at('2026-12-04', '10:00'), days, 6000), 'invalid_event'); // wrong amount
  unchanged(f, () => pay(f, at('2026-12-04', '10:00'), [...days, '2026-12-07'], 9500), 'invalid_event'); // a day not attended
  unchanged(f, () => pay(f, at('2026-12-04', '10:00'), days, 5500, 'pay-000001'), 'invalid_event'); // ID taken
  assert.equal(pay(f, at('2026-12-04', '10:00'), days, 5500).status, 'committed');
  const note = notices(f).at(-1);
  assert.deepEqual([note.kind, note.title, note.source_object], ['payment.issued', 'Juror payment issued: 55.00', { object_type: 'payment', object_id: 'pay-000002' }]);
  assert.match(note.text, /for 4 days of jury service from Monday 30 November 2026 to Thursday 3 December 2026 \(participant ID 0004471029\) was issued on Friday 4 December 2026\./);
  unchanged(f, () => pay(f, at('2026-12-11', '10:00'), days, 5500, 'pay-000003'), 'invalid_event'); // already paid
  // A fifth day in the next week is paid at the later rate; Christmas Day is not a payroll Friday.
  assert.equal(attend(f, at('2026-12-07', '17:00'), ['2026-12-07'], true).status, 'committed');
  assert.equal(f.call('venire.summons.get', { id: SMN }).summons.status, 'served');
  assert.equal(f.data.attendance.at(-1).pay_cents, 4000);
  unchanged(f, () => pay(f, at('2026-12-25', '10:00'), ['2026-12-07'], 4000, 'pay-000003'), 'invalid_event');
  assert.equal(pay(f, at('2026-12-11', '10:00'), ['2026-12-07'], 4000, 'pay-000003').status, 'committed');
  assert.deepEqual(f.call('venire.history.get', { summons_id: SMN }).totals, { paid_cents: 9500, due_cents: 0 });
  unchanged(f, () => attend(f, at('2026-12-08', '17:00'), ['2026-12-08']), 'invalid_event'); // service is complete
  assert.equal(f.call('venire.attendance.letter', { id: SMN }).letter.days.length, 5);
});

// ---- workflow 7: profile ---------------------------------------------------------------------
test('profile: update email, address in the county and text opt-out; the name and other counties are refused', () => {
  const f = fixture();
  assert.equal(f.call('venire.profile.get').profile.name, 'Amara Lindqvist');
  const moved = { line1: '9 Mill Road', line2: 'Apt 2', city: 'Ashby', county: 'Calder', postal_code: '08893' };
  const out = f.call('venire.profile.update', { patch: { email: 'amara.l@example.com', mailing_address: moved, text_opt_out: true }, request_id: 'profile-1' });
  assert.equal(out.status, 'committed');
  assert.deepEqual([out.profile.email, out.profile.mailing_address, out.profile.text_opt_out, out.profile.request_id, out.profile.updated_at],
    ['amara.l@example.com', moved, true, 'profile-1', '2026-11-02T09:00:00-05:00']);
  const note = notices(f).at(-1);
  assert.deepEqual([note.kind, note.source_object], ['profile.updated', { object_type: 'profile', object_id: 'venire-amara' }]);
  assert.match(note.text, /^Your email address, mailing address and text-message preference were updated/);
  unchanged(f, () => f.call('venire.profile.update', { patch: { name: 'Amara Lind' } }), 'name_change_by_office');
  unchanged(f, () => f.call('venire.profile.update', { patch: { mailing_address: { ...moved, county: 'Harlow' } } }), 'outside_jurisdiction');
  unchanged(f, () => f.call('venire.profile.update', { patch: {} }), 'invalid_arguments');
});

// ---- workflow 8: the calendar export -------------------------------------------------------------
const icsLines = f => f.call('venire.summons.export_ics', { id: SMN }).ics.trim().split('\r\n');
test('export: one UTC VEVENT whose SEQUENCE follows the deferral, matching the proposal\'s example', () => {
  const f = answered(fixture());
  const before = f.call('venire.summons.export_ics', { id: SMN });
  assert.deepEqual([before.uid, before.sequence, before.event_status], ['smn-000002@venire.pale.example', 0, 'CONFIRMED']);
  assert.ok(icsLines(f).includes('DTSTART:20261130T130000Z') && icsLines(f).includes('DTEND:20261130T220000Z'));
  defer(f);
  decide(f, at('2026-11-04', '10:00'), 'sr-000001', 'granted');
  assert.deepEqual(icsLines(f), ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PALE//Venire//EN', 'BEGIN:VEVENT', 'UID:smn-000002@venire.pale.example',
    'DTSTAMP:20261104T150000Z', 'DTSTART:20270201T130000Z', 'DTEND:20270201T220000Z', 'SUMMARY:Jury service: Calder County Courthouse',
    'LOCATION:200 Court St\\, Larkfield', 'SEQUENCE:1', 'STATUS:CONFIRMED', 'END:VEVENT', 'END:VCALENDAR']);
  // The proposal's example is the same text (checked when the package sits in its repository).
  const proposalFile = path.join(root, '../../proposals/environment/juror-portal.md');
  if (fs.existsSync(proposalFile)) {
    const proposal = fs.readFileSync(proposalFile, 'utf8');
    const block = proposal.slice(proposal.indexOf('BEGIN:VCALENDAR'), proposal.indexOf('END:VCALENDAR') + 'END:VCALENDAR'.length).split('\n').map(l => l.trim());
    assert.deepEqual(icsLines(f), block);
  }
  refused(f.call('venire.summons.export_ics', { id: 'smn-000009' }), 'not_found');
});

test('export: an excused, disqualified or released summons exports as cancelled with a higher SEQUENCE', () => {
  const excused = answered(fixture());
  excused.call('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] });
  decide(excused, at('2026-11-05', '11:00'), 'sr-000001', 'granted');
  assert.deepEqual(['SEQUENCE:1', 'STATUS:CANCELLED'], icsLines(excused).slice(10, 12));
  const no = answered(fixture(), { ...ANSWERS, part1: { ...ANSWERS.part1, county_resident: false } });
  assert.deepEqual(['SEQUENCE:1', 'STATUS:CANCELLED'], icsLines(no).slice(10, 12));
  // Correcting the answer before the due time qualifies the juror again and confirms the event again.
  no.call('venire.questionnaire.save', { id: SMN, patch: { part1: { county_resident: true } } });
  assert.deepEqual(['SEQUENCE:2', 'STATUS:CONFIRMED'], icsLines(no).slice(10, 12));
  const released = ready();
  event(released, at('2026-11-27', '15:00'), 'venire.reporting.post', { summons_id: SMN, instruction: 'not_needed', report_at: null, room: null, message: 'Thank you.' });
  assert.deepEqual(['SEQUENCE:1', 'STATUS:CANCELLED'], icsLines(released).slice(10, 12));
  // A report time that moves raises SEQUENCE too.
  const later = ready();
  event(later, at('2026-11-27', '15:00'), 'venire.reporting.post', { summons_id: SMN, instruction: 'report', report_at: at('2026-11-30', '09:30'), room: 'Room 210', message: 'Report at 09:30.' });
  assert.deepEqual(['DTSTART:20261130T143000Z', 'SEQUENCE:1'], [icsLines(later)[6], icsLines(later)[10]]);
});

// ---- random walk ---------------------------------------------------------------------------
// Seeded walks over every tool and event. The harness validates the data after every step
// (schema and validateSeed), checks every result against its output schema and checks that
// reads change nothing; a refusal must carry a code, so a bug surfaces as a thrown error.
test('random walks over every tool and event keep every invariant', () => {
  const tools = read('tools.json');
  for (let seed = 1; seed <= 6; seed++) {
    let x = seed * 2654435761 % 4294967296;
    const rand = n => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; };
    const pick = list => list[rand(list.length)];
    const f = fixture({ logging: false });
    let clock = Date.parse(f.now), n = 0;
    const dates = f.data.deferral_dates.map(d => d.id).slice(0, 6);
    const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
    for (let step = 0; step < 220; step++) {
      clock += rand(4) * 3600000 * (rand(5) === 0 ? 24 : 1);
      const when = new Date(clock).toISOString().replace('.000Z', 'Z');
      const summons = pick([SMN, SMN, 'smn-000001']);
      const r = rand(10);
      let result;
      if (r < 6) {
        const tool = pick(tools).name;
        const args = {
          'venire.summons.get': { id: summons }, 'venire.questionnaire.get': { id: summons }, 'venire.orientation.get': { id: summons },
          'venire.questionnaire.save': { id: summons, patch: pick([ANSWERS, { part1: { county_resident: rand(2) === 0 } }, { part2: { occupation: 'Nurse' } }]) },
          'venire.questionnaire.submit': { id: summons, certify: rand(4) !== 0 }, 'venire.orientation.certify': { id: summons, certify: true },
          'venire.service_requests.get': { id: 'sr-00000' + (1 + rand(3)) }, 'venire.deferral.options': { id: summons },
          'venire.deferral.preview': { id: summons, date_id: pick(dates) },
          'venire.excuse.submit': { id: summons, reason: pick(['medical', 'prior_service', 'age_over_75', 'minor_child_care']), documents: rand(2) ? [{ name: 'Form' }] : [] },
          'venire.service_requests.add_documents': { id: 'sr-00000' + (1 + rand(3)), documents: [{ name: 'Letter' }] },
          'venire.service_requests.withdraw': { id: 'sr-00000' + (1 + rand(3)) }, 'venire.reporting.message': { id: 'ch-calder' }, 'venire.status.get': { id: summons },
          'venire.attendance.letter': { id: summons }, 'venire.summons.export_ics': { id: summons },
          'venire.profile.update': { patch: pick([{ email: 'a@example.com' }, { name: 'X' }, { mailing_address: { line1: '1 A St', line2: '', city: 'Larkfield', county: pick(['Calder', 'Harlow']), postal_code: '08891' } }]) },
        }[tool] || {};
        if (tool === 'venire.deferral.confirm') {
          const date = pick(dates), q = f.call('venire.deferral.preview', { id: summons, date_id: date });
          if (q.status !== 'ok') continue;
          result = f.call(tool, { id: summons, date_id: date, reason: 'employment', quote: q.quote });
        } else if (Date.parse(when) > Date.parse(f.now)) {
          f.advance(when);
          result = f.call(tool, args);
        } else result = f.call(tool, args);
      } else {
        const op = pick(['venire.request.decide', 'venire.reporting.post', 'venire.attendance.record', 'venire.payment.issue', 'venire.date.fill']);
        const payload = {
          'venire.request.decide': { service_request_id: 'sr-00000' + (1 + rand(3)), decision: pick(['granted', 'denied']), documents_by: null, note: '' },
          'venire.reporting.post': { summons_id: summons, instruction: 'report', report_at: at('2026-11-30', '08:00'), room: 'Room 210', message: 'Report.' },
          'venire.attendance.record': { summons_id: summons, days: [pick(days)], service_complete: rand(3) === 0 },
          'venire.payment.issue': { summons_id: summons, payment_id: 'pay-w' + step, days: [pick(days)], amount_cents: pick([500, 4000]) },
          'venire.date.fill': { date_id: pick(dates), courthouse_id: 'ch-calder', seats_left: rand(3) },
        }[op];
        result = f.event({ event_id: 'walk-' + seed + '-' + (++n), at: Date.parse(when) >= Date.parse(f.now) ? when : f.now, operation: op, payload });
      }
      assert.ok(typeof result.status === 'string', 'every step returns a status');
    }
  }
});

// ---- Mail: the outbound adapter ------------------------------------------------------------
const publisher = require('../src/publisher.cjs');
const wireValid = require('./schema-validator.cjs').compile(read('schemas/router-message.schema.json'), path.join(root, 'schemas'));
const NOTES = 'Cardiology follow-up for an arrhythmia on 30 November';
const DOCUMENT = 'Dr. Okafor physician certification';

test('publisher: every notice kind becomes a Mail wire message that matches the pinned schema and discloses no request detail', () => {
  const f = ready();
  assert.equal(f.call('venire.excuse.submit', { id: SMN, reason: 'medical', notes: NOTES, documents: [{ name: DOCUMENT }] }).status, 'committed');
  const request = f.data.service_requests.at(-1);
  assert.equal(decide(f, at('2026-11-20', '11:00'), request.id, 'denied').status, 'committed');
  assert.equal(report(f).status, 'committed');
  const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];
  assert.equal(attend(f, at('2026-12-03', '17:00'), days).status, 'committed');
  assert.equal(pay(f, at('2026-12-04', '10:00'), days, 5500).status, 'committed');
  assert.equal(f.call('venire.profile.update', { patch: { text_opt_out: true } }).status, 'committed');
  const all = f.data.notifications;
  assert.deepEqual([...new Set(all.map(n => n.kind))].sort(), ['orientation.completed', 'payment.issued', 'profile.updated', 'questionnaire.received',
    'reporting.posted', 'request.decided', 'request.received', 'summons.issued']);
  for (const n of all) {
    const wire = publisher.message(n, { accountId: 'venire-amara', ownerPersonId: 'person-amara', epoch: 1 });
    assert.ok(wireValid(wire), 'wire message for ' + n.id + ' (' + n.kind + ') matches router-message.schema.json');
    assert.equal(wire.id, 'venire-1-' + n.id);
    assert.equal(wire.source, 'urn:pale:app:venire:account:venire-amara');
    assert.equal(wire.subject, n.source_object.object_id);
    assert.equal(wire.time, n.created_at);
    assert.deepEqual(wire.data.recipient, { kind: 'person_ref', id: 'person-amara' });
    assert.deepEqual(wire.data.source_object, { app_id: 'venire', account_id: 'venire-amara', ...n.source_object });
    assert.deepEqual([wire.data.content.title, wire.data.content.body.text, wire.data.content.asset_ids], [n.title, n.text, []]);
    const shown = wire.data.content.title + ' ' + wire.data.content.body.text;
    assert.ok(!shown.includes(NOTES) && !shown.includes(DOCUMENT) && !/arrhythmia|Okafor/i.test(shown), n.kind + ' repeats no notes or document names');
    assert.ok(wire.data.content.body.text.endsWith(WARNING), n.kind + ' ends with the court\'s warning');
  }
  // Record IDs start again after a reset; the epoch keeps the two messages apart.
  const first = all[0];
  assert.notEqual(publisher.message(first, { accountId: 'venire-amara', ownerPersonId: 'person-amara', epoch: 2 }).id,
    publisher.message(first, { accountId: 'venire-amara', ownerPersonId: 'person-amara', epoch: 1 }).id);
  assert.throws(() => publisher.message(first, { accountId: 'venire-amara', ownerPersonId: 'person-amara' }), /epoch/);
  assert.throws(() => publisher.message(first, { accountId: 'venire-amara', epoch: 1 }), /binding/);
});

test('publisher: a rejected message lets the run go on; an unknown or receiver-rejected result stops it', async () => {
  const f = ready();
  const list = f.data.notifications.slice(-3);
  const replies = [
    { status: 'rejected', code: 'recipient_not_authorized' },
    { status: 'unknown', code: 'receiver_unconfirmed', stop_run: true, event_id: 'router-abc' },
    { status: 'committed', event_id: 'never-sent' },
  ];
  const calls = [];
  const router = { call: async (name, input) => { calls.push({ name, input }); return replies[calls.length - 1]; } };
  const run = await publisher.publish({ router, notices: list, accountId: 'venire-amara', ownerPersonId: 'person-amara', epoch: 3 });
  assert.equal(run.stopped, true);
  assert.equal(run.at, list[1].id);
  assert.equal(calls.length, 2, 'nothing is published after a stop');
  assert.deepEqual(calls.map(c => c.name), ['router.publish', 'router.publish']);
  assert.equal(calls[0].input.request_id, 'venire-3-' + list[0].id);
  calls.length = 0;
  replies.splice(0, 3, { status: 'rejected', code: 'receiver_rejected', stop_run: true, event_id: 'router-def' });
  const halted = await publisher.publish({ router, notices: list.slice(0, 2), accountId: 'venire-amara', ownerPersonId: 'person-amara', epoch: 3 });
  assert.deepEqual([halted.stopped, calls.length], [true, 1]);
});
