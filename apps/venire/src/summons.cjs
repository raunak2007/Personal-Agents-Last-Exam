'use strict';
// The home screen's reads: the juror's summonses and the court's rules, plus workflow 5's
// reporting reads (the county reporting message and the instruction for one summons).
const { find } = require('./util.cjs');
const { summonsView, summonsSummary, courthouseView, instructionView } = require('./views.cjs');
const { EXCUSE_REASONS, DEFERRAL_REASONS } = require('../scripts/definitions.cjs');

function list(ctx, data) {
  const summonses = [...data.summonses].sort((a, b) => (a.service_date > b.service_date ? -1 : a.service_date < b.service_date ? 1 : 0));
  return { summonses: summonses.map(s => summonsSummary(ctx, data, s)) };
}
const get = (ctx, data, args) => ({ summons: summonsView(ctx, data, find(data.summonses, args.id, 'Summons')) });

function policies(ctx, data) {
  return {
    rules: data.rules,
    excuse_reasons: Object.entries(EXCUSE_REASONS).map(([reason, r]) => ({ reason, label: r.label, needs: r.needs, documents_required: r.documents })),
    deferral_reasons: Object.entries(DEFERRAL_REASONS).map(([reason, label]) => ({ reason, label, needs: 'Documents only if the court asks for them', documents_required: 0 })),
    courthouses: data.courthouses.map(courthouseView),
  };
}

function message(ctx, data, args) {
  const courthouse = find(data.courthouses, args.id, 'Courthouse');
  return { courthouse: courthouseView(courthouse), message: courthouse.reporting_message, check_after_local: data.rules.reporting_check_after_local };
}

function status(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  return { summons_id: summons.id, service_date: summons.service_date, report_at: summons.report_at, instruction: instructionView(ctx, data, summons) };
}

module.exports = {
  tools: {
    'venire.summons.list': list,
    'venire.summons.get': get,
    'venire.policies.get': policies,
    'venire.reporting.message': message,
    'venire.status.get': status,
  },
};
