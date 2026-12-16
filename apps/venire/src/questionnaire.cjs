'use strict';
// Workflows 1 and 2: the qualification questionnaire and the mandatory orientation. The
// questionnaire comes before anything else in the portal and locks at its due time, four days
// before the service date. Orientation is certified once, after the questionnaire.
const { fail, find, nextId, ms } = require('./util.cjs');
const { passed } = require('./court.cjs');
const { questionnaireOf, submitted, missingAnswers, questionnaireView, orientationView, summonsView } = require('./views.cjs');
const notices = require('./notices.cjs');
const { log } = require('./diagnostics.cjs');

const ENDED = ['excused', 'served', 'released'];
const blank = () => ({
  email: null, date_of_birth: null, mobile_phone: null, text_opt_out: false,
  part1: { county_resident: null, us_citizen: null, age_18_or_older: null, reads_english: null, able_to_serve: null, no_disqualifying_conviction: null },
  part2: { occupation: null, employer_type: null, served_before: null, last_service_date: null, accommodation_needed: null, accommodation_note: null },
});
const qualifies = answers => Object.values(answers.part1).every(v => v === true);

function get(ctx, data, args) {
  return { questionnaire: questionnaireView(ctx, data, find(data.summonses, args.id, 'Summons')) };
}

function save(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  if (ENDED.includes(summons.status)) fail('invalid_state', 'Summons ' + summons.id + ' is ' + summons.status + ' and its questionnaire can no longer change.');
  if (passed(ctx, summons.questionnaire_due)) fail('questionnaire_locked', 'The questionnaire for ' + summons.id + ' was due by ' + summons.questionnaire_due + ' and can no longer be completed online. Contact the jury management office.');
  let q = questionnaireOf(data, summons);
  const { part1 = {}, part2 = {}, ...top } = args.patch;
  const answers = q ? structuredClone(q.answers) : blank();
  Object.assign(answers, top);
  Object.assign(answers.part1, part1);
  Object.assign(answers.part2, part2);
  if (q && q.status === 'submitted') {
    const missing = missingAnswers(answers);
    if (missing.length) fail('incomplete_questionnaire', 'A submitted questionnaire must keep every required answer. Missing: ' + missing.join(', ') + '.');
    Object.assign(q, { answers, revision: q.revision + 1, updated_at: ctx.virtual_now, request_id: args.request_id });
    // A changed qualification answer changes the result while the summons is still undecided.
    if (['qualified', 'disqualified'].includes(summons.status)) {
      const next = qualifies(answers) ? 'qualified' : 'disqualified';
      // The calendar export cancels a disqualified summons, so a change raises its SEQUENCE.
      if (next !== summons.status) Object.assign(summons, { status: next, sequence: summons.sequence + 1 });
    }
    summons.updated_at = ctx.virtual_now;
  } else if (q) {
    Object.assign(q, { answers, updated_at: ctx.virtual_now, request_id: args.request_id });
  } else {
    q = { id: nextId(data.questionnaires, 'qn'), summons_id: summons.id, status: 'draft', revision: 1, answers, certified_at: null, submitted_at: null,
      created_at: ctx.virtual_now, updated_at: ctx.virtual_now, request_id: args.request_id };
    data.questionnaires.push(q);
  }
  log(ctx, 'venire.questionnaire.saved', { summons_id: summons.id, revision: q.revision });
  return { id: summons.id, questionnaire: questionnaireView(ctx, data, summons) };
}

function submit(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  const q = questionnaireOf(data, summons);
  if (q && q.status === 'submitted') fail('already_submitted', 'The questionnaire for ' + summons.id + ' was already submitted. Use venire.questionnaire.save to change an answer before it is due.');
  if (ENDED.includes(summons.status)) fail('invalid_state', 'Summons ' + summons.id + ' is ' + summons.status + '.');
  if (passed(ctx, summons.questionnaire_due)) fail('questionnaire_locked', 'The questionnaire for ' + summons.id + ' was due by ' + summons.questionnaire_due + ' and can no longer be completed online. Contact the jury management office.');
  if (args.certify !== true) fail('certification_required', 'Check the certification that your answers are true before submitting.');
  const missing = missingAnswers(q && q.answers);
  if (missing.length) fail('incomplete_questionnaire', 'Answer every required question before submitting. Missing: ' + missing.join(', ') + '.');
  Object.assign(q, { status: 'submitted', certified_at: ctx.virtual_now, submitted_at: ctx.virtual_now, updated_at: ctx.virtual_now, request_id: args.request_id });
  summons.status = qualifies(q.answers) ? 'qualified' : 'disqualified';
  if (summons.status === 'disqualified') summons.sequence += 1;
  summons.updated_at = ctx.virtual_now;
  notices.questionnaireReceived(ctx, data, summons, { type: 'request', id: args.request_id });
  log(ctx, 'venire.questionnaire.submitted', { summons_id: summons.id, result: summons.status });
  return { id: summons.id, questionnaire: questionnaireView(ctx, data, summons), summons: summonsView(ctx, data, summons) };
}

const orientation = (ctx, data, args) => ({ orientation: orientationView(find(data.summonses, args.id, 'Summons')) });

function certify(ctx, data, args) {
  const summons = find(data.summonses, args.id, 'Summons');
  if (!submitted(data, summons)) fail('questionnaire_required', 'Complete the questionnaire before the orientation.');
  if (summons.orientation.status === 'completed') fail('already_completed', 'The orientation for ' + summons.id + ' is already certified.');
  if (ENDED.includes(summons.status) || summons.status === 'disqualified') fail('invalid_state', 'Summons ' + summons.id + ' is ' + summons.status + ' and needs no orientation.');
  if (args.certify !== true) fail('certification_required', 'Check the certification that you watched the whole orientation video.');
  summons.orientation = { status: 'completed', certified_at: ctx.virtual_now, request_id: args.request_id };
  if (ms(summons.updated_at) < ms(ctx.virtual_now)) summons.updated_at = ctx.virtual_now;
  notices.orientationCompleted(ctx, data, summons, { type: 'request', id: args.request_id });
  log(ctx, 'venire.orientation.certified', { summons_id: summons.id });
  return { id: summons.id, orientation: orientationView(summons) };
}

module.exports = {
  tools: {
    'venire.questionnaire.get': get,
    'venire.questionnaire.save': save,
    'venire.questionnaire.submit': submit,
    'venire.orientation.get': orientation,
    'venire.orientation.certify': certify,
  },
};
