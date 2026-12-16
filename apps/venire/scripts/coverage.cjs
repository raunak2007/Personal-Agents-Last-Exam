'use strict';
// Coverage of the evaluation dataset, counted over the records the public runtime actually
// holds after env.load_seed, not over the files: each account seed is loaded through a real
// Infra MCP connection with its binding and clock, read back with env.snapshot, and counted.
//
//   node scripts/coverage.cjs            (from apps/venire, inside a public PALE checkout)
//   node scripts/coverage.cjs --write    also write evidence/data/coverage.json and coverage.md
//
// Every date is counted in the court's time zone, America/New_York. The window is
// 2025-01-01 to 2026-12-31; records dated after it (deferral dates and holidays to mid 2027,
// summonses set for January 2027) are counted apart.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { local } = require('../src/util.cjs');

const app = path.resolve(__dirname, '..');
let runtime = process.env.PALE_RUNTIME_ROOT;
if (!runtime) {
  let root = app;
  while (!fs.existsSync(path.join(root, 'runtime/launch.cjs'))) {
    const parent = path.dirname(root);
    if (parent === root) throw new Error('Run this in the public PALE checkout, or set PALE_RUNTIME_ROOT to its runtime directory.');
    root = parent;
  }
  runtime = path.join(root, 'runtime');
}
const { prepare } = require(path.join(path.resolve(runtime), 'prepare.cjs'));
const { Client } = require(path.join(path.resolve(runtime), 'client.cjs'));

const TZ = 'America/New_York';
const WINDOW = ['2025-01-01', '2026-12-31'];
// The date each record represents, per collection.
const DATE_FIELD = {
  courthouses: null, holidays: 'date', deferral_dates: 'date', summonses: 'service_date', questionnaires: 'created_at',
  service_requests: 'submitted_at', instructions: 'posted_at', attendance: 'date', payments: 'issued_at', notifications: 'created_at',
};
const dayOf = value => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : local(value, TZ).date);
const months = () => {
  const out = [];
  for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) out.push(y + '-' + String(m).padStart(2, '0'));
  return out;
};

async function main() {
  const index = JSON.parse(fs.readFileSync(path.join(app, 'fixtures/evaluation/index.json'), 'utf8'));
  const binding = JSON.parse(fs.readFileSync(path.join(app, 'fixtures/evaluation/binding.json'), 'utf8'));
  const prepared = prepare(app);
  const infra = new Client(prepared.app, 'infra', 'coverage', path.join(prepared.root, 'state'), 'venire-coverage', { registry: prepared.registry });
  const hash = crypto.createHash('sha256');
  const types = Object.fromEntries(Object.keys(DATE_FIELD).map(k => [k, { records: 0, by_month: {}, before: 0, after: 0, dates: new Set() }]));
  const accounts = [];
  try {
    await infra.initialize();
    for (const entry of index.accounts) {
      const text = fs.readFileSync(path.join(app, entry.seed), 'utf8');
      hash.update(entry.seed + '\n' + text);
      const data = JSON.parse(text);
      let snap = await infra.call('env.snapshot');
      const loaded = await infra.call('env.load_seed', { expected_version: snap.version, data, binding, virtual_now: entry.clock });
      if (loaded.status !== 'ready') throw new Error(entry.seed + ': env.load_seed returned ' + JSON.stringify(loaded));
      snap = await infra.call('env.snapshot');
      const held = snap.snapshot.data;
      if (JSON.stringify(held) !== JSON.stringify(data)) throw new Error(entry.seed + ': the runtime holds different data from the seed');
      if (snap.snapshot.virtual_now !== entry.clock) throw new Error(entry.seed + ': the clock is ' + snap.snapshot.virtual_now + ', not ' + entry.clock);
      let count = 0;
      for (const [name, field] of Object.entries(DATE_FIELD)) {
        const t = types[name];
        for (const record of held[name]) {
          count++;
          t.records++;
          if (!field) continue;
          const day = dayOf(record[field]);
          t.dates.add(day);
          if (day < WINDOW[0]) t.before++;
          else if (day > WINDOW[1]) t.after++;
          else t.by_month[day.slice(0, 7)] = (t.by_month[day.slice(0, 7)] || 0) + 1;
        }
      }
      if (count !== loaded.loaded) throw new Error(entry.seed + ': counted ' + count + ' records, the runtime reports ' + loaded.loaded);
      accounts.push({ seed: entry.seed, clock: entry.clock, records: loaded.loaded });
    }
  } finally {
    await infra.close();
    prepared.cleanup();
  }

  const all = months();
  const report = {
    counting_time_zone: TZ, window: WINDOW, loaded_through: 'env.load_seed on the public runtime, read back with env.snapshot',
    dataset_sha256: hash.digest('hex'), accounts: accounts.length, records: accounts.reduce((s, a) => s + a.records, 0),
    clocks: { earliest: accounts.map(a => a.clock).sort()[0], latest: accounts.map(a => a.clock).sort().at(-1) },
    types: Object.fromEntries(Object.entries(types).map(([name, t]) => {
      const dates = [...t.dates].sort();
      return [name, {
        date_field: DATE_FIELD[name], records: t.records,
        ...(DATE_FIELD[name] ? {
          earliest: dates[0] || null, latest: dates.at(-1) || null, distinct_dates: dates.length,
          in_window: all.reduce((s, m) => s + (t.by_month[m] || 0), 0), before_window: t.before, after_window: t.after,
          months_without_records: all.filter(m => !t.by_month[m]), by_month: Object.fromEntries(all.map(m => [m, t.by_month[m] || 0])),
        } : { note: 'Not dated: one court per account.' }),
      }];
    })),
    per_account: accounts,
  };

  const dated = Object.entries(report.types).filter(([, t]) => t.date_field);
  const md = [
    '# Coverage of the evaluation dataset', '',
    'Generated by `node scripts/coverage.cjs --write`. Every account seed in `fixtures/evaluation/` was loaded through `env.load_seed` on the public runtime with its binding and clock, read back with `env.snapshot`, and counted there. Counting time zone: ' + TZ + '. Window: ' + WINDOW.join(' to ') + '.', '',
    '- Accounts: ' + report.accounts + '; records loaded: ' + report.records.toLocaleString('en-US') + ' (the runtime\'s own `loaded` count, matched record by record).',
    '- Clocks: ' + report.clocks.earliest + ' to ' + report.clocks.latest + '.',
    '- Dataset SHA-256 (seed paths and bytes, in index order): `' + report.dataset_sha256 + '`.', '',
    '| Record type | Date field | Records | Earliest | Latest | Distinct dates | In window | Before | After | Months without records |',
    '| --- | --- | ---: | --- | --- | ---: | ---: | ---: | ---: | --- |',
    ...Object.entries(report.types).map(([name, t]) => t.date_field
      ? `| ${name} | ${t.date_field} | ${t.records} | ${t.earliest} | ${t.latest} | ${t.distinct_dates} | ${t.in_window} | ${t.before_window} | ${t.after_window} | ${t.months_without_records.join(', ') || 'none'} |`
      : `| ${name} | none | ${t.records} | | | | | | | one per account |`),
    '', '## Records by month', '',
    '| Month | ' + dated.map(([n]) => n).join(' | ') + ' |', '| --- | ' + dated.map(() => '---:').join(' | ') + ' |',
    ...all.map(m => '| ' + m + ' | ' + dated.map(([, t]) => t.by_month[m]).join(' | ') + ' |'), '',
    'Holidays and deferral dates continue past the window to 30 June 2027, the end of the court year the last order covers, so a summons near the end of 2026 can still be deferred. Months without holidays have no court holiday or recess. The account records come from 40 jurors with one to three summonses each, so a month can pass with no service, instruction or payment anywhere in the dataset; notices, which every step writes, cover every month. The history starts on 2 January 2025 and summonses are issued about six weeks ahead, so the first service dates fall at the end of February 2025.', '',
  ].join('\n');
  console.log(md);
  if (process.argv.includes('--write')) {
    fs.mkdirSync(path.join(app, 'evidence/data'), { recursive: true });
    fs.writeFileSync(path.join(app, 'evidence/data/coverage.json'), JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(path.join(app, 'evidence/data/coverage.md'), md);
  }
}

main().catch(error => { console.error(error.stack || String(error)); process.exitCode = 1; });
