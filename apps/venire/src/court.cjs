'use strict';
// The court's calendar and rules as functions of the stored rules and the clock: court days,
// a summons's deadlines, pay per attended day and the payroll day. No I/O, no wall clock.
const { addDays, localInstant, weekday, ms } = require('./util.cjs');

const isHoliday = (data, date) => data.holidays.some(h => h.date === date);
const isCourtDay = (data, date) => weekday(date) >= 1 && weekday(date) <= 5 && !isHoliday(data, date);

// The questionnaire is due by the end of the day `questionnaire_due_days_before` days before
// the service date. Requests close, and requested documents are due, at the end of the day
// `request_cutoff_days_before` days before it. Everything is in the court's time zone.
function deadlines(data, summons) {
  const r = data.rules;
  const endOf = days => localInstant(addDays(summons.service_date, -days), '23:59:59', data.timezone);
  return {
    questionnaire_due: summons.questionnaire_due,
    requests_close: endOf(r.request_cutoff_days_before),
    documents_due: endOf(r.request_cutoff_days_before),
    reporting_check_after: localInstant(addDays(summons.service_date, -1), r.reporting_check_after_local + ':00', data.timezone),
  };
}
const expectedQuestionnaireDue = (data, serviceDate) =>
  localInstant(addDays(serviceDate, -data.rules.questionnaire_due_days_before), '23:59:59', data.timezone);
const passed = (ctx, instant) => ms(ctx.virtual_now) > ms(instant);

// Pay for the nth attended day (1-based) of one summons.
const dayRate = (data, n) => (n <= data.rules.pay.first_days ? data.rules.pay.first_rate_cents : data.rules.pay.later_rate_cents);

// Age in whole years on a date.
function ageOn(birth, date) {
  const [by, bm, bd] = birth.split('-').map(Number), [y, m, d] = date.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

// Requested documents are due by the time the court gave or the end of the cutoff day,
// whichever comes first.
function documentsDue(data, request) {
  const summons = data.summonses.find(s => s.id === request.summons_id);
  const cutoff = deadlines(data, summons).documents_due;
  return ms(request.documents_by) < ms(cutoff) ? request.documents_by : cutoff;
}
// A request still waiting for documents after they were due reads as denied by the deadline.
const lapsed = (ctx, data, request) => request.status === 'more_info_needed' && passed(ctx, documentsDue(data, request));

module.exports = { documentsDue, lapsed, isHoliday, isCourtDay, deadlines, expectedQuestionnaireDue, passed, dayRate, ageOn };
