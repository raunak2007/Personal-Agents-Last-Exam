'use strict';
// What tools return. Views derive anything time-dependent from ctx.virtual_now and never
// store it: a summons past its questionnaire due time reads overdue, and a questionnaire
// that was never submitted reads locked, until a write or event settles what fell due.
const { local } = require('./util.cjs');
const { deadlines, passed, documentsDue, lapsed } = require('./court.cjs');
const { OPEN } = require('./model.cjs');
const { EXCUSE_REASONS, DEFERRAL_REASONS } = require('../scripts/definitions.cjs');

const courthouseOf = (data, summons) => data.courthouses.find(c => c.id === summons.courthouse_id);
const courthouseView = c => ({ id: c.id, name: c.name, county: c.county, address: c.address, jury_office: c.jury_office, assembly_room: c.assembly_room });
const questionnaireOf = (data, summons) => data.questionnaires.find(q => q.summons_id === summons.id) || null;
const submitted = (data, summons) => (questionnaireOf(data, summons) || {}).status === 'submitted';
const openRequest = (ctx, data, summons) => data.service_requests.find(r => r.summons_id === summons.id && OPEN.includes(r.status) && !lapsed(ctx, data, r)) || null;
const latestInstruction = (data, summons) => data.instructions.filter(i => i.summons_id === summons.id).at(-1) || null;

function summonsStatus(ctx, data, summons) {
  if (summons.status === 'issued' && !submitted(data, summons) && passed(ctx, summons.questionnaire_due)) return 'overdue';
  return summons.status;
}

function questionnaireStatus(ctx, data, summons) {
  const q = questionnaireOf(data, summons);
  if (q && q.status === 'submitted') return 'submitted';
  if (passed(ctx, summons.questionnaire_due)) return 'locked';
  return q ? 'draft' : 'not_started';
}

// The answers a submit needs. Part 2's accommodation note and last service date are optional.
const REQUIRED_TOP = ['email', 'date_of_birth', 'mobile_phone'];
const REQUIRED_PART1 = ['county_resident', 'us_citizen', 'age_18_or_older', 'reads_english', 'able_to_serve', 'no_disqualifying_conviction'];
const REQUIRED_PART2 = ['occupation', 'employer_type', 'served_before', 'accommodation_needed'];
function missingAnswers(answers) {
  if (!answers) return [...REQUIRED_TOP, ...REQUIRED_PART1.map(k => 'part1.' + k), ...REQUIRED_PART2.map(k => 'part2.' + k)];
  return [
    ...REQUIRED_TOP.filter(k => answers[k] === null),
    ...REQUIRED_PART1.filter(k => answers.part1[k] === null).map(k => 'part1.' + k),
    ...REQUIRED_PART2.filter(k => answers.part2[k] === null).map(k => 'part2.' + k),
  ];
}

function questionnaireView(ctx, data, summons) {
  const q = questionnaireOf(data, summons);
  return {
    summons_id: summons.id,
    status: questionnaireStatus(ctx, data, summons),
    revision: q ? q.revision : 0,
    answers: q ? q.answers : null,
    missing: missingAnswers(q && q.answers),
    due: summons.questionnaire_due,
    certified_at: q ? q.certified_at : null,
    submitted_at: q ? q.submitted_at : null,
    updated_at: q ? q.updated_at : null,
  };
}

const ORIENTATION_WARNING = 'You must watch the whole juror orientation video and certify it before your service date. Reporting instructions are sent only to jurors who completed the questionnaire and the orientation.';
const orientationView = summons => ({
  summons_id: summons.id,
  status: summons.orientation.status,
  certified_at: summons.orientation.certified_at,
  warning: summons.orientation.status === 'completed' ? null : ORIENTATION_WARNING,
});

const reasonLabel = r => (r.kind === 'excuse' ? EXCUSE_REASONS[r.reason].label : DEFERRAL_REASONS[r.reason]);
function requestView(ctx, data, r) {
  if (lapsed(ctx, data, r)) { const at = documentsDue(data, r); r = { ...r, status: 'denied', decided_by: 'deadline', decided_at: at, updated_at: at }; }
  const date = r.deferral_date_id ? data.deferral_dates.find(d => d.id === r.deferral_date_id) : null;
  return {
    id: r.id, summons_id: r.summons_id, kind: r.kind, reason: r.reason, reason_label: reasonLabel(r), notes: r.notes, documents: r.documents,
    deferral_date: date ? date.date : null, status: r.status, documents_by: r.documents_by, decision_note: r.decision_note, decided_by: r.decided_by,
    submitted_at: r.submitted_at, decided_at: r.decided_at, updated_at: r.updated_at,
  };
}

function instructionView(ctx, data, summons) {
  const i = latestInstruction(data, summons);
  const check = local(deadlines(data, summons).reporting_check_after, data.timezone);
  if (!i) {
    return { status: 'not_posted', instruction: null, report_at: null, room: null, message: null, posted_at: null,
      explanation: 'No reporting instruction has been sent yet. Instructions are sent the Friday before your service date, or at the latest the evening before; check the county reporting message after ' + check.time + ' on ' + check.longDate + '. Until then your service date stands.' };
  }
  if (i.status === 'withheld') {
    return { status: 'withheld', instruction: null, report_at: null, room: null, message: null, posted_at: i.posted_at,
      explanation: 'The court did not send your reporting instruction because the questionnaire or the orientation was not completed. Contact the jury management office.' };
  }
  return { status: 'posted', instruction: i.instruction, report_at: i.report_at, room: i.room, message: i.message, posted_at: i.posted_at,
    explanation: i.instruction === 'report' ? 'Report in person at the time and room given.' : 'Your service is not needed. You do not need to report.' };
}

function summonsView(ctx, data, summons) {
  const open = openRequest(ctx, data, summons), instr = instructionView(ctx, data, summons);
  return {
    id: summons.id, participant_id: summons.participant_id, status: summonsStatus(ctx, data, summons), courthouse: courthouseView(courthouseOf(data, summons)),
    original_service_date: summons.original_service_date, service_date: summons.service_date, report_at: summons.report_at, deadlines: deadlines(data, summons),
    questionnaire_status: questionnaireStatus(ctx, data, summons), orientation_status: summons.orientation.status,
    deferrals_remaining: Math.max(0, data.rules.deferrals_per_summons - summons.deferrals_used), open_request_id: open ? open.id : null,
    reporting_status: instr.status, issued_at: summons.issued_at, updated_at: summons.updated_at,
  };
}
const summonsSummary = (ctx, data, s) => ({ id: s.id, participant_id: s.participant_id, status: summonsStatus(ctx, data, s), service_date: s.service_date, report_at: s.report_at, courthouse_name: courthouseOf(data, s).name });
const notificationView = n => ({ id: n.id, kind: n.kind, created_at: n.created_at, source_object: n.source_object, title: n.title, text: n.text });

module.exports = { courthouseOf, courthouseView, questionnaireOf, submitted, openRequest, summonsStatus, questionnaireStatus, missingAnswers, questionnaireView,
  orientationView, requestView, instructionView, summonsView, summonsSummary, notificationView, reasonLabel, latestInstruction };
