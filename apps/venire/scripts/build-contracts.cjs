'use strict';
// Generates schemas/seed.schema.json, schemas/events.schema.json and tools.json from
// scripts/definitions.cjs. Run `npm run build` after editing the definitions.
// `node scripts/build-contracts.cjs --check` fails if a generated file is out of date.
const fs = require('node:fs');
const path = require('node:path');
const { APP, TOOLS, seed, events, obj, int, str } = require('./definitions.cjs');

const root = path.resolve(__dirname, '..');
const version = obj({ epoch: int(1), revision: int(0) });

function tool(t) {
  const input = t.read_only ? t.input : { ...t.input, expected_version: version, request_id: str(100) };
  const success = obj({ status: { enum: ['ok', 'committed'] }, app_id: { const: APP }, version, duplicate: { type: 'boolean' }, ...t.output }, ['duplicate']);
  // Core builds every refusal the same way: a status code, a message and applied: false.
  const refusal = obj({ status: { type: 'string' }, message: { type: 'string' }, applied: { const: false }, version, current_version: version }, ['current_version']);
  return {
    name: t.name,
    description: t.description,
    scope: t.name,
    resource_target: t.target,
    read_only: t.read_only,
    inputSchema: obj(input, t.optional),
    outputSchema: { type: 'object', anyOf: [success, refusal] },
  };
}

function build() {
  const json = value => JSON.stringify(value, null, 2) + '\n';
  return {
    'schemas/seed.schema.json': json(seed),
    'schemas/events.schema.json': json(events),
    'tools.json': json(TOOLS.map(tool)),
  };
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  for (const [file, expected] of Object.entries(build())) {
    const target = path.join(root, file);
    if (check) {
      if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== expected) {
        console.error('Out of date: ' + file + '. Run `npm run build`.');
        process.exitCode = 1;
      }
    } else fs.writeFileSync(target, expected);
  }
  if (!process.exitCode) console.log(check ? 'Generated contracts are up to date.' : 'Wrote seed schema, events schema and tools.json.');
}
module.exports = { build };
