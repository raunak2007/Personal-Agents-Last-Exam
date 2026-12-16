# Venire layout comparison

Measured with the `gui-layout-compare` skill as it is on `main` at `02a6c57`. **Average 0.79 over 3 pairs, pass mark 0.50: pass** ([`layout-compare.txt`](layout-compare.txt), [`report/index.html`](report/index.html), pictures of both sides in `shots-ref/` and `shots-app/`).

## Pairs

| Name | Reference page (original) | Venire page | Score |
| --- | --- | --- | --- |
| `landing` | https://www.njcourts.gov/mjs, the public "Complete Your Questionnaire" page with the portal log-in | `/`, Complete Your Questionnaire | 0.64 |
| `reporting` | https://www.njcourts.gov/jury-reporting-messages/bergen, one county's standing reporting message | `/jurors/reporting`, the Calder County reporting message | 0.91 |
| `excusal` | https://www.njcourts.gov/jurors/excusal-requests, excusal reasons and the documents each needs | `/jurors/excusal-requests`, reached from the portal's Resources menu | 0.81 |

The signed-in My Jury Service pages (tiles, questionnaire, requests, history, profile) are N/A as layout pairs: they need a real participant ID, zip code and last name, so the original cannot be shown without a real summons. Their structure follows the court's public quick reference guide (rev. 4/3/2024); see the evidence index.

## Reference pages

Scripted requests to the three pages get the site's "Security check" page (hCaptcha) instead of the page, so the references were saved by a person: opened in an ordinary signed-out Chrome window on 2026-12-16 and saved as **Webpage, Single File** (MHTML). The MHTML files stay outside the repository, as the skill asks. Each `shots-ref` picture was checked to show the page itself, not a check page. `reporting` carries the site's bot-check script in its markup, but the saved page is the full Bergen message.

```sh
cd apps/venire/evidence/layout
K=../../../../skills/env/skills/gui-layout-compare/scripts
python3 $K/layout_facts.py reference.json --width 1280 --height 900 --browser chrome --settle-ms 1500 --shots shots-ref \
  landing=file:///PATH/landing.mhtml reporting=file:///PATH/reporting.mhtml excusal=file:///PATH/excusal.mhtml
python3 $K/layout_compare.py reference.json candidate.json --title "Venire and My Jury Service" > layout-compare.txt
```

## Differences that remain

- **`landing` list rows.** The original's video instructions are a list of links with download icons, measured as rows of four cells; Venire's "Using the Juror Portal" list has no icons, so it measures no rows.
- **`excusal` rows.** The original lists each reason as a short line; Venire groups each reason with its documents in a panel, three cells across.
- **`reporting` pictures.** 13% against 5%: both pages' only picture is the title band, but Venire's message page is about 1,100 px long against the original's 2,400 px or more, so the same band covers a larger share.
- Style is not scored: Venire's text is a little darker (#1f2933 against #444444) and one pixel larger.

After the references were measured, three changes brought the pages closer to the original: the title band takes a solid navy colour under its picture, so it reads as part of the masthead as the original's does, and is 105 px tall like the original's; the band carries an invented courthouse-and-stripes picture where the original has a photograph; and the sample summons postcard on `landing` is now two pictures, front and back, as on the original, with fictional Calder County details. The average went from 0.67 to 0.79.

## How the Venire side was measured

```sh
node /path/to/serve.cjs            # start({app:'venire', profile:'sandbox'}) on a prepare()d registry, port 4317
python3 $K/layout_facts.py candidate.json --width 1280 --height 900 --browser chrome --settle-ms 1500 --shots shots-app \
  --first "http://127.0.0.1:4317/#access=<token printed by the Host>" \
  landing=http://127.0.0.1:4317/ reporting=http://127.0.0.1:4317/jurors/reporting excusal=http://127.0.0.1:4317/jurors/excusal-requests
```

- App: Venire 0.5.0 on this branch, public runtime 1.6.0 Web Host (`runtime/web/server.cjs`), sandbox profile, the fixture state (virtual time 2026-11-02 09:00 America/New_York). These three pages are public pages and show no juror data.
- Browser: Google Chrome 159.0.8154.59 through Playwright 1.56.0 (Python). Viewport 1280 x 900, settle 1500 ms. This is the viewport of the browser evidence.
- The access token appears only in the `--first` URL, and the facts do not record it.

Venire's measured structure: a 243 px top band (utility bar, masthead and title band), two columns (the section menu and the content), and pictures on the banner and the postcards. On `reporting` and `excusal` it also measures list rows (the message paragraphs and the reason sections).
