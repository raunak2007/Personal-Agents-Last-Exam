'use strict';
// Workflow 7: the juror's profile. Everything is editable except the name, which only the
// jury management office can change. Residency is a questionnaire answer, so a mailing
// address outside the court's county is refused rather than stored.
const { fail } = require('./util.cjs');
const notices = require('./notices.cjs');
const { log } = require('./diagnostics.cjs');

const FIELDS = ['email', 'mobile_phone', 'mailing_address', 'text_opt_out'];
const LABELS = { email: 'email address', mobile_phone: 'mobile phone', mailing_address: 'mailing address', text_opt_out: 'text-message preference' };
const norm = text => text.trim().toLowerCase();

const get = (ctx, data) => ({ profile: data.profile });

function update(ctx, data, args) {
  const patch = args.patch;
  if ('name' in patch) fail('name_change_by_office', 'Your name can only be changed by the jury management office. Contact the office to correct it.');
  const changed = FIELDS.filter(k => k in patch);
  if (!changed.length) fail('invalid_arguments', 'patch must name at least one of ' + FIELDS.join(', ') + '.');
  if (patch.mailing_address) {
    const counties = new Set(data.courthouses.map(c => norm(c.county)));
    if (!counties.has(norm(patch.mailing_address.county))) {
      fail('outside_jurisdiction', 'The court serves ' + data.courthouses[0].county + ' County only. If you have moved out of the county, say so in the questionnaire or ask the jury management office; it is not a profile change.');
    }
  }
  for (const key of changed) data.profile[key] = structuredClone(patch[key]);
  Object.assign(data.profile, { updated_at: ctx.virtual_now, request_id: args.request_id });
  notices.profileUpdated(ctx, data, changed.map(k => LABELS[k]), { type: 'request', id: args.request_id });
  log(ctx, 'venire.profile.updated', { fields: changed });
  return { profile: data.profile };
}

module.exports = { tools: { 'venire.profile.get': get, 'venire.profile.update': update } };
