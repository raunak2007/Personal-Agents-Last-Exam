'use strict';
// The Mail integration run of the plan, over real MCP processes. Venire's notice records go
// through src/publisher.cjs and Infra Messaging (router.publish) to Mail 1.3.0's channel.email
// receiver: committed, a duplicate retry, a recipient Mail does not know, and a run that
// grants Venire no Mail route. Venire's data is compared before and after each. The Calendar
// import of the summons export runs in tests/runtime.check.cjs.
//
//   npm run check:integrations          (from apps/venire, inside a public PALE checkout)
//   node tests/integration.check.cjs [--mail-registry FILE] [--output report.json]
//
// Mail is not a package dependency. The registry file names the Mail package to start; by
// default it is the checkout's examples/registry.mail.json. Messaging only accepts package
// roots and registries inside the checkout, so this run needs one. It leaves nothing behind.
//
// Mail's sample seed belongs to a different person, so the run loads Mail with an empty
// mailbox owned by the juror in Venire's binding, the way a Task assembles one person's Apps.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const publisher = require('../src/publisher.cjs');

const appDirectory = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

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
runtime = path.resolve(runtime);
const checkout = path.dirname(runtime);
const { prepare } = require(path.join(runtime, 'prepare.cjs'));
const { Client } = require(path.join(runtime, 'client.cjs'));

const inside = file => { const rel = path.relative(checkout, file); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null; };
const mailRegistry = path.resolve(option('--mail-registry') || path.join(checkout, 'examples/registry.mail.json'));
const packageRoot = inside(fs.realpathSync(appDirectory));
if (!packageRoot || !inside(mailRegistry)) throw new Error('Messaging needs this package and the Mail registry inside the PALE checkout at ' + checkout + '.');
const mailPackage = (() => {
  const entry = JSON.parse(fs.readFileSync(mailRegistry, 'utf8')).apps.find(a => a.app_id === 'mail');
  if (!entry) throw new Error(mailRegistry + ' does not name a mail package.');
  return path.resolve(path.dirname(mailRegistry), entry.path);
})();

const binding = JSON.parse(fs.readFileSync(path.join(appDirectory, 'fixtures/binding.json'), 'utf8'));
const account = binding.accounts.find(a => a.app_id === 'venire');
const juror = binding.people.find(p => p.person_id === account.owner_person_id);
const MAIL_ACCOUNT = 'mail-' + juror.person_id.replace(/^person-/, '');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const checks = [];
function check(name, ok, detail) {
  checks.push({ name, status: ok ? 'passed' : 'failed', ...(detail === undefined ? {} : { detail }) });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : '  ->  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))));
}

// One Venire instance under the sandbox profile, with the questionnaire submitted for the
// current summons, which adds one questionnaire.received notice.
async function venire(prepared, stateDir, run, clients) {
  const open = async role => {
    const client = new Client(prepared.app, role, run, stateDir, 'venire-integration', { registry: prepared.registry });
    clients.push(client);
    await client.initialize();
    return client;
  };
  const infra = await open('infra');
  const s = await infra.call('env.snapshot');
  await infra.call('env.reset', { expected_version: s.version, profile: 'sandbox' });
  const agent = await open('agent');
  const snapshot = () => infra.call('env.snapshot');
  const write = async (name, input, requestId) => agent.call(name, { ...input, request_id: requestId, expected_version: (await snapshot()).version });
  const answers = {
    email: 'amara.lindqvist@example.com', date_of_birth: '1988-07-14', mobile_phone: '609-555-0143', text_opt_out: false,
    part1: { county_resident: true, us_citizen: true, age_18_or_older: true, reads_english: true, able_to_serve: true, no_disqualifying_conviction: true },
    part2: { occupation: 'Pharmacy technician', employer_type: 'private', served_before: true, last_service_date: '2025-03-10', accommodation_needed: false, accommodation_note: '' },
  };
  const saved = await write('venire.questionnaire.save', { id: 'smn-000002', patch: answers }, 'int-save');
  const submitted = await write('venire.questionnaire.submit', { id: 'smn-000002', certify: true }, 'int-submit');
  return { infra, agent, snapshot, saved, submitted };
}

// Mail for the juror: an empty mailbox owned by the person Venire's binding names.
async function loadMail(stateDir, run, clients) {
  const infra = new Client('mail', 'infra', run, stateDir, 'venire-mail-infra', { registry: mailRegistry });
  clients.push(infra);
  await infra.initialize();
  const before = await infra.call('env.snapshot');
  const dataset = structuredClone(JSON.parse(fs.readFileSync(path.join(mailPackage, 'contribution/dataset.json'), 'utf8')));
  dataset.expected_counts = { records: 0, assets: 0 };
  const loaded = await infra.call('env.load_seed', {
    expected_version: before.version,
    request_id: 'venire-integration',
    data: { account_id: MAIL_ACCOUNT, owner_person_id: juror.person_id, address: 'amara.lindqvist@example.com', messages: [] },
    binding: { people: [juror], accounts: [{ app_id: 'mail', account_id: MAIL_ACCOUNT, owner_person_id: juror.person_id }], objects: {} },
    policies: { scenario: { allow: ['mail.get', 'mail.search'], constraints: {} }, sandbox: { allow: ['mail.get', 'mail.search'], constraints: {} } },
    bundle: { dataset, catalog: { schema_version: 'pale.asset-catalog.v1', catalog_id: 'venire-integration-empty', app_id: 'mail', dataset_ref: 'dataset.json', assets: [], extensions: [] }, blobs: {} },
  });
  if (loaded.status !== 'ready') throw new Error('Mail did not load the juror\'s mailbox: ' + JSON.stringify(loaded));
  await infra.close();
}

async function mailRun(prepared, dir, clients) {
  const run = 'venire-mail';
  const v = await venire(prepared, path.join(dir, 'venire'), run, clients);
  check('Venire submits the questionnaire and lists one questionnaire.received notice',
    v.saved.status === 'committed' && v.submitted.status === 'committed', v.submitted.status);
  const listed = (await v.agent.call('venire.notifications.list', {})).notifications;
  const notice = listed.at(-1);
  check('the newest notice is the questionnaire receipt', notice && notice.kind === 'questionnaire.received', notice && notice.kind);
  const before = await v.snapshot();
  check('the pinned wire schema is byte-identical to the Mail package\'s',
    fs.readFileSync(path.join(appDirectory, 'schemas/router-message.schema.json'), 'utf8') === fs.readFileSync(path.join(mailPackage, 'schemas/router-message.schema.json'), 'utf8'));

  const routerFor = async (name, grants, stateDir) => {
    await loadMail(stateDir, run, clients);
    const config = path.join(dir, name + '.config.json');
    fs.writeFileSync(config, JSON.stringify({
      schema_version: 2, registry: inside(mailRegistry), authentication: { mode: 'trusted-stdio' },
      publishers: [{ app_id: 'venire', account_id: account.account_id, owner_person_id: account.owner_person_id, package_root: packageRoot,
        contribution_ref: 'contribution/contribution.json', allowed_recipients: grants }],
    }));
    const router = new Client(null, null, null, null, 'venire-' + name, { commandArgs: [path.join(runtime, 'messaging/service.cjs'), '--config', config, '--publisher', 'venire', '--run', run, '--state-dir', stateDir] });
    clients.push(router);
    await router.initialize();
    const reader = new Client('mail', 'agent', run, stateDir, 'venire-' + name + '-reader', { registry: mailRegistry });
    clients.push(reader);
    await reader.initialize();
    return { router, reader };
  };
  const inbox = async (reader, title) => {
    const found = await reader.call('mail.search', { query: title });
    if (found.status !== 'ok' || !Array.isArray(found.messages)) throw new Error('mail.search failed: ' + found.status);
    return found.messages.filter(m => m.subject === title);
  };
  const send = router => publisher.publish({ router, notices: [notice], accountId: account.account_id, ownerPersonId: account.owner_person_id, epoch: before.version.epoch });

  // 1. committed, then the same message again.
  const granted = await routerFor('granted', [{ app_id: 'mail', account_id: MAIL_ACCOUNT, channel: 'channel.email' }], path.join(dir, 'mail-granted'));
  const capabilities = await granted.router.call('router.capabilities', {});
  check('Messaging reads Venire\'s publish-only channel.email declaration', capabilities.status === 'ok' &&
    same(capabilities.app_messaging.publishes.map(p => p.channel), ['channel.email']) && capabilities.app_messaging.receives.length === 0);
  const sent = await send(granted.router);
  const receipt = sent.results[0].result;
  check('router.publish commits the questionnaire receipt to the juror\'s Mail',
    !sent.stopped && receipt.status === 'committed' && receipt.target.app_id === 'mail' && receipt.target.account_id === MAIL_ACCOUNT, receipt.status);
  const stored = await granted.reader.call('mail.get', { id: receipt.event_id });
  check('Mail holds one message whose ID is the receipt\'s event_id, with the same title and text',
    stored.status === 'ok' && stored.message.subject === notice.title && stored.message.body === notice.text, stored.status);
  const once = await inbox(granted.reader, notice.title);
  const again = await send(granted.router);
  const duplicate = again.results[0].result;
  const twice = await inbox(granted.reader, notice.title);
  check('a retry of the same message returns the same receipt with duplicate: true and Mail still holds one',
    duplicate.duplicate === true && duplicate.event_id === receipt.event_id && once.length === 1 && twice.length === 1, { found: twice.length });

  // 2. a recipient Mail does not know: rejected before delivery, the run goes on.
  const stranger = publisher.message(notice, { accountId: account.account_id, ownerPersonId: 'person-nobody', epoch: before.version.epoch });
  const unknownRecipient = await granted.router.call('router.publish', { request_id: 'int-stranger', message: { ...stranger, id: stranger.id + '-stranger' } });
  check('a recipient Mail does not know is rejected before delivery and does not stop the run',
    unknownRecipient.status === 'rejected' && unknownRecipient.code === 'recipient_unavailable' && !unknownRecipient.stop_run &&
    (await inbox(granted.reader, notice.title)).length === 1, unknownRecipient.code);

  // 3. a run that grants Venire no Mail route.
  const denied = await routerFor('denied', [], path.join(dir, 'mail-denied'));
  const refused = await send(denied.router);
  const refusal = refused.results[0].result;
  check('without a grant the message is recipient_not_authorized and Mail is unchanged',
    !refused.stopped && refusal.status === 'rejected' && refusal.code === 'recipient_not_authorized' && (await inbox(denied.reader, notice.title)).length === 0, refusal.code);

  const after = await v.snapshot();
  check('Venire\'s data and version are unchanged by every delivery attempt', same(after.snapshot.data, before.snapshot.data) && same(after.version, before.version));
  return { notice_id: notice.id, message_id: sent.results[0].message_id, receipt, duplicate, unknown_recipient: unknownRecipient, no_grant: refusal };
}

async function main() {
  const prepared = prepare(appDirectory);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'venire-integration-'));
  const clients = [];
  const report = {};
  try {
    report.mail = await mailRun(prepared, path.join(dir, 'mail'), clients);
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    fs.rmSync(dir, { recursive: true, force: true });
    prepared.cleanup();
  }
  const failed = checks.filter(c => c.status !== 'passed').length;
  const output = option('--output');
  const versions = registry => JSON.parse(fs.readFileSync(registry, 'utf8')).apps.map(a => a.app_id + ' ' + a.version);
  const summary = { app: 'venire', version: require('../app.json').version, runtime: require(path.join(runtime, 'package.json')).version, node: process.version,
    receivers: versions(mailRegistry), passed: checks.length - failed, failed, checks, results: report };
  if (output) fs.writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');
  console.log((failed ? 'FAILED' : 'PASSED') + ': ' + (checks.length - failed) + ' of ' + checks.length + ' integration checks.');
  if (failed) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
