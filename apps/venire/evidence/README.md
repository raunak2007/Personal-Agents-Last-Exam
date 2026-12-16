# Venire 0.1.0: delivery evidence for the first version

This is the evidence index for the first version of the plan in PR #606 (`proposals/environment/juror-portal.md`), in the format of [`docs/submission-evidence.md`](../../../docs/submission-evidence.md).

**Scope.** The first version covers milestones M1 and M2 and is MCP only. It includes the summons home, questionnaire, orientation, excuse and deferral requests, and reporting status, with their four events and notice records (19 of the 24 planned tools). There is no GUI in this version, so there are no reference or implemented screenshots.

The following are deferred to later milestones, and nothing here claims them:
- service and payment history, the attendance letter and the profile (M3)
- the Mail and Calendar integrations
- the App-owned pages
- the evaluation dataset

**Versions.** Venire 0.1.0 (Core API 1.2.0) on the public runtime 1.6.0 at `main` `02a6c570`, tested with Node.js v26.8.1 on macOS.

## Rerun

From the repository root:

```sh
(cd apps/venire && npm test)
node runtime/cli.cjs verify --app apps/venire --output .artifacts/venire.json
node apps/venire/tests/runtime.check.cjs --output .artifacts/venire-runtime.json
(cd apps/venire && npm run check && npm run example)
```

Saved outputs are in [`reports/`](reports):
- `business-tests.txt`: the business test run, 19 of 19 passed.
- `app-verify.json`: the public verifier, 47 checks plus the business and event-example stages, all passed.
- `runtime-check.json`: the real-MCP runtime check, 35 of 35 passed.

The verifier's `package_sha256` is the digest of every file in `apps/venire` at the time of that run. A rerun on a changed package reports a different value.

## Index

| Workflow / requirement | Scope and pinned versions | Reference screenshots | Implemented sequence / actions | Business and MCP tests | Dependency result / files / receipts | Date report / source mapping | Verdict and remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Home and summonses | Delivered, MCP only. Venire 0.1.0, runtime 1.6.0 | N/A: MCP-only first version | `venire.summons.list` and `venire.summons.get` return status, courthouse, the deadlines (questionnaire due, requests close, documents due, when to check for instructions), questionnaire, orientation and reporting status, deferrals remaining and any open request. `venire.policies.get` returns the rules, the 12 excuse reasons with the documents each needs and the 7 deferral reasons. After the due time with nothing submitted, a summons reads `overdue` and nothing is stored. | Business: "home: ...". Verifier: the read case on `smn-000002`. | N/A: no dependency | Smoke fixture | Passed |
| 1. Questionnaire | Delivered, MCP only | N/A | Save drafts by patch, then certify and submit once. The summons becomes `qualified`, or `disqualified` on a part 1 "no", and one `questionnaire.received` notice is added. Later saves store a new revision. Refusals: `incomplete_questionnaire`, `certification_required`, `already_submitted`, `questionnaire_locked` (after 23:59:59 on the fourth day before service). | Business: the two "questionnaire:" tests. Runtime: submit commits, duplicate `request_id`, `idempotency_conflict`, `stale_version`, `already_submitted`, `questionnaire_locked` on the loaded clock, and the scenario profile's `ids`/`fields` constraint on `venire.questionnaire.save`. | N/A | Smoke fixture | Passed |
| 2. Orientation | Delivered, MCP only | N/A | Certify once after the questionnaire, which adds one `orientation.completed` notice. Refusals: `questionnaire_required`, `certification_required`, `already_completed`. | Business: "orientation: ...". | N/A | Smoke fixture | Passed |
| 3. Excuse | Delivered, MCP only | N/A | Submit with a published reason and the document references that reason needs; one `request.received` notice is added. The court asks for more information, the juror adds documents, and the court grants or denies by `venire.request.decide`. A granted excuse sets `excused`. A `prior_service` excuse is granted at once from this court's attendance records. `age_over_75` is checked against the date of birth. Refusals: `questionnaire_required`, `missing_documents`, `not_eligible`, `request_pending`, `deadline_passed`, `invalid_state`. Documents not sent by their due time read `denied`; the next write stores the denial with the time it fell due and one notice. | Business: the three "excuse:" tests and "requests close ...". Runtime: the lapsed request reads denied untouched, `deadline_passed` on late documents, and the next write stores it once. | N/A: documents are references; the Files App is not called | Smoke fixture | Passed |
| 4. Deferral | Delivered, MCP only | N/A | Options list later court days with seats, by month. Preview quotes; confirm holds a seat and uses the one deferral. A date that fills or changes in between is `date_full` or `quote_changed`. Granted moves the summons and raises `sequence`. Denied or withdrawn gives the seat back but keeps the deferral used. Refusals: `deferral_limit`, `date_full`, `not_available`, `quote_changed`, `deadline_passed`, `request_pending`. | Business: the three "deferral:" tests. Runtime: `date_full` between quote and confirm after a `venire.date.fill` event, confirm holds a seat in one commit, the court grants by event. | N/A | Smoke fixture | Passed |
| 5. Reporting | Delivered, MCP only | N/A | `venire.reporting.message` returns the county message. `venire.status.get` returns `not_posted` (with when to check), `withheld` (questionnaire or orientation not done, no notice), or `posted` with time and room and one `reporting.posted` notice. `not_needed` releases the summons. | Business: "reporting: ...". | N/A | Smoke fixture | Passed |
| Notice records | Delivered as records only | N/A | Every submit, certify, request and court decision adds its notice in the same commit; `venire.notifications.list` reads them. Notices never repeat a request's reason, notes or document names, and each ends with the court's warning about banking details, Social Security numbers and payments. Venire delivers nothing and keeps no delivery status. | Business: "every notice ends with the court's warning ..." and the per-workflow notice checks. Runtime: "one questionnaire.received notice names the summons and the request". | N/A: Mail delivery is deferred | Smoke fixture | Passed |
| History, seed and reset | Delivered | N/A | The fixture's history starts in January 2025 and is replayed through Venire's own handlers. A 2025 summons was answered, oriented and posted. It was attended for four days and paid 55.00 on Friday 14 March 2025 (attendance and payment written by the script, since their events are M3). The current summons for 30 November 2026 was issued on 5 October 2026. `validateSeed` rejects dangling references, non-court days, wrong due times, miscounted deferrals, wrong pay and off-payroll payments. A Task-style seed loads with `env.load_seed`; reset returns to it in two consecutive runs; a second instance in the same run keeps its own data. | Business: "history a Task loads is checked ..." and "the fixture carries history ...". Runtime: the `env.load_seed`, reset and second-instance checks. Verifier: load, invalid history, reset. | N/A | 11 distinct dates from 2025-01-27 to 2026-11-30 on the summons-side records, in America/New_York, all synthetic | Passed |
| Policies and the Infra boundary | Delivered | N/A | The `scenario` profile lists every read and `venire.questionnaire.save`, limited to `smn-000002` and `part2`. The `sandbox` profile lists all 19 tools. Core's `env.*` operations are not on the Agent connection and are refused when guessed. | Runtime: the seven policy checks. Verifier: the Agent boundary checks. | N/A | N/A | Passed |
| History, payments, attendance letter, profile (M3) | Deferred, not claimed | N/A | None in this version | None | N/A | N/A | Not run: milestone M3 |
| Mail integration | Deferred, not claimed | N/A | None: no `messaging.publishes` declaration, no outbound adapter. | None | Not run | N/A | Not run: deferred |
| Calendar integration | Deferred, not claimed | N/A | None: no `venire.summons.export_ics`. | None | Not run | N/A | Not run: deferred |
| App-owned pages | Deferred, not claimed | Planned with the pages | None in this version | None | N/A | N/A | Not run: deferred |
| Evaluation dataset | Deferred, not claimed | N/A | None in this version | None | N/A | The smoke fixture is sparse by design. | Not run: later milestone |

The README's [Where this differs from the proposal text](../README.md#where-this-differs-from-the-proposal-text) lists the three places where the implementation departs from the proposal's wording.
