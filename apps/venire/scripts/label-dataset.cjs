'use strict';
// Writes evidence/data/labels.json and the declared parts of the two real-data manifests for
// the evaluation dataset, from the seeds and data/*.json. Every account seed carries its court
// and the whole court calendar, so the public kinds are checked once, over
// fixtures/evaluation/court-catalog.json (real-data.json), and the private kinds over the 40
// account seeds (real-data-accounts.json); check_real_data.py counts rows, so checking the
// public kinds in every seed would count one collected page once per account. The local-collection statistics and
// the leak scan in real-data.json come from the real-data skill's collect_stats.py, run on the
// raw pages on the collector's machine; this script keeps whatever it wrote.
//
//   node scripts/label-dataset.cjs           write both files
//   node scripts/label-dataset.cjs --check   fail if either differs
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const index = require('../fixtures/evaluation/index.json');
const counties = require('../data/counties.json').counties;
const calendar = require('../data/court-calendar.json').days;
const MANIFEST = path.join(root, 'evidence/data/real-data.json');
const ACCOUNTS = path.join(root, 'evidence/data/real-data-accounts.json');
const CATALOG = 'fixtures/evaluation/court-catalog.json';
const LABELS = path.join(root, 'evidence/data/labels.json');

const PRIVATE = {
  deferral_dates: ['deferral_dates', 'date', 'the court day and seats a signed-in juror is offered when deferring; the portal shows them only inside an account'],
  summonses: ['summonses', 'service_date', 'a juror\'s own summons; it exists only inside the signed-in juror portal'],
  questionnaires: ['questionnaires', 'created_at', 'a juror\'s own qualification answers; private to the account'],
  service_requests: ['service_requests', 'submitted_at', 'a juror\'s own excuse and deferral requests and the court\'s decisions; private to the account'],
  instructions: ['instructions', 'posted_at', 'reporting instructions sent to one juror; private to the account'],
  attendance: ['attendance', 'date', 'a juror\'s own attended days; private to the account'],
  payments: ['payments', 'issued_at', 'a juror\'s own pay; private to the account'],
  notifications: ['notifications', 'created_at', 'notices to one juror; private to the account'],
};

function build() {
  const seeds = index.accounts.map(a => ({ file: a.seed, clock: a.clock, data: require(path.join(root, a.seed)) }));
  const labels = {};
  for (const c of counties) {
    labels[c.id] = {
      label: 'mixed', source_id: c.source.source_id, page_sha256: c.source.page_sha256, collected_at: c.source.collected_at,
      fields: ['name', 'county', 'address', 'jury_office.phone', 'jury_office.email', 'assembly_room', 'reporting_message']
        .concat(c.hours_stated ? [] : ['jury_office.hours']),
      reason: 'Anonymised: county, town, street, building and room are invented and the phone and email are fictional; the reporting message keeps the county page\'s facts in Venire\'s words'
        + (c.hours_stated ? '.' : '. The page gives no office hours, so the statewide 8:30 to 16:30 is used.'),
    };
  }
  for (const d of calendar) labels['hol-' + d.date] = { label: 'real', source_id: d.source.source_id, page_sha256: d.source.page_sha256, collected_at: d.source.collected_at };
  for (const [kind, [collection, , reason]] of Object.entries(PRIVATE)) {
    for (const s of seeds) for (const r of s.data[collection]) labels[r.id] = labels[r.id] || { label: 'synthetic', reason: kind + ': ' + reason };
  }

  const old = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
  const common = { schema: 'pale.real-data.v1', app: 'venire', timezone: 'America/New_York', product: 'New Jersey Judiciary My Jury Service', labels: 'evidence/data/labels.json' };
  const manifest = {
    ...common,
    seed_files: [CATALOG],
    kinds: [
      { kind: 'courthouses', path: 'courthouses', id_field: 'id', date_field: null, public: true, time_sensitive: true, catalogue: false,
        text_fields: ['reporting_message'], text_policy: 'rewritten',
        identifying_fields: ['name', 'phone', 'email', 'url', 'address', 'people', 'place'] },
      { kind: 'holidays', path: 'holidays', id_field: 'id', date_field: 'date', public: true, time_sensitive: false },
    ],
    local_collection: old.local_collection || [],
    ...(old.local_distributions ? { local_distributions: old.local_distributions } : {}),
    selection: 'Courts: every one of the 21 county reporting pages, one fictional court each, in page order (the State Grand Jury page was collected but is a statewide panel, not a county court, so it is not used). Account i belongs to court i mod 21, so every court serves one or two accounts. Holidays: every legal holiday, Judicial College day and recess day in the orders from 1 January 2025 to 30 June 2027; the 2024 dates are not used. Every account seed carries its court and the full calendar, exactly as in ' + CATALOG + '.',
    product_counts: [{ kind: 'courthouses', query: 'county pages under njcourts.gov/jury-reporting-messages/, 16 December 2026', count: 21, captured: '2026-12-16' }],
    leak_scan: old.leak_scan || null,
    note: 'Sources are declared once, in contribution/dataset.json. local_collection and leak_scan are written by skills/env/skills/env-real-data/scripts/collect_stats.py from the raw pages, which stay on the collector\'s machine; its leak scan covers the catalogue and all 40 account seeds. ' + CATALOG + ' is not a loadable seed, so its clock is the collection day. The private kinds are in real-data-accounts.json.',
    clocks: { [CATALOG]: '2026-12-16T09:00:00-05:00' },
    product_domains: ['njcourts.gov'],
  };
  const accounts = {
    ...common,
    seed_files: seeds.map(s => s.file),
    kinds: Object.entries(PRIVATE).map(([kind, [collection, dateField, reason]]) => ({
      kind, path: collection, id_field: 'id', date_field: dateField, public: false, reason,
      ...(kind === 'questionnaires' ? { people_fields: ['answers.email', 'answers.date_of_birth', 'answers.mobile_phone'], people: 'invented' } : {}),
    })),
    selection: 'All 40 generated accounts. Their public records (court and calendar) are checked in real-data.json.',
    note: 'Private kinds only: everything here exists only inside a signed-in juror account, so it is generated (contribution/dataset.json, source generated). The account profile is one object per seed, not a record list, so it is not a kind: it is invented like the rest of the account.',
    clocks: Object.fromEntries(seeds.map(s => [s.file, s.clock])),
    product_domains: ['njcourts.gov'],
  };
  return { labels: JSON.stringify(labels, null, 1) + '\n', manifest: JSON.stringify(manifest, null, 2) + '\n', accounts: JSON.stringify(accounts, null, 2) + '\n' };
}

if (require.main === module) {
  const out = build();
  if (process.argv.includes('--check')) {
    const same = (f, text) => fs.existsSync(f) && fs.readFileSync(f, 'utf8') === text;
    const ok = same(LABELS, out.labels) && same(MANIFEST, out.manifest) && same(ACCOUNTS, out.accounts);
    console.log(ok ? 'Labels and real-data manifest are up to date.' : 'Out of date: evidence/data/labels.json, real-data.json or real-data-accounts.json. Run `node scripts/label-dataset.cjs`.');
    process.exitCode = ok ? 0 : 1;
  } else {
    fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
    fs.writeFileSync(LABELS, out.labels);
    fs.writeFileSync(MANIFEST, out.manifest);
    fs.writeFileSync(ACCOUNTS, out.accounts);
    console.log('Wrote evidence/data/labels.json (' + Object.keys(JSON.parse(out.labels)).length + ' labels), real-data.json and real-data-accounts.json.');
  }
}
module.exports = { build };
