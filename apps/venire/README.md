# Venire

Venire is an online juror portal for the invented Calder County court, modelled on the workflows of the New Jersey Courts' *My Jury Service* portal. A juror uses it to answer the qualification questionnaire, certify the orientation video, ask for an excuse or the one deferral, read the reporting instruction the night before service, look up past service and pay, print an attendance letter, keep a profile current and put the service date in a calendar. The court's side (issuing summonses, filling deferral dates, deciding requests, posting instructions, recording attendance, running the Friday payroll) arrives as Task-scripted events.

This implements the plan in PR #606 (`proposals/environment/juror-portal.md`) through milestone M4: the 24 tools over MCP, the App-owned pages, and the Mail publisher for its notices. The court, juror, county, addresses, phone numbers and participant IDs are all invented. Nothing reproduces a real court's name, seal or contact details.

## Run it

From `apps/venire`:

```sh
npm test                 # business tests against the App, no Core
npm run check            # tools.json, schemas and fixture are up to date
npm run check:runtime    # real MCP sessions through the public runtime
npm run check:integrations  # notices delivered to Mail 1.3.0 through Infra Messaging
npm run check:browser    # the pages in Chromium (needs `npm ci` at the repository root)
npm run example          # a short scripted walk through the workflows
```

From the repository root:

```sh
node runtime/cli.cjs verify --app apps/venire
```

`npm run build` regenerates `tools.json`, `schemas/seed.schema.json`, `schemas/events.schema.json` and `fixtures/minimal.json` from `scripts/definitions.cjs` and `scripts/build-fixture.cjs`. Edit those two files, never the generated ones.

## What works

Twenty-four tools (16 reads, 8 writes) and six events:

| Workflow | Tools | Events |
| --- | --- | --- |
| Home and summonses | `venire.summons.list`, `venire.summons.get`, `venire.policies.get` | `venire.summons.issue` |
| 1. Questionnaire | `venire.questionnaire.get`, `venire.questionnaire.save`, `venire.questionnaire.submit` | |
| 2. Orientation | `venire.orientation.get`, `venire.orientation.certify` | |
| 3. Excuse | `venire.excuse.submit`, `venire.service_requests.list`, `venire.service_requests.get`, `venire.service_requests.add_documents`, `venire.service_requests.withdraw` | `venire.request.decide` |
| 4. Deferral | `venire.deferral.options`, `venire.deferral.preview`, `venire.deferral.confirm` | `venire.date.fill`, `venire.request.decide` |
| 5. Reporting | `venire.reporting.message`, `venire.status.get` | `venire.reporting.post` |
| 6. Service and payment history | `venire.history.get`, `venire.attendance.letter` | `venire.attendance.record`, `venire.payment.issue` |
| 7. Profile | `venire.profile.get`, `venire.profile.update` | |
| 8. Notices and calendar | `venire.notifications.list`, `venire.summons.export_ics` | |

### Mail

Venire is a send-only publisher on Mail 1.3.0's `channel.email` receive contract (`urn:pale:email-message:2`, operation `mail.receive_notification`). `contribution/contribution.json` declares one `messaging.publishes` entry, `schemas/router-message.schema.json` is a byte-identical copy of Mail's wire schema, and `src/publisher.cjs` turns a notice record into the wire message. A trusted runner passes it to `router.publish`; Venire never calls Mail and stores no delivery status.

- The message ID is `venire-<epoch>-<notice id>`. Notice IDs start again after a reset, so the epoch of the Venire version the notice was read at keeps two messages apart, the form Mail's own publisher uses.
- The message carries the notice's title and text as stored. Notices never repeat a request's reason, notes or document names, so Mail holds no more than the portal shows.
- A rejected message (`recipient_not_authorized`, `recipient_unavailable`) leaves Mail unchanged and the run goes on. A result the router marks `stop_run` (an unknown acknowledgement, `receiver_rejected`) stops publishing at that notice: inspect Mail before retrying the same message.
- Mail is a run-assembly App, not a dependency. `tests/integration.check.cjs` loads Mail with an empty mailbox owned by the juror in Venire's binding and checks the committed, duplicate, unknown-recipient and no-grant cases.

### Rules worth knowing

- **Deadlines** are in the court's time zone. The questionnaire is due by 23:59:59 on the fourth day before the service date. After that, reads say `locked` and saves are refused. Requests close, and documents the court asked for are due, at 23:59:59 on the fifth day before.
- **Order.** Orientation and every service request need a submitted questionnaire. Reporting instructions go only to jurors who did both; otherwise the instruction is stored as `withheld` and no notice is sent.
- **One open request** per summons. **One deferral** per summons. Confirming a deferral holds a seat and uses the deferral at once, even if it is later denied or withdrawn. A denial or withdrawal gives the seat back. A granted deferral moves the summons and raises its `sequence`.
- **Excuse documents.** Each published reason states what it needs (`venire.policies.get`). Reasons that need documents are refused with `missing_documents` if none are attached. `age_over_75` is checked against the date of birth on the questionnaire. `prior_service` is granted at once when this court's attendance records show service within three years. Otherwise it waits for the court like any other request.
- **Documents** are references (`name`, and optionally a Files `file_id`, `version` and `sha256`). Venire never reads file contents.
- **Time-derived state.** There is no scheduler and no clock event. Reads derive `overdue`, `locked` and a lapsed `more_info_needed` (it reads `denied`) from the virtual clock without storing anything. The next write or event stores the lapsed denial, stamped with the time it fell due, and adds one `request.decided` notice.
- **Attendance and pay.** `venire.attendance.record` takes court days on or after the service date, not later than the event, after the last recorded day, and only once the court has told the juror to report. Pay follows the day's place in the summons's attendance: $5 a day for days 1 to 3 and $40 a day from day 4. `service_complete: true` marks the summons `served`.
- **Payroll.** `venire.payment.issue` runs only on a Friday that is not a court holiday, only for days that are recorded and not yet paid, and only for exactly the pay due for them; anything else is `invalid_event`. It adds one `payment.issued` notice.
- **Profile.** Email, mobile phone, mailing address and the text opt-out are editable. The name is not (`name_change_by_office`), and a mailing address outside the court's county is `outside_jurisdiction`: moving away is a questionnaire answer. Each update adds one `profile.updated` notice.
- **Calendar export.** `venire.summons.export_ics` returns one VEVENT in the subset Calendar 1.3.0's `calendar.import_ics` accepts: UTC times from the report time for nine hours, UID `<summons id>@venire.pale.example`, and the summons's `sequence`. The sequence rises whenever the export would change: a granted deferral, a granted excuse, a disqualification or its reversal, a release, or a moved report time. An excused, disqualified or released summons exports as `STATUS:CANCELLED`, so importing each export in turn creates, moves and then cancels one event.
- **Notices** are records created in the same commit as their cause. They never repeat a request's reason, notes or document names. Each one ends with the court's warning that it never asks for banking details, a Social Security number or a payment.

### Refusal statuses

`not_found`, `invalid_state`, `questionnaire_required`, `incomplete_questionnaire`, `certification_required`, `already_submitted`, `questionnaire_locked`, `already_completed`, `missing_documents`, `not_eligible`, `request_pending`, `deadline_passed`, `deferral_limit`, `date_full`, `not_available`, `quote_changed`, `no_attendance`, `name_change_by_office`, `outside_jurisdiction`, plus Core's `invalid_arguments`, `permission_denied`, `stale_version` and `idempotency_conflict`.

## Pages

`gui/` holds the pages, declared in `contribution/gui.json` (`pale.web`: page `gui/index.html`, controller `gui/app.js`, `root: gui`, `spa: true`). Start them with the public Web Host:

```sh
node -e "require('./runtime/web/server.cjs').start({app:'venire', registry:require('./runtime/prepare.cjs').prepare('apps/venire').registry}).then(h=>console.log(h.accessUrl))"
```

Open the printed access link. To log in, use the details on the sample summons: Participant ID `0004471029`, zip code `08891`, last name `Lindqvist`.

The layout follows the court's portal. The public site has a masthead, a section menu on the left and the page in the middle. The portal has a left navigation with a Resources menu, a Contact us panel, and tiles that appear in the order the court opens them (questionnaire first, then orientation, requests and reporting). The name, county, court, contact details and all text are Venire's own. No seal, logo or wording is taken from the original.

| Route | Page | Tools |
| --- | --- | --- |
| `/` | Complete Your Questionnaire: log-in and where to find the details | `venire.summons.list`, `venire.profile.get`, `venire.summons.get` |
| `/jurors/reporting` | County reporting message | `venire.reporting.message` |
| `/jurors/excusal-requests`, `/jurors/rescheduling-requests` | Excuse reasons and documents; deferral reasons and steps | `venire.policies.get` |
| `/jurors/contact` | Jury management office contact list | `venire.summons.get` |
| `/portal` | Home: Contact us, alerts, tiles, summons, latest notice | `venire.summons.get`, `venire.notifications.list` |
| `/portal/questionnaire/{required,part-1,part-2,review}` | The questionnaire in four steps, certify and Accept | `venire.questionnaire.get`, `.save`, `.submit` |
| `/portal/orientation` | Orientation chapters and certification | `venire.orientation.get`, `.certify` |
| `/portal/requests`, `/new`, `/new/review`, `/{id}` | Requests; Excuse (reason, documents, notes) or Deferral (month, date, reason, notes, review); detail with documents and withdraw | `venire.service_requests.*`, `venire.excuse.submit`, `venire.deferral.*` |
| `/portal/reporting` | This summons's instruction, the county message, Add to calendar | `venire.status.get`, `venire.reporting.message`, `venire.summons.export_ics` |
| `/portal/history` | Payment history, payments, service history, attendance letters | `venire.history.get`, `venire.attendance.letter` |
| `/portal/profile`, `/edit` | Personal and service information; Modify (name read-only) | `venire.profile.get`, `.update` |
| `/portal/resources`, `/portal/notices` | Resource links and the excuse reason table; notices | `venire.policies.get`, `venire.notifications.list` |

How the pages work:

- They call only the Host's `POST /api/call` on the Agent connection, so they get the same tools, policy and refusals an agent gets, and they have no route of their own. A refusal is shown in the court's words, and the form stays as it was.
- Writes carry the last version the page read as `expected_version`, and a new `request_id`. If the answer is lost, the same request is sent once more, and Core returns the stored result. A change made elsewhere in the meantime makes the write fail with `stale_version`. The page then shows the current data instead of overwriting it.
- The page keeps only the signed-in summons and an unsent service request for the tab (`sessionStorage`), so reload, Back, Forward and direct links work. Sign out clears both.
- The Host's content policy allows no inline script or style, so all styling is in `gui/style.css`. Icons are text glyphs, because the GUI contract disables SVG in pages.

## Data

`fixtures/minimal.json` is one juror (`person-amara`, account `venire-amara`, America/New_York) and the Calder County Courthouse. It holds:

- the court's rules;
- the 2025 to 2027 court holidays;
- weekly Monday deferral dates from December 2026 to May 2027, with seats;
- a 2025 summons (`smn-000001`), answered, oriented, posted, attended 10 to 13 March 2025 and paid 55.00 on Friday 14 March;
- the current summons (`smn-000002`) for Monday 30 November 2026, issued 5 October 2026, with its questionnaire not yet started.

The fixture clock is 2026-11-02 09:00 EST. All history, the 2025 attendance and payroll included, is replayed through Venire's own handlers: the script sends `venire.attendance.record` for 10 to 13 March 2025 and `venire.payment.issue` on Friday 14 March 2025, and the App computes the pay.

`fixtures/policies.json` has a `scenario` profile with every read and `venire.questionnaire.save`, which is limited to `smn-000002` and its `part2` field, and a `sandbox` profile with all 24 tools. The scenario profile includes the four new reads (`venire.history.get`, `venire.attendance.letter`, `venire.profile.get`, `venire.summons.export_ics`) but not `venire.profile.update`.

### Evaluation dataset

`fixtures/evaluation/` holds 40 juror accounts, each a seed that loads on its own through `env.load_seed` with `fixtures/evaluation/binding.json` and the clock listed in `fixtures/evaluation/index.json`. Clocks run from March 2025 to the end of December 2026; twelve fall in November and December 2026, when the county pages were collected. Each account has one to three summonses with histories that cover served service with weekly pay, deferrals granted or denied at the document deadline, excuses granted, denied, withdrawn or granted from the court's own records, released and withheld instructions, disqualification, missed summonses and questionnaires left as drafts. The latest summons is caught wherever the clock stops it.

The 21 county courts come from `data/counties.json`. The 21 county reporting pages of the real portal were saved by hand and read for facts: office hours, how and when reporting instructions are released, the questionnaire lead time, orientation, parking (free, validated, shuttle), security screening and video jury selection. Those facts are rewritten in Venire's words. The county, town, street, building, room, phone, email and judge names are all replaced, and no page text is kept. The court calendar in `data/court-calendar.json` is the state supreme court's court-year orders for January 2025 to June 2027: legal holidays, the Statewide Judicial College days, the December recess and the day after Thanksgiving. Every account carries its court and the whole calendar, exactly as `fixtures/evaluation/court-catalog.json` lists them once. Deferral dates with seats cover every court day to 30 June 2027. Everything inside an account is generated by `scripts/generate-dataset.cjs` (seed 20261216) and replayed through Venire's handlers, with `validateSeed` and the seed schema checked after every step. The text is templated, not model output. Sources and transformations are in `contribution/dataset.json`. The real-data evidence is in `evidence/data/` and the coverage report is in `evidence/data/coverage.md`.

```sh
npm run dataset         # regenerate fixtures/evaluation/ and evidence/data/labels.json
npm run check:coverage  # load every account through env.load_seed and count what the runtime holds
```

## Generated files

`tools.json`, `schemas/seed.schema.json`, `schemas/events.schema.json`, `fixtures/minimal.json`, `fixtures/clock.json`, everything in `fixtures/evaluation/`, `evidence/data/labels.json` and the declared parts of the two real-data manifests. `npm run check` fails if any of them is out of date.

## Evidence

See [`evidence/README.md`](evidence/README.md).

## Where this differs from the proposal text

- `venire.questionnaire.save` takes `{id, patch}` rather than the answers at the top level, so that Core's policy `fields` constraint can limit which parts a scenario may change.
- The proposal's "age over 75" excuse is checked as age 75 or older on the service date (`rules.excuse_age`), as the court's page words it.
- A summons that is `qualified` or `disqualified` follows later saves of part 1: changing an answer before the due time re-derives the result. The proposal lists only the submit transition.
- The proposal names STATUS:CANCELLED for an excused summons only. Venire also cancels disqualified and released (`not_needed`) summonses, and raises `sequence` on those status changes and on a moved report time. Without that, Calendar would see the same SEQUENCE with different content and refuse it as `sequence_conflict`.
- `venire.attendance.record` also needs a posted `report` instruction and refuses days at or before the last recorded day, so that the day numbering behind the pay rule never changes after the fact. `venire.history.get` takes an optional `summons_id` and returns a `service_history` list derived from the stored records.
- `venire.profile.update` takes `{patch}`, like the questionnaire save, and its schema accepts `name` only so the App can answer `name_change_by_office` rather than a generic schema error.
- The proposal's message ID is `venire-` plus the notice ID. It is `venire-<epoch>-<notice id>` here, the form Mail's publisher took in #288, because notice IDs start again after a reset.
- The `stop_run` cases (an unknown acknowledgement, `receiver_rejected`) are checked against a stand-in router in the business tests, not against real Mail, which cannot be made to return them in an ordinary run.
- The pages' log-in checks the Participant ID, zip code and last name against the fixture and has no CAPTCHA. It is a local session, not an account.
- The original plays the orientation video in the page. Venire lists its chapters and keeps the certification, because the GUI contract disables remote media.
- Documents are named references typed into the request. There is no upload, because Venire stores references and never reads file contents.
- The original sends notices by email and text. Venire also lists them on a Notices page in the portal.
- The proposal planned to fill court holidays from the state's statutory holidays, because I had not found a published court calendar. The state supreme court does publish one, as court-year orders, so the dataset uses it and labels it `real`. It differs from the statute: there is no Lincoln's Birthday, and it adds the Judicial College days and the year-end recess. `fixtures/minimal.json` keeps its hand-written statutory calendar, because the business tests use its dates.
- Every account seed carries its court and the calendar, so the public kinds are checked once, over `fixtures/evaluation/court-catalog.json` (`evidence/data/real-data.json`). The private kinds are checked over the 40 account seeds (`evidence/data/real-data-accounts.json`). `check_real_data.py` counts rows, so checking the public kinds in every seed would count each collected page once per account.
- Participant IDs are ten digits, as on the real portal. Invented ones use the digits of the fictional 555-01xx phone block, because the real-data check reads any other ten-digit number as a phone number.
- Thirteen of the 21 county pages give no office hours. For those courts the statewide 8:30 to 16:30 is used, and the label names `jury_office.hours` as a changed field.

## Not in this version

A scored layout comparison: the original's pages show scripted browsers a bot check, so the reference side waits for a capture by a person (`evidence/layout/README.md`). Venire sends Calendar nothing itself; the runtime check imports its exports into Calendar 1.3.0 to show they are accepted.

## License and provenance

MIT (see `LICENSE`). Every record is synthetic, written by `scripts/build-fixture.cjs`. The court rules (deadlines, one deferral, excuse reasons and their documents, pay rates, payroll day) were read from the public help pages of the New Jersey Courts' juror portal. No record, text or image is copied from them.
