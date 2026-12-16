'use strict';
// Real-MCP checks of Venire on the public PALE runtime: policy profiles and constraints,
// writes with request IDs and versions, events, the virtual clock, history loading, reset
// and instance isolation. Complements `node runtime/cli.cjs verify`, which is generic.
//
//   npm run check:runtime            (from apps/venire, inside a public PALE checkout)
//   PALE_RUNTIME_ROOT=/path/to/runtime node tests/runtime.check.cjs [--output report.json]
//
// It starts separate Agent and Infra MCP processes on a disposable copy of this package and
// leaves nothing behind. It finds the runtime the way the provided service.cjs does.
const fs = require('node:fs');
const path = require('node:path');
const FIXTURE = require('../fixtures/minimal.json');

const appDirectory = path.resolve(__dirname, '..');
let runtime = process.env.PALE_RUNTIME_ROOT;
if (!runtime) {
  let root = appDirectory;
  while (!fs.existsSync(path.join(root, 'runtime/launch.cjs'))) {
    const parent = path.dirname(root);
    if (parent === root) throw new Error('Run this in the public PALE checkout, or set PALE_RUNTIME_ROOT to its runtime directory.');
    root = parent;
  }
  runtime = path.join(root, 'runtime');
}
const { prepare } = require(path.join(path.resolve(runtime), 'prepare.cjs'));
const { Client } = require(path.join(path.resolve(runtime), 'client.cjs'));

const at = (date, time) => date + 'T' + time + ':00-05:00';
const SMN = 'smn-000002';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const checks = [];
function check(name, ok, detail) {
  checks.push({ name, status: ok ? 'passed' : 'failed', ...(detail === undefined ? {} : { detail }) });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : '  ->  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))));
}
const ANSWERS = {
  email: 'amara.lindqvist@example.com', date_of_birth: '1988-07-14', mobile_phone: '609-555-0143', text_opt_out: false,
  part1: { county_resident: true, us_citizen: true, age_18_or_older: true, reads_english: true, able_to_serve: true, no_disqualifying_conviction: true },
  part2: { occupation: 'Pharmacy technician', employer_type: 'private', served_before: true, last_service_date: '2025-03-10', accommodation_needed: false, accommodation_note: '' },
};

async function main() {
  const prepared = prepare(appDirectory);
  const clients = [];
  const stateDir = path.join(prepared.root, 'state');
  const open = async (role, run, options = {}, directory = stateDir) => {
    const client = new Client(prepared.app, role, run, directory, 'venire-runtime-check', { registry: prepared.registry, ...options });
    clients.push(client);
    await client.initialize();
    return client;
  };
  const names = async client => (await client.request('tools/list')).result.tools.map(tool => tool.name).sort();
  try {
    const tools = JSON.parse(fs.readFileSync(path.join(appDirectory, 'tools.json'), 'utf8'));
    const reads = tools.filter(t => t.read_only).map(t => t.name);

    // ---- 1. the scenario profile: reads, plus questionnaire saves for one summons and part 2 ----
    const infra = await open('infra', 'policy');
    const agent = await open('agent', 'policy');
    const snap = async (client = infra) => client.call('env.snapshot');
    let s = await snap();
    check('scenario profile lists every read and only the constrained write', same(await names(agent), [...reads, 'venire.questionnaire.save'].sort()), (await names(agent)).length + ' tools');
    check('no Infra operation is listed on the Agent connection', (await names(agent)).every(name => !name.startsWith('env.')));
    const denied = await agent.call('venire.questionnaire.submit', { id: SMN, certify: true, request_id: 'p-1', expected_version: s.version });
    check('a write outside the profile is permission_denied and applies nothing', denied.status === 'permission_denied' && denied.applied === false && same((await snap()).snapshot.data, s.snapshot.data), denied.status);
    const otherId = await agent.call('venire.questionnaire.save', { id: 'smn-000001', patch: { part2: { occupation: 'Pharmacist' } }, request_id: 'p-2', expected_version: s.version });
    check('the constrained write is refused for another summons', otherId.status === 'permission_denied', otherId.status);
    const otherField = await agent.call('venire.questionnaire.save', { id: SMN, patch: { part1: { us_citizen: true } }, request_id: 'p-3', expected_version: s.version });
    check('the constrained write is refused for another part of the questionnaire', otherField.status === 'permission_denied', otherField.status);
    const allowed = await agent.call('venire.questionnaire.save', { id: SMN, patch: { part2: { occupation: 'Pharmacy technician' } }, request_id: 'p-4', expected_version: s.version });
    check('the constrained write commits for its own summons and part', allowed.status === 'committed' && allowed.questionnaire.status === 'draft' && allowed.version.revision === s.version.revision + 1, allowed.status);
    for (const name of ['env.reset', 'env.load_seed', 'env.apply_event', 'env.snapshot', 'env.advance_time']) {
      const guess = await agent.call(name, {});
      if (guess.status !== 'permission_denied') check('Agent cannot call ' + name, false, guess.status);
    }
    check('Agent cannot reset, load history, inject events, snapshot or move the clock by guessing names', true);

    // ---- 2. the workflows under the sandbox profile, over real MCP ----------------------------
    s = await snap();
    const reset = await infra.call('env.reset', { expected_version: s.version, profile: 'sandbox' });
    s = await snap();
    check('env.reset switches profile, restores the fixture and starts a new epoch', reset.status === 'ready' && s.version.epoch === 2 && s.version.revision === 0 && s.snapshot.profile === 'sandbox' && same(s.snapshot.data, s.snapshot.initial_data));
    check('sandbox profile lists all ' + tools.length + ' tools', same(await names(agent), tools.map(t => t.name).sort()));
    let v = s.version;
    const write = async (name, args, id) => { const out = await agent.call(name, { ...args, request_id: id, expected_version: v }); if (out.version) v = out.version; return out; };
    await write('venire.questionnaire.save', { id: SMN, patch: ANSWERS }, 'q-save');
    const submitArgs = { id: SMN, certify: true, request_id: 'q-submit', expected_version: v };
    const submitted = await write('venire.questionnaire.submit', { id: SMN, certify: true }, 'q-submit');
    let after = await snap();
    check('submit commits: result, stored record and version agree', submitted.status === 'committed' && submitted.summons.status === 'qualified' && after.snapshot.data.questionnaires[1].request_id === 'q-submit' && same(submitted.version, after.version));
    const note = after.snapshot.data.notifications.at(-1);
    check('one questionnaire.received notice names the summons and the request', note.kind === 'questionnaire.received' && note.source_object.object_id === SMN && note.cause.id === 'q-submit', note.title);
    const retry = await agent.call('venire.questionnaire.submit', submitArgs);
    check('the same request again returns the stored result with duplicate: true and adds nothing', retry.duplicate === true && same((await snap()).snapshot.data, after.snapshot.data));
    const changed = await agent.call('venire.questionnaire.submit', { ...submitArgs, certify: false, expected_version: v });
    check('the same request_id with different arguments is idempotency_conflict', changed.status === 'idempotency_conflict' && changed.applied === false, changed.status);
    const stale = await agent.call('venire.orientation.certify', { id: SMN, certify: true, request_id: 'o-stale', expected_version: s.version });
    check('a stale expected_version is stale_version and applies nothing', stale.status === 'stale_version' && same((await snap()).snapshot.data, after.snapshot.data), stale.status);
    const again = await write('venire.questionnaire.submit', { id: SMN, certify: true }, 'q-submit-2');
    check('a second submit is already_submitted', again.status === 'already_submitted' && again.applied === false, again.status);
    await write('venire.orientation.certify', { id: SMN, certify: true }, 'o-1');

    const quote = (await agent.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2027-02-08' })).quote;
    after = await snap();
    await infra.call('env.apply_event', { expected_version: after.version, event: { event_id: 'evt-fill', at: at('2026-11-02', '09:10'), operation: 'venire.date.fill', payload: { date_id: 'dt-2027-02-08', courthouse_id: 'ch-calder', seats_left: 0 } } });
    after = await snap(); v = after.version;
    check('a task event commits and moves the clock to its time', after.snapshot.virtual_now === at('2026-11-02', '09:10'));
    const full = await write('venire.deferral.confirm', { id: SMN, date_id: 'dt-2027-02-08', reason: 'employment', quote }, 'd-full');
    check('a date that filled between quote and confirm is date_full and applies nothing', full.status === 'date_full' && same((await snap()).snapshot.data, after.snapshot.data), full.message);
    const q2 = (await agent.call('venire.deferral.preview', { id: SMN, date_id: 'dt-2027-02-01' })).quote;
    const seats = after.snapshot.data.deferral_dates.find(d => d.id === 'dt-2027-02-01').seats_left;
    const confirmed = await write('venire.deferral.confirm', { id: SMN, date_id: 'dt-2027-02-01', reason: 'employment', quote: q2 }, 'd-1');
    after = await snap();
    check('confirm holds a seat and uses the deferral in one commit', confirmed.status === 'committed' && after.snapshot.data.deferral_dates.find(d => d.id === 'dt-2027-02-01').seats_left === seats - 1 && after.snapshot.data.summonses[1].deferrals_used === 1, confirmed.id);
    const decided = await infra.call('env.apply_event', { expected_version: after.version, event: { event_id: 'evt-decide', at: at('2026-11-06', '10:00'), operation: 'venire.request.decide', payload: { service_request_id: confirmed.id, decision: 'granted', documents_by: null, note: '' } } });
    const moved = (await agent.call('venire.summons.get', { id: SMN })).summons;
    check('the court grants the deferral by event and the summons moves', decided.status === 'committed' && moved.status === 'deferred' && moved.service_date === '2027-02-01', moved.status);
    after = await snap();
    const bad = await infra.call('env.apply_event', { expected_version: after.version, event: { event_id: 'evt-decide-2', at: at('2026-11-06', '10:05'), operation: 'venire.request.decide', payload: { service_request_id: confirmed.id, decision: 'denied', documents_by: null, note: '' } } });
    check('an event that does not fit the state is invalid_event and leaves data and clock alone', bad.status === 'invalid_event' && same((await snap()).snapshot.data, after.snapshot.data) && (await snap()).snapshot.virtual_now === at('2026-11-06', '10:00'), bad.status);
    const unknown = await infra.call('env.apply_event', { expected_version: after.version, event: { event_id: 'evt-clock', at: at('2026-11-06', '10:06'), operation: 'clock.advance', payload: {} } });
    check('there is no clock event', unknown.status === 'invalid_arguments' || unknown.status === 'invalid_event', unknown.status);

    // ---- 3. time: reads follow the clock, the next write stores what fell due --------------
    after = await snap(); v = after.version;
    const excuse = await write('venire.excuse.submit', { id: SMN, reason: 'medical', documents: [{ name: 'Physician certification' }] }, 'x-1');
    after = await snap();
    await infra.call('env.apply_event', { expected_version: after.version, event: { event_id: 'evt-info', at: at('2026-11-09', '09:00'), operation: 'venire.request.decide', payload: { service_request_id: excuse.id, decision: 'more_info_needed', documents_by: '2026-11-20T23:59:59-05:00', note: 'Page two is missing.' } } });
    after = await snap();
    const clock = await infra.call('env.advance_time', { expected_version: after.version, virtual_now: at('2026-11-21', '08:00'), request_id: 'clock-1' });
    after = await snap();
    check('env.advance_time moves the clock without calling Venire', clock.status === 'committed' && after.snapshot.data.service_requests.find(r => r.id === excuse.id).status === 'more_info_needed');
    const lapsed = (await agent.call('venire.service_requests.get', { id: excuse.id })).request;
    check('a request whose documents were not sent in time reads denied while the stored record is untouched', lapsed.status === 'denied' && lapsed.decided_by === 'deadline' && same((await snap()).snapshot.data, after.snapshot.data));
    v = after.version;
    const late = await write('venire.service_requests.add_documents', { id: excuse.id, documents: [{ name: 'Page two' }] }, 'x-late');
    check('documents after the due time are deadline_passed', late.status === 'deadline_passed', late.status);
    const nextWrite = await write('venire.questionnaire.save', { id: SMN, patch: { part2: { accommodation_needed: false } } }, 'w-1');
    after = await snap();
    const storedDenial = after.snapshot.data.service_requests.find(r => r.id === excuse.id);
    check('the next write stores the denial in the same commit, with one notice stamped when it fell due', nextWrite.status === 'committed' && storedDenial.status === 'denied' && storedDenial.decided_at === '2026-11-20T23:59:59-05:00' && after.snapshot.data.notifications.filter(n => n.cause.type === 'deadline').length === 1,
      nextWrite.status + ' / ' + storedDenial.status);

    // ---- 4. history a Task loads, reset to it, and what reset clears ------------------------
    const history = structuredClone(after.snapshot.initial_data);
    history.deferral_dates = history.deferral_dates.slice(0, 6);
    const loaded = await infra.call('env.load_seed', { expected_version: after.version, data: history, virtual_now: at('2026-11-23', '08:00') });
    const base = await snap();
    check('env.load_seed accepts a Task-style seed with no asset bundle', loaded.status === 'ready' && same(base.snapshot.data, history) && base.snapshot.virtual_now === at('2026-11-23', '08:00'), 'loaded ' + loaded.loaded + ' records');
    check('seed loading starts a new epoch and clears receipts', base.version.revision === 0 && Object.keys(base.snapshot.receipts).length === 0);
    check('the loaded history is what tools see', (await agent.call('venire.deferral.options', { id: SMN })).options.length === 6);
    const dangling = structuredClone(history); dangling.summonses[1].courthouse_id = 'ch-missing';
    const rejected = await infra.call('env.load_seed', { expected_version: base.version, data: dangling });
    check('history with a dangling reference is rejected and nothing changes', rejected.status === 'invalid_seed' && same((await snap()).snapshot.data, history), rejected.message);
    v = base.version;
    const save = await write('venire.questionnaire.save', { id: SMN, patch: ANSWERS }, 'h-1');
    const dirty = await snap();
    await infra.call('env.reset', { expected_version: dirty.version });
    const clean = await snap();
    check('reset returns snapshot.data and snapshot.virtual_now to the loaded baseline', save.status === 'committed' && same(clean.snapshot.data, history) && clean.snapshot.virtual_now === at('2026-11-23', '08:00'));
    check('reset starts a new epoch and clears receipts and earlier audit rows', clean.version.epoch === dirty.version.epoch + 1 && Object.keys(clean.snapshot.receipts).length === 0 && clean.snapshot.audit.length <= 1);
    v = clean.version;
    const replay = await write('venire.questionnaire.save', { id: SMN, patch: ANSWERS }, 'h-1');
    const twice = await snap();
    check('a second run from the same baseline gives the same data', replay.status === 'committed' && same(twice.snapshot.data, dirty.snapshot.data));
    // Past the due time on the loaded clock the questionnaire is locked.
    await infra.call('env.advance_time', { expected_version: twice.version, virtual_now: at('2026-11-27', '00:00'), request_id: 'clock-2' });
    v = (await snap()).version;
    const locked = await write('venire.questionnaire.save', { id: SMN, patch: { mobile_phone: '609-555-0199' } }, 'h-2');
    check('after the due time a save is questionnaire_locked', locked.status === 'questionnaire_locked', locked.status);

    // ---- 5. a second instance in the same run ------------------------------------------------
    const secondState = path.join(prepared.root, 'state-second-instance');
    const peerInfra = await open('infra', 'policy', { initialProfile: 'sandbox' }, secondState);
    const peerAgent = await open('agent', 'policy', {}, secondState);
    const peer = await snap(peerInfra);
    const mine = await snap();
    check('a second Venire instance in the same run has its own data and version', peer.snapshot.run_id === mine.snapshot.run_id && peer.version.epoch === 1 && mine.version.epoch > 1 && peer.snapshot.data.deferral_dates.length === FIXTURE.deferral_dates.length && mine.snapshot.data.deferral_dates.length === 6);
    const peerSave = await peerAgent.call('venire.questionnaire.save', { id: SMN, patch: ANSWERS, request_id: 'h-1', expected_version: peer.version });
    check('a write in one instance does not appear in the other', peerSave.status === 'committed' && same((await snap()).version, mine.version) && (await snap(peerInfra)).snapshot.data.questionnaires.length === FIXTURE.questionnaires.length + 1);
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    prepared.cleanup();
  }
}

main().catch(error => { check('runtime check ran to completion', false, error.stack || String(error)); }).finally(() => {
  const failed = checks.filter(c => c.status === 'failed').length;
  const report = { schema: 'venire.runtime-check.v1', app_version: require('../app.json').version, runtime_version: require(path.join(path.resolve(runtime), 'package.json')).version, node: process.version, passed: failed === 0, checks };
  const out = process.argv.indexOf('--output');
  if (out > 0 && process.argv[out + 1]) fs.writeFileSync(path.resolve(process.argv[out + 1]), JSON.stringify(report, null, 2) + '\n');
  console.log('\n' + (failed ? failed + ' CHECK(S) FAILED' : 'ALL ' + checks.length + ' RUNTIME CHECKS PASSED') + '  (Venire ' + report.app_version + ', runtime ' + report.runtime_version + ', Node ' + process.version + ')');
  process.exitCode = failed ? 1 : 0;
});
