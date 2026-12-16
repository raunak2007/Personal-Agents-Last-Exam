# Record kinds: Venire, mirroring New Jersey Judiciary My Jury Service

Collected: 16 December 2026, 01:44 to 01:58 PST, from my own browser session. Seeds: the 40 account seeds in `fixtures/evaluation/` (listed in `fixtures/evaluation/index.json`). The public records they share are also listed once in `fixtures/evaluation/court-catalog.json`.
Window: 2025-01-01 to 2026-12-31. Counting timezone: America/New_York.

| Record kind | Public? | Time-sensitive? | Source IDs / URLs | Collected locally | In the seed | Real / mixed / filled / synthetic | Reason if synthetic |
| --- | --- | --- | --- | ---: | ---: | --- | --- |
| County courts and their reporting messages (`courthouses`) | yes | yes | `court-reporting-pages`, https://www.njcourts.gov/jury-reporting-messages/ | 22 pages | 21 (one per account seed) | 0 / 21 / 0 / 0 | |
| Court holidays and recess days (`holidays`) | yes | no | `court-calendar-orders`, the court-year orders for 2024-25, 2025-26 and 2026-27, and the two day-after-Thanksgiving orders | 62 days on 5 pages | 48 (all in every account seed) | 48 / 0 / 0 / 0 | |
| Deferral dates and seats | no | no | | | 24,120 | 0 / 0 / 0 / 24,120 | Shown only inside a signed-in juror account |
| Summonses | no | no | | | 97 | 0 / 0 / 0 / 97 | A juror's own summons |
| Questionnaires | no | no | | | 89 | 0 / 0 / 0 / 89 | A juror's own answers; people invented |
| Excuse and deferral requests | no | no | | | 48 | 0 / 0 / 0 / 48 | A juror's own requests and the court's decisions |
| Reporting instructions | no | no | | | 53 | 0 / 0 / 0 / 53 | Sent to one juror |
| Attendance days | no | no | | | 124 | 0 / 0 / 0 / 124 | A juror's own service |
| Payments | no | no | | | 49 | 0 / 0 / 0 / 49 | A juror's own pay |
| Notices | no | no | | | 454 | 0 / 0 / 0 / 454 | Sent to one juror |

The private counts are rows summed over the 40 seeds. A record ID such as `smn-000001` recurs across accounts, so `labels.json` has one `synthetic` label for each ID.

Local collection, per record kind (written by `collect_stats.py` into `real-data.json`):

- `courthouses`: 22 records from 22 raw files, 153,821 bytes, all `court-reporting-pages`, collected 2026-12-16. SHA-256 of the sorted file list with sizes: `35f8c4b5f668b2fada8e90966641bf64d9fd9c0cd2f0d687e7f5619a8a51aaee`.
- `holidays`: 62 dated days from 5 raw files, 5,112 bytes, all `court-calendar-orders`, collected 2026-12-16. The days run from July 2024 to June 2027. SHA-256: `6e9077e4147365fa237d33eccc0adcc2aecc4f08831716ed37f7fc3c2d94e66e`.

The site's bot check refuses scripted requests, so every page was read in a normal browser session and saved as page text, one file per page. `robots.txt` allows these paths. A local script turned the parsed facts into `data/counties.json` and `data/court-calendar.json`. It stays on my machine with the raw pages, because it holds the real-to-fictional county mapping. Publishing it would undo the anonymisation.

How the seed was chosen from the local collection: every county page became one fictional court, in page order. The State Grand Jury page was collected but not used, because it is a statewide panel, not a county court. Account *i* belongs to court *i* mod 21, so every court serves one or two accounts. Every legal holiday, Judicial College day and recess day from 1 January 2025 to 30 June 2027 was kept. The 2024 dates were dropped.

The product's own count for the same query: 21 county pages under `/jury-reporting-messages/` on 16 December 2026, the same as the 21 courts.

Anonymisation and leak scans:

- Each fictional court keeps its page's facts: office hours, how and when instructions are released, questionnaire lead time, orientation, parking (free, validated, shuttle), security screening and video jury selection. Those facts are rewritten in Venire's words. The `mixed` label names the replaced fields: name, county, address, phone, email, assembly room and the rewritten message, plus the office hours where the page gave none (13 courts, which get the statewide 8:30 to 16:30).
- `collect_stats.py` searched for 228 real values taken from the pages: county names, phone numbers in both forms, emails, links, street addresses, judges' names, towns and building names. It found 0 in the catalogue, and 0 in a second run over the catalogue plus all 40 account seeds.
- `check_real_data.py` also scans every string in its seeds itself, for phone numbers outside 555-01xx, email addresses and links outside example domains, and the product's domain. It passes on both manifests.
- The ten-digit participant IDs are invented and use the 555-01xx digits, so the phone scan stays meaningful.

Advisory notes and exceptions:

- `courthouses` is marked time-sensitive, because reporting messages change. The catalogue carries the collection day as its clock, so the report shows no freshness note. The accounts that use these courts are another matter: 31 of the 40 account clocks are more than 31 days from 16 December 2026, back to March 2025, and would raise the advisory if the public kinds were checked per seed. Those accounts replay a history at an earlier clock against messages collected later. The facts kept (hours, release practice, parking) are standing arrangements rather than dated notices, so the drift is small, but a reviewer may prefer a Task to use the twelve November and December 2026 clocks when the reporting message matters.
- The court calendar replaces the statutory holidays the proposal planned to fill, so `holidays` is `real` throughout.
- The checker counts rows, so the public kinds are checked once over the catalogue (`real-data.json`). The private kinds are checked over the account seeds (`real-data-accounts.json`). A business test asserts that every account's court and calendar equal the catalogue's, field for field.

Examples drawn by the check: `examples/ch-rowan.png`, `examples/ch-eldridge.png` and `examples/hol-2025-11-26.png`. `examples/ch-calder.png` is extra and shows the smoke fixture's county. In the county pictures the saved page's names, places, phones, emails, links, streets and room numbers are masked.

The full-window coverage and loading evidence is in `coverage.md`.
