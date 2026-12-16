'use strict';
// A short walk through Venire with the App-only harness: answer the questionnaire, certify
// the orientation, quote and confirm a deferral, let the court grant it and post the
// reporting instruction, record four days of attendance and the Friday payment, then read
// the history, the attendance letter and the calendar export, and update the profile. It starts with the court issuing a second
// summons (examples/scenario.json, the event the public verifier applies). Prints each step's status.
const { fixture } = require('../tests/harness.cjs');
const walk = require('./walk.json');
const scenario = require('./scenario.json'); // the event the public verifier applies

const h = fixture({ logging: false });
let quote = null, n = 0;
console.log(scenario.operation.padEnd(36), h.event(scenario).status);
for (const step of walk.steps) {
  let out;
  if (step.event) out = h.event({ event_id: 'example-' + (++n), at: step.at, operation: step.event, payload: step.payload });
  else out = h.call(step.tool, step.tool === 'venire.deferral.confirm' ? { ...step.args, quote } : step.args);
  if (step.tool === 'venire.deferral.preview') quote = out.quote;
  console.log((step.event || step.tool).padEnd(36), out.status);
}
const status = h.call('venire.status.get', { id: 'smn-000002' });
console.log('\nReport ' + status.instruction.report_at + ' to ' + status.instruction.room + '.');
const paid = h.call('venire.history.get', { summons_id: 'smn-000002' }).totals.paid_cents;
console.log('Paid ' + (paid / 100).toFixed(2) + ' for the service; calendar SEQUENCE ' + h.call('venire.summons.export_ics', { id: 'smn-000002' }).sequence + '.');
console.log(h.call('venire.notifications.list').notifications.length + ' notices in the account.');
