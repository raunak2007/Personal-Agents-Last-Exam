# Venire layout comparison: incomplete, the reference capture needs a person

**Result: incomplete.** The three Venire pages are measured. None of the three reference pages could be measured by script, so no pair is scored and there is no average. This is not a pass. The comparison finishes only after someone saves the three reference pages from a normal browser session, as described below.

## Pairs

| Name | Reference page (original) | Venire page | Venire measured | Reference measured |
| --- | --- | --- | --- | --- |
| `landing` | https://www.njcourts.gov/mjs, the public "Complete Your Questionnaire" page with the portal log-in | `/`, Complete Your Questionnaire | yes | no: bot check |
| `reporting` | https://www.njcourts.gov/jury-reporting-messages/bergen, one county's standing reporting message | `/jurors/reporting`, the Calder County reporting message | yes | no: bot check |
| `excusal` | https://www.njcourts.gov/jurors/excusal-requests, excusal reasons and the documents each needs | `/jurors/excusal-requests`, reached from the portal's Resources menu | yes | no: bot check |

The signed-in My Jury Service pages (tiles, questionnaire, requests, history, profile) are N/A as layout pairs: they need a real participant ID, zip code and last name, so the original cannot be shown without a real summons. Their structure follows the court's public quick reference guide (rev. 4/3/2024); see the evidence index.

## What happened

On 2026-12-16 the scripted capture opened each reference URL in Google Chrome 159 through Playwright 1.56.0 at 1280 x 900. All three returned the site's "Security check" page with an hCaptcha checkbox instead of the page. The measuring script did not detect this. Its facts for all three show no top bar, no content and a picture share of 100%, which is the check page. Those facts were discarded and nothing was committed from them. The check was not solved or bypassed.

The same pages open normally in an ordinary Chrome window. They were viewed that way to design the pages.

## To finish it (needs a person)

1. In your own Chrome, open each reference URL above, and pass the security check yourself if it appears.
2. Save each page with **Save as, Webpage, Single File** as `landing.mhtml`, `reporting.mhtml` and `excusal.mhtml`, outside the repository. The skill keeps MHTML out of git. Write down the date.
3. From the repository root, with the pinned dependency (`pip install -r tests/gui_layout_compare/requirements.txt`):

   ```sh
   cd apps/venire/evidence/layout
   python3 ../../../../skills/env/skills/gui-layout-compare/scripts/layout_facts.py reference.json --width 1280 --height 900 --browser chrome --settle-ms 1500 --shots shots-ref \
     landing=file:///PATH/landing.mhtml reporting=file:///PATH/reporting.mhtml excusal=file:///PATH/excusal.mhtml
   python3 ../../../../skills/env/skills/gui-layout-compare/scripts/layout_compare.py reference.json candidate.json --title "Venire and My Jury Service" > layout-compare.txt
   ```

4. Check that each `shots-ref` picture shows the page and not a check page. Then commit `reference.json`, `shots-ref/`, `layout-compare.txt` and `report/`, and put the scores in the evidence index.

`candidate.json` does not need to be measured again unless the pages change.

## How the Venire side was measured

```sh
node /path/to/serve.cjs            # start({app:'venire', profile:'sandbox'}) on a prepare()d registry, port 4317
python3 skills/env/skills/gui-layout-compare/scripts/layout_facts.py candidate.json --width 1280 --height 900 --browser chrome --settle-ms 1500 --shots shots-app \
  --first "http://127.0.0.1:4317/#access=<token printed by the Host>" \
  landing=http://127.0.0.1:4317/ reporting=http://127.0.0.1:4317/jurors/reporting excusal=http://127.0.0.1:4317/jurors/excusal-requests
```

- App: Venire 0.4.0 on this branch, public runtime 1.6.0 Web Host (`runtime/web/server.cjs`), sandbox profile, the fixture state (virtual time 2026-11-02 09:00 America/New_York). These three pages are public pages and show no juror data.
- Browser: Google Chrome 159.0.8154.59 through Playwright 1.56.0 (Python). Viewport 1280 x 900, settle 1500 ms. This is the viewport of the browser evidence.
- The access token appears only in the `--first` URL, and the facts do not record it.

Venire's measured structure: a 138 px top band (utility bar and masthead), two columns (the section menu and the content), and no pictures. On `reporting` and `excusal` it also measures list rows (the message paragraphs and the reason sections).
