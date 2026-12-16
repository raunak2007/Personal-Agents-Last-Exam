'use strict';
// App-only transaction simulator for the business tests. It mirrors the shape of Core's
// results (status ok or committed, or a refusal with applied: false) so tests read like
// the real interface. It is not a second Core: real permissions, versions, receipts,
// persistence and MCP are checked separately on the public runtime.
const assert = require('node:assert/strict');
const path = require('node:path');
const { compile } = require('./schema-validator.cjs');
const plugin = require('../plugin.cjs');
const app = require('../app.json').app_id;
const tools = require('../tools.json');

const root = path.resolve(__dirname, '..');
const schemas = path.join(root, 'schemas');
const seedValid = compile(require('../schemas/seed.schema.json'), schemas);
const eventValid = compile(require('../schemas/events.schema.json'), schemas);
const input = new Map(tools.map(t => [t.name, compile(t.inputSchema, root)]));
const output = new Map(tools.map(t => [t.name, compile(t.outputSchema, root)]));
const freeze = value => { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); } return value; };

function fixture({ logging = true, seed, clock } = {}) {
  let data = structuredClone(seed || require('../fixtures/minimal.json'));
  let now = clock || require('../fixtures/clock.json').initial_time;
  let revision = 0;
  const binding = require('../fixtures/binding.json');
  const logs = [];
  const context = (role, at = now) => {
    const ctx = { app_id: app, run_id: 'business-test', role, binding: structuredClone(binding), virtual_now: at };
    freeze(ctx.binding);
    if (logging) ctx.log = (step, details = {}) => logs.push({ step, details: structuredClone(details) });
    return Object.freeze(ctx);
  };
  const validate = (value, at = now) => { assert.ok(seedValid(value), 'Data matches the seed schema'); plugin.validateSeed(context('agent', at), value); };
  const refusal = error => {
    if (!error.code) throw error; // a bug, not a business refusal
    return { status: error.code, message: error.message, applied: false, version: { epoch: 1, revision } };
  };
  validate(data);
  return {
    get data() { return structuredClone(data); },
    get now() { return now; },
    get logs() { return structuredClone(logs); },
    context,
    // Stands in for Infra's env.advance_time: moves the clock and calls no handler.
    advance(to) { assert.ok(Date.parse(to) >= Date.parse(now), 'The clock cannot move backwards'); now = to; },
    call(name, args = {}) {
      const tool = tools.find(t => t.name === name);
      assert.ok(tool, 'Known tool: ' + name);
      const full = tool.read_only ? args : { expected_version: { epoch: 1, revision }, request_id: 'req-' + (revision + 1), ...args };
      if (!input.get(name)(full)) return { status: 'invalid_arguments', message: 'Arguments do not match inputSchema', applied: false, version: { epoch: 1, revision } };
      const before = JSON.stringify(data);
      let out;
      try {
        out = plugin.handleTool(context('agent'), structuredClone(data), name, structuredClone(full));
        validate(out.data);
      } catch (error) { return refusal(error); }
      if (tool.read_only) assert.equal(JSON.stringify(out.data), before, name + ' is a read and must not change data');
      else revision++;
      const result = { ...out.result, status: tool.read_only ? 'ok' : 'committed', app_id: app, version: { epoch: 1, revision } };
      assert.ok(output.get(name)(result), 'Result matches outputSchema: ' + name);
      data = out.data;
      return structuredClone(result);
    },
    event(event) {
      assert.ok(eventValid(event), 'Event matches the events schema: ' + event.operation);
      if (Date.parse(event.at) < Date.parse(now)) return { status: 'invalid_event', message: 'The App virtual clock cannot move backwards.', applied: false };
      let next;
      try {
        next = plugin.applyEvent(context('infra', event.at), structuredClone(data), structuredClone(event));
        validate(next, event.at);
      } catch (error) { return refusal(error); }
      data = next; now = event.at; revision++;
      return { status: 'committed', event_id: event.event_id };
    },
  };
}
module.exports = { fixture, eventValid, seedValid };
