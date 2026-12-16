# Venire

Venire is an online juror portal for the invented Calder County court, modelled on the workflows of the New Jersey Courts' *My Jury Service* portal. A juror uses it to answer the qualification questionnaire, certify the orientation video, ask for an excuse or the one deferral, and read the reporting instruction the night before service. The court's side (issuing summonses, filling deferral dates, deciding requests, posting instructions) arrives as Task-scripted events.

This is the first version of the plan in PR #606 (`proposals/environment/juror-portal.md`): milestones M1 and M2, MCP only. The court, juror, county, addresses, phone numbers and participant IDs are all invented. Nothing reproduces a real court's name, seal or contact details.

## Run it

From `apps/venire`:

```sh
npm test                 # business tests against the App, no Core
npm run check            # tools.json, schemas and fixture are up to date
npm run check:runtime    # real MCP sessions through the public runtime
npm run example          # a short scripted walk through the workflows
```

From the repository root:

```sh
node runtime/cli.cjs verify --app apps/venire
```

`npm run build` regenerates `tools.json`, `schemas/seed.schema.json`, `schemas/events.schema.json` and `fixtures/minimal.json` from `scripts/definitions.cjs` and `scripts/build-fixture.cjs`. Edit those two files, never the generated ones.

## What works

Nineteen tools (12 reads, 7 writes) and four events:

| Workflow | Tools | Events |
| --- | --- | --- |
| Home and summonses | `venire.summons.list`, `venire.summons.get`, `venire.policies.get` | `venire.summons.issue` |
| 1. Questionnaire | `venire.questionnaire.get`, `venire.questionnaire.save`, `venire.questionnaire.submit` | |
| 2. Orientation | `venire.orientation.get`, `venire.orientation.certify` | |
| 3. Excuse | `venire.excuse.submit`, `venire.service_requests.list`, `venire.service_requests.get`, `venire.service_requests.add_documents`, `venire.service_requests.withdraw` | `venire.request.decide` |
| 4. Deferral | `venire.deferral.options`, `venire.deferral.preview`, `venire.deferral.confirm` | `venire.date.fill`, `venire.request.decide` |
| 5. Reporting | `venire.reporting.message`, `venire.status.get` | `venire.reporting.post` |
| Notices | `venire.notifications.list` | |

### Rules worth knowing

- **Deadlines** are in the court's time zone. The questionnaire is due by 23:59:59 on the fourth day before the service date. After that, reads say `locked` and saves are refused. Requests close, and documents the court asked for are due, at 23:59:59 on the fifth day before.
- **Order.** Orientation and every service request need a submitted questionnaire. Reporting instructions go only to jurors who did both; otherwise the instruction is stored as `withheld` and no notice is sent.
- **One open request** per summons. **One deferral** per summons. Confirming a deferral holds a seat and uses the deferral at once, even if it is later denied or withdrawn. A denial or withdrawal gives the seat back. A granted deferral moves the summons and raises its `sequence`.
- **Excuse documents.** Each published reason states what it needs (`venire.policies.get`). Reasons that need documents are refused with `missing_documents` if none are attached. `age_over_75` is checked against the date of birth on the questionnaire. `prior_service` is granted at once when this court's attendance records show service within three years. Otherwise it waits for the court like any other request.
- **Documents** are references (`name`, and optionally a Files `file_id`, `version` and `sha256`). Venire never reads file contents.
- **Time-derived state.** There is no scheduler and no clock event. Reads derive `overdue`, `locked` and a lapsed `more_info_needed` (it reads `denied`) from the virtual clock without storing anything. The next write or event stores the lapsed denial, stamped with the time it fell due, and adds one `request.decided` notice.
- **Notices** are records created in the same commit as their cause. They never repeat a request's reason, notes or document names. Each one ends with the court's warning that it never asks for banking details, a Social Security number or a payment.

### Refusal statuses

`not_found`, `invalid_state`, `questionnaire_required`, `incomplete_questionnaire`, `certification_required`, `already_submitted`, `questionnaire_locked`, `already_completed`, `missing_documents`, `not_eligible`, `request_pending`, `deadline_passed`, `deferral_limit`, `date_full`, `not_available`, `quote_changed`, plus Core's `invalid_arguments`, `permission_denied`, `stale_version` and `idempotency_conflict`.

## Data

`fixtures/minimal.json` is one juror (`person-amara`, account `venire-amara`, America/New_York) and the Calder County Courthouse. It holds:

- the court's rules;
- the 2025 to 2027 court holidays;
- weekly Monday deferral dates from December 2026 to May 2027, with seats;
- a 2025 summons (`smn-000001`), answered, oriented, posted, attended 10 to 13 March 2025 and paid 55.00 on Friday 14 March;
- the current summons (`smn-000002`) for Monday 30 November 2026, issued 5 October 2026, with its questionnaire not yet started.

The fixture clock is 2026-11-02 09:00 EST. History is replayed through Venire's own handlers. The 2025 attendance and payment are written by the script, under the court's pay rule ($5 a day for the first three days and $40 a day after), because their events belong to a later milestone.

`fixtures/policies.json` has a `scenario` profile with every read and `venire.questionnaire.save`, which is limited to `smn-000002` and its `part2` field, and a `sandbox` profile with all 19 tools.

## Generated files

`tools.json`, `schemas/seed.schema.json`, `schemas/events.schema.json`, `fixtures/minimal.json` and `fixtures/clock.json`. `npm run check` fails if any of them is out of date.

## Evidence

See [`evidence/README.md`](evidence/README.md).

## Where this differs from the proposal text

- `venire.questionnaire.save` takes `{id, patch}` rather than the answers at the top level, so that Core's policy `fields` constraint can limit which parts a scenario may change.
- The proposal's "age over 75" excuse is checked as age 75 or older on the service date (`rules.excuse_age`), as the court's page words it.
- A summons that is `qualified` or `disqualified` follows later saves of part 1: changing an answer before the due time re-derives the result. The proposal lists only the submit transition.

## Not in this version

M3 and later: `venire.history.get`, `venire.attendance.letter`, `venire.profile.get`, `venire.profile.update`, `venire.summons.export_ics`, the `venire.attendance.record` and `venire.payment.issue` events, the Mail publisher and Calendar export, the App-owned pages and the evaluation dataset.

## License and provenance

MIT (see `LICENSE`). Every record is synthetic, written by `scripts/build-fixture.cjs`. The court rules (deadlines, one deferral, excuse reasons and their documents, pay rates, payroll day) were read from the public help pages of the New Jersey Courts' juror portal. No record, text or image is copied from them.
