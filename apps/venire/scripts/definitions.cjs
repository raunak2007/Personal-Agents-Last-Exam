'use strict';
// Single source for Venire's record shapes, event payloads and tool catalog.
// scripts/build-contracts.cjs turns this into schemas/seed.schema.json,
// schemas/events.schema.json and tools.json. Edit here, then run `npm run build`.
// Only keywords supported by the PALE schema validator are used.

const APP = 'venire';

// ---- building blocks ----------------------------------------------------------------------
const str = (max = 200, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const id = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$' };
const dateTime = { type: 'string', format: 'date-time' };
const date = { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' };
const int = (minimum = 0, maximum) => (maximum === undefined ? { type: 'integer', minimum } : { type: 'integer', minimum, maximum });
const bool = { type: 'boolean' };
const oneOfValues = (...values) => ({ enum: values });
const nullable = schema => ({ anyOf: [schema, { type: 'null' }] });
const obj = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter(k => !optional.includes(k)),
  additionalProperties: false,
});
const list = (items, extra = {}) => ({ type: 'array', items, maxItems: 5000, ...extra });
const requestId = str(100);

// ---- vocabularies --------------------------------------------------------------------------
// Excuse reasons and the documents each needs, from the court's published list. `documents`
// is how many document references a submit must carry; 0 means the reason is checked from
// records Venire already holds (date of birth, prior service).
const EXCUSE_REASONS = {
  active_military: { documents: 1, label: 'Active duty in the military', needs: 'a copy of orders, a letter from your commanding officer or an ID card showing an active-duty assignment' },
  volunteer_first_responder: { documents: 1, label: 'Active volunteer fire, first aid or rescue squad member', needs: "a letter from your captain on the company's letterhead or a current ID card showing active volunteer status" },
  financial_hardship: { documents: 1, label: 'Severe financial hardship', needs: 'the certification in support of a financial hardship excuse, showing household income, what your employer pays during jury service and the impact on your household' },
  full_time_teacher: { documents: 1, label: 'Full-time teacher with no substitute available', needs: 'a letter from your school superintendent' },
  healthcare_caregiver: { documents: 1, label: 'Health care worker caring for a person with a disability', needs: 'a letter from your employer that your continued presence is essential to that person\'s treatment' },
  medical: { documents: 1, label: 'Medical condition unlikely to change within a year', needs: 'the physician certification in support of a medical excuse' },
  age_over_75: { documents: 0, label: 'Age 75 or older (this summons only)', needs: 'your date of birth, taken from your questionnaire' },
  minor_child_care: { documents: 1, label: 'Personal obligation to care for a minor child', needs: 'the certification of your personal obligation to care for a minor child' },
  dependent_care: { documents: 1, label: 'Sole caregiver of a sick, aged or infirm dependent', needs: 'a letter from a doctor that you are the only caregiver and your presence is essential' },
  nursing_mother: { documents: 1, label: 'Nursing or expressing milk for a child one year old or younger', needs: 'the certification for nursing or expressing mothers' },
  specialized_healthcare: { documents: 2, label: 'Provider of highly specialized technical health care services', needs: 'a copy of your license and a letter from your employer that no one else can do your work' },
  prior_service: { documents: 0, label: 'Jury service in this county within the last three years', needs: 'the date you served, checked against this court\'s records' },
};
const DEFERRAL_REASONS = {
  medical: 'Temporary medical inability to serve',
  transportation: 'Unable to secure transportation',
  out_of_area_trip: 'Temporarily outside of the area: business or vacation trip',
  out_of_area_student: 'Temporarily outside of the area: college student',
  out_of_area_other: 'Temporarily outside of the area: other',
  emergency: 'Emergency',
  employment: 'Employment: probationary period, staff shortage or other conflict',
};
const SUMMONS_STATUS = ['issued', 'qualified', 'disqualified', 'deferred', 'excused', 'served', 'released'];
const SUMMONS_VIEW_STATUS = [...SUMMONS_STATUS, 'overdue'];
const REQUEST_STATUS = ['submitted', 'more_info_needed', 'granted', 'denied', 'withdrawn'];
const EMPLOYER_TYPES = ['private', 'public', 'self_employed', 'not_employed', 'student', 'retired'];
const NOTICE_KINDS = ['summons.issued', 'questionnaire.received', 'orientation.completed', 'request.received', 'request.decided',
  'reporting.posted', 'payment.issued', 'profile.updated'];
const SOURCE_OBJECT_TYPES = ['summons', 'service_request', 'payment', 'profile'];

// ---- records -------------------------------------------------------------------------------
const address = obj({ line1: str(120), line2: str(120, 0), city: str(80), county: str(80), postal_code: { type: 'string', pattern: '^[0-9]{5}$' } });
const courthouse = obj({
  id,
  name: str(120),
  county: str(80),
  address: str(200),
  jury_office: obj({ hours: str(200), email: str(120), phone: str(40) }),
  assembly_room: str(200),
  reporting_message: str(20000),
});
const holiday = obj({ id, date, name: str(120) });
const deferralDate = obj({ id, courthouse_id: id, date, report_at: dateTime, seats_left: int(0, 1000) });
const profile = obj({
  name: str(120),
  email: nullable(str(200)),
  mobile_phone: nullable(str(40)),
  mailing_address: address,
  text_opt_out: bool,
  updated_at: dateTime,
  request_id: nullable(requestId),
});
const orientation = obj({ status: oneOfValues('not_completed', 'completed'), certified_at: nullable(dateTime), request_id: nullable(requestId) });
const summons = obj({
  id,
  participant_id: { type: 'string', pattern: '^[0-9]{10}$' },
  courthouse_id: id,
  status: oneOfValues(...SUMMONS_STATUS),
  original_service_date: date,
  service_date: date,
  report_at: dateTime,
  questionnaire_due: dateTime,
  deferrals_used: int(0, 1),
  sequence: int(0),
  orientation,
  issued_at: dateTime,
  updated_at: dateTime,
});
// Part 1 holds the statutory qualifications; part 2 the court's other questions.
const part1Fields = { county_resident: bool, us_citizen: bool, age_18_or_older: bool, reads_english: bool, able_to_serve: bool, no_disqualifying_conviction: bool };
const part2Fields = {
  occupation: str(120),
  employer_type: oneOfValues(...EMPLOYER_TYPES),
  served_before: bool,
  last_service_date: nullable(date),
  accommodation_needed: bool,
  accommodation_note: str(1000, 0),
};
const nullableFields = fields => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, k === 'last_service_date' ? v : nullable(v)]));
const answers = obj({
  email: nullable(str(200)),
  date_of_birth: nullable(date),
  mobile_phone: nullable(str(40)),
  text_opt_out: bool,
  part1: obj(nullableFields(part1Fields)),
  part2: obj(nullableFields(part2Fields)),
});
const questionnaire = obj({
  id,
  summons_id: id,
  status: oneOfValues('draft', 'submitted'),
  revision: int(1),
  answers,
  certified_at: nullable(dateTime),
  submitted_at: nullable(dateTime),
  created_at: dateTime,
  updated_at: dateTime,
  request_id: nullable(requestId),
});
// A document is a reference, normally taken from Files: its ID, immutable version and SHA-256.
const documentRef = obj({
  name: str(200),
  file_id: nullable(id),
  version: nullable(int(1)),
  sha256: nullable({ type: 'string', pattern: '^[0-9a-f]{64}$' }),
}, ['file_id', 'version', 'sha256']);
const storedDocument = obj({ name: str(200), file_id: nullable(id), version: nullable(int(1)), sha256: nullable({ type: 'string', pattern: '^[0-9a-f]{64}$' }), added_at: dateTime });
const serviceRequest = obj({
  id,
  summons_id: id,
  kind: oneOfValues('excuse', 'deferral'),
  reason: oneOfValues(...new Set([...Object.keys(EXCUSE_REASONS), ...Object.keys(DEFERRAL_REASONS)])),
  notes: str(2000, 0),
  documents: list(storedDocument, { maxItems: 20 }),
  deferral_date_id: nullable(id),
  status: oneOfValues(...REQUEST_STATUS),
  documents_by: nullable(dateTime),
  decision_note: str(1000, 0),
  decided_by: nullable(oneOfValues('court', 'records', 'deadline')),
  quoted_at: nullable(dateTime),
  submitted_at: dateTime,
  decided_at: nullable(dateTime),
  updated_at: dateTime,
  request_id: nullable(requestId),
});
const instruction = obj({
  id,
  summons_id: id,
  status: oneOfValues('posted', 'withheld'),
  instruction: oneOfValues('report', 'not_needed'),
  report_at: nullable(dateTime),
  room: nullable(str(200)),
  message: str(2000),
  posted_at: dateTime,
});
const attendanceDay = obj({ id, summons_id: id, date, pay_cents: int(0), status: oneOfValues('due', 'paid'), payment_id: nullable(id) });
const payment = obj({ id, summons_id: id, days: list(date, { minItems: 1, maxItems: 200, uniqueItems: true }), amount_cents: int(1), issued_at: dateTime });
const sourceObject = obj({ object_type: oneOfValues(...SOURCE_OBJECT_TYPES), object_id: id });
const notification = obj({
  id,
  kind: oneOfValues(...NOTICE_KINDS),
  created_at: dateTime,
  source_object: sourceObject,
  title: str(200),
  text: str(20000),
  cause: obj({ type: oneOfValues('request', 'event', 'seed', 'deadline'), id: str(100) }),
});
const rules = obj({
  questionnaire_due_days_before: int(0, 60),
  request_cutoff_days_before: int(0, 60),
  deferrals_per_summons: int(0, 5),
  prior_service_years: int(1, 10),
  excuse_age: int(18, 120),
  pay: obj({ first_days: int(0, 30), first_rate_cents: int(0), later_rate_cents: int(0) }),
  payroll_weekday: int(0, 6),
  reporting_check_after_local: { type: 'string', pattern: '^[0-2][0-9]:[0-5][0-9]$' },
});

// Every collection of ID-bearing records, in the order records() reports them.
const COLLECTIONS = {
  courthouses: courthouse,
  holidays: holiday,
  deferral_dates: deferralDate,
  summonses: summons,
  questionnaires: questionnaire,
  service_requests: serviceRequest,
  instructions: instruction,
  attendance: attendanceDay,
  payments: payment,
  notifications: notification,
};

const seed = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Venire juror account, court catalog and history',
  ...obj({
    account_id: str(100),
    owner_person_id: str(100),
    timezone: str(64),
    rules,
    profile,
    ...Object.fromEntries(Object.entries(COLLECTIONS).map(([name, record]) => [name, list(record)])),
  }),
};

// ---- events --------------------------------------------------------------------------------
const eventId = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$' };
const EVENTS = {
  'venire.summons.issue': obj({
    summons: obj({ id, participant_id: summons.properties.participant_id, service_date: date, courthouse_id: id, report_at: dateTime, questionnaire_due: dateTime }),
  }),
  'venire.date.fill': obj({ date_id: id, courthouse_id: id, seats_left: int(0, 1000) }),
  'venire.request.decide': obj({
    service_request_id: id,
    decision: oneOfValues('granted', 'denied', 'more_info_needed'),
    documents_by: nullable(dateTime),
    note: str(1000, 0),
  }),
  'venire.reporting.post': obj({
    summons_id: id,
    instruction: oneOfValues('report', 'not_needed'),
    report_at: nullable(dateTime),
    room: nullable(str(200)),
    message: str(2000),
  }),
  'venire.attendance.record': obj({ summons_id: id, days: list(date, { minItems: 1, maxItems: 60, uniqueItems: true }), service_complete: bool }),
  'venire.payment.issue': obj({ summons_id: id, payment_id: id, days: list(date, { minItems: 1, maxItems: 200, uniqueItems: true }), amount_cents: int(1) }),
};
const events = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Events Venire accepts through env.apply_event',
  type: 'object',
  oneOf: Object.entries(EVENTS).map(([operation, payload]) => obj({ event_id: eventId, at: dateTime, operation: { const: operation }, payload })),
};

// ---- views returned by tools ---------------------------------------------------------------
const courthouseView = obj({ id, name: str(120), county: str(80), address: str(200), jury_office: courthouse.properties.jury_office, assembly_room: str(200) });
const deadlines = obj({ questionnaire_due: dateTime, requests_close: dateTime, documents_due: dateTime, reporting_check_after: dateTime });
const instructionView = obj({
  status: oneOfValues('not_posted', 'posted', 'withheld'),
  instruction: nullable(oneOfValues('report', 'not_needed')),
  report_at: nullable(dateTime),
  room: nullable(str(200)),
  message: nullable(str(2000)),
  posted_at: nullable(dateTime),
  explanation: str(500),
});
const summonsView = obj({
  id,
  participant_id: summons.properties.participant_id,
  status: oneOfValues(...SUMMONS_VIEW_STATUS),
  courthouse: courthouseView,
  original_service_date: date,
  service_date: date,
  report_at: dateTime,
  deadlines,
  questionnaire_status: oneOfValues('not_started', 'draft', 'submitted', 'locked'),
  orientation_status: oneOfValues('not_completed', 'completed'),
  deferrals_remaining: int(0, 5),
  open_request_id: nullable(id),
  reporting_status: oneOfValues('not_posted', 'posted', 'withheld'),
  issued_at: dateTime,
  updated_at: dateTime,
});
const summonsSummary = obj({ id, participant_id: summons.properties.participant_id, status: oneOfValues(...SUMMONS_VIEW_STATUS), service_date: date, report_at: dateTime, courthouse_name: str(120) });
const answersPatch = obj({
  email: nullable(str(200)),
  date_of_birth: nullable(date),
  mobile_phone: nullable(str(40)),
  text_opt_out: bool,
  part1: obj(nullableFields(part1Fields), Object.keys(part1Fields)),
  part2: obj(nullableFields(part2Fields), Object.keys(part2Fields)),
}, ['email', 'date_of_birth', 'mobile_phone', 'text_opt_out', 'part1', 'part2']);
const questionnaireView = obj({
  summons_id: id,
  status: oneOfValues('not_started', 'draft', 'submitted', 'locked'),
  revision: int(0),
  answers: nullable(answers),
  missing: list(str(80), { maxItems: 50 }),
  due: dateTime,
  certified_at: nullable(dateTime),
  submitted_at: nullable(dateTime),
  updated_at: nullable(dateTime),
});
const orientationView = obj({ summons_id: id, status: oneOfValues('not_completed', 'completed'), certified_at: nullable(dateTime), warning: nullable(str(300)) });
const requestView = obj({
  id,
  summons_id: id,
  kind: oneOfValues('excuse', 'deferral'),
  reason: serviceRequest.properties.reason,
  reason_label: str(200),
  notes: str(2000, 0),
  documents: list(storedDocument, { maxItems: 20 }),
  deferral_date: nullable(date),
  status: oneOfValues(...REQUEST_STATUS),
  documents_by: nullable(dateTime),
  decision_note: str(1000, 0),
  decided_by: nullable(oneOfValues('court', 'records', 'deadline')),
  submitted_at: dateTime,
  decided_at: nullable(dateTime),
  updated_at: dateTime,
});
const dateOption = obj({ date_id: id, date, month: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}$' }, report_at: dateTime, seats_left: int(1, 1000) });
const deferralQuote = obj({
  summons_id: id,
  date_id: id,
  service_date: date,
  report_at: dateTime,
  courthouse_id: id,
  courthouse_name: str(120),
  seats_left: int(0, 1000),
  deferrals_remaining: int(0, 5),
  requests_close: dateTime,
  quoted_at: dateTime,
});
const reasonList = list(obj({ reason: str(60), label: str(200), needs: str(300), documents_required: int(0, 5) }), { maxItems: 30 });
const notificationView = obj({ id, kind: oneOfValues(...NOTICE_KINDS), created_at: dateTime, source_object: sourceObject, title: str(200), text: str(20000) });
const documentsInput = list(documentRef, { maxItems: 10 });
const attendanceView = obj({ id, summons_id: id, date, pay_cents: int(0), status: oneOfValues('due', 'paid'), payment_id: nullable(id), paid_on: nullable(date) });
const HISTORY_KINDS = ['summons_issued', 'questionnaire_submitted', 'orientation_completed', 'request_submitted', 'request_decided', 'reporting_instruction', 'attended', 'payment_issued'];
const historyEntry = obj({ date, summons_id: id, kind: oneOfValues(...HISTORY_KINDS), text: str(500) });
const letter = obj({ summons_id: id, participant_id: summons.properties.participant_id, name: str(120), courthouse_name: str(120), days: list(date, { minItems: 1, maxItems: 200 }), issued_on: date, text: str(4000) });
const profilePatch = obj({ name: str(120), email: nullable(str(200)), mobile_phone: nullable(str(40)), mailing_address: address, text_opt_out: bool },
  ['name', 'email', 'mobile_phone', 'mailing_address', 'text_opt_out']);

// ---- tools ---------------------------------------------------------------------------------
// input: properties of the call (writes get request_id and expected_version added).
// optional: input properties that may be omitted. output: properties of a successful result.
const read = (name, description, target, input, optional, output) => ({ name: APP + '.' + name, description, read_only: true, target, input, optional, output });
const write = (name, description, target, input, optional, output) => ({ name: APP + '.' + name, description, read_only: false, target, input, optional, output });
const ACCOUNT = 'current account';
const SUMMONS = 'summons id in current account';
const REQUEST = 'service request id in current account';
const TOOLS = [
  // Home and summonses
  read('summons.list', 'List this juror\'s summonses, newest service date first, with their status as of now. A summons whose questionnaire was not submitted by its due time reads overdue.',
    ACCOUNT, {}, [], { summonses: list(summonsSummary, { maxItems: 100 }) }),
  read('summons.get', 'Read one summons: service date, report time, courthouse, deadlines (questionnaire due, requests close, documents due), questionnaire, orientation and reporting status, deferrals remaining and any open request.',
    SUMMONS, { id }, [], { summons: summonsView }),
  read('policies.get', 'Read the court\'s rules: deadlines, the one deferral, pay per day, payroll day, the excuse reasons with the documents each needs and the deferral reasons. Changes nothing.',
    ACCOUNT, {}, [], { rules, excuse_reasons: reasonList, deferral_reasons: reasonList, courthouses: list(courthouseView, { maxItems: 50 }) }),
  // Questionnaire
  read('questionnaire.get', 'Read the qualification questionnaire for a summons: answers so far, which required answers are missing, its due time and whether it is not started, draft, submitted or locked.',
    SUMMONS, { id }, [], { questionnaire: questionnaireView }),
  write('questionnaire.save', 'Save answers to the questionnaire for a summons. patch may hold email, date_of_birth, mobile_phone, text_opt_out, part1 and part2; given fields replace stored ones. Saving a submitted questionnaire stores a new revision. Refused with questionnaire_locked after the due time (four days before the service date).',
    SUMMONS, { id, patch: answersPatch }, [], { id, questionnaire: questionnaireView }),
  write('questionnaire.submit', 'Certify and submit the questionnaire once. certify must be true. Moves the summons to qualified, or to disqualified when a part 1 answer is no. Refused with incomplete_questionnaire, certification_required, already_submitted or questionnaire_locked.',
    SUMMONS, { id, certify: bool }, [], { id, questionnaire: questionnaireView, summons: summonsView }),
  // Orientation
  read('orientation.get', 'Read whether the mandatory juror orientation for a summons is completed. Reporting instructions go only to jurors who completed both the questionnaire and the orientation.',
    SUMMONS, { id }, [], { orientation: orientationView }),
  write('orientation.certify', 'Certify that the juror watched the whole orientation video for a summons. certify must be true. Refused with questionnaire_required before the questionnaire is submitted and already_completed after.',
    SUMMONS, { id, certify: bool }, [], { id, orientation: orientationView }),
  // Juror service requests
  read('service_requests.list', 'List excuse and deferral requests, oldest first. summons_id narrows to one summons.',
    ACCOUNT, { summons_id: id }, ['summons_id'], { requests: list(requestView, { maxItems: 200 }) }),
  read('service_requests.get', 'Read one excuse or deferral request, its documents and the court\'s decision.',
    REQUEST, { id }, [], { request: requestView }),
  read('deferral.options', 'List the dates a summons can be deferred to, grouped by month: later court days at its courthouse that still have seats. A date with no seats is not listed.',
    SUMMONS, { id }, [], { summons_id: id, deferrals_remaining: int(0, 5), requests_close: dateTime, options: list(dateOption, { maxItems: 400 }) }),
  read('deferral.preview', 'Quote a deferral of a summons to one date: new service date and report time, courthouse, seats left, deferrals remaining and when requests close. Stores nothing.',
    SUMMONS, { id, date_id: id }, [], { quote: deferralQuote }),
  write('excuse.submit', 'Submit an excuse request for a summons with one published reason and the document references that reason needs. A prior-service excuse is granted at once when this court\'s records show service within three years. Refused with questionnaire_required, request_pending, deadline_passed, not_eligible or missing_documents.',
    SUMMONS, { id, reason: oneOfValues(...Object.keys(EXCUSE_REASONS)), documents: documentsInput, notes: str(2000, 0) }, ['documents', 'notes'],
    { id, request: requestView, summons: summonsView }),
  write('deferral.confirm', 'Request the one deferral of a summons to the quoted date, with a reason and optional notes and documents. quote is the unchanged result of venire.deferral.preview. Holds a seat on that date and uses the deferral, even if the court later denies it. Refused with deferral_limit, date_full, not_available, quote_changed, deadline_passed, request_pending or questionnaire_required.',
    SUMMONS, { id, date_id: id, reason: oneOfValues(...Object.keys(DEFERRAL_REASONS)), notes: str(2000, 0), documents: documentsInput, quote: deferralQuote }, ['notes', 'documents'],
    { id, request: requestView, summons: summonsView }),
  write('service_requests.add_documents', 'Add the documents the court asked for to a request that needs more information. Returns it to submitted. Refused with invalid_state unless more information was asked for, and deadline_passed after documents are due.',
    REQUEST, { id, documents: { ...documentsInput, minItems: 1 } }, [], { id, request: requestView }),
  write('service_requests.withdraw', 'Withdraw a request the court has not decided. A withdrawn deferral releases its seat but still counts as the one deferral.',
    REQUEST, { id }, [], { id, request: requestView }),
  // Reporting
  read('reporting.message', 'Read the standing county reporting message of a courthouse: office hours, assembly room, parking and screening, and the local time after which to check for instructions the night before service.',
    'courthouse id', { id }, [], { courthouse: courthouseView, message: str(20000), check_after_local: str(5) }),
  read('status.get', 'Read the reporting instruction for a summons: report in person at a time and room, service not needed, not posted yet, or withheld because the questionnaire or orientation is not done.',
    SUMMONS, { id }, [], { summons_id: id, service_date: date, report_at: dateTime, instruction: instructionView }),
  // Service and payment history
  read('history.get', 'Read the service and payment history: each attended day with the pay for it and whether it was paid, the payments issued, totals, and the service history (summons issued, questionnaire submitted, orientation completed, requests, reporting instructions, attendance, payments) oldest first. summons_id narrows to one summons.',
    ACCOUNT, { summons_id: id }, ['summons_id'],
    { attendance: list(attendanceView, { maxItems: 2000 }), payments: list(payment, { maxItems: 500 }), totals: obj({ paid_cents: int(0), due_cents: int(0) }), service_history: list(historyEntry) }),
  read('attendance.letter', 'Read the attendance letter for a summons: the days the juror attended, at which courthouse, as a letter dated today. Refused with no_attendance when no day of attendance is recorded.',
    SUMMONS, { id }, [], { letter }),
  // Profile
  read('profile.get', 'Read the juror\'s profile: name, email, mobile phone, mailing address and the text-message opt-out.',
    ACCOUNT, {}, [], { profile }),
  write('profile.update', 'Update the juror\'s profile. patch may hold email, mobile_phone, mailing_address and text_opt_out; given fields replace stored ones. The name can only be changed by the jury management office (name_change_by_office), and a mailing address outside the court\'s county is refused (outside_jurisdiction): moving away is a questionnaire answer, not a profile edit.',
    ACCOUNT, { patch: profilePatch }, [], { profile }),
  // Notices and calendar
  read('summons.export_ics', 'Export a summons\'s service date as one iCalendar VEVENT in UTC, with a stable UID and a SEQUENCE that rises whenever the date, time or status changes, so importing each export into a calendar creates, moves or cancels one event. A summons that no longer needs the juror (excused, disqualified or not needed) exports as STATUS:CANCELLED. Changes nothing.',
    SUMMONS, { id }, [], { summons_id: id, uid: str(200), sequence: int(0), event_status: oneOfValues('CONFIRMED', 'CANCELLED'), ics: str(4000) }),
  // Notices
  read('notifications.list', 'List the notices Venire has created for this account, oldest first. They stay readable here whether or not mail delivery happened.',
    ACCOUNT, {}, [], { notifications: list(notificationView) }),
];

module.exports = { APP, COLLECTIONS, EXCUSE_REASONS, DEFERRAL_REASONS, NOTICE_KINDS, EVENTS, TOOLS, seed, events, obj, int, str };
