# Test set

The Phase 1 gate: **80% of 50 real menus produce a valid scene on the first pass.** Step B of "Beyond menus" sets the same bar per kind: **80% of 30 real briefs per kind (price list, offer, event, announcement) valid on the first pass, and 95% with zero issues.** When a run covers several kinds, the summary reports each one.

`npm run eval` runs every file in `inputs/` through the brief parser, the layout planner and the text fitter, then reports:

- **First pass valid (the gate).** The brief passed its checks on the first try, it matches `expectations.json`, and every format's first model plan passed the layout rules and the schema. An input that can't become a menu without asking the owner (no dishes, no prices) passes when the brief asks.
- **First pass clean.** As above, and every first plan also fitted with no layout issues: no overflow, no wrapped prices, no undersized QR code, nothing outside the margins or under a story's controls, no hard-to-read text. Issues no layout can fix don't count: a missing price (the owner's to settle), a character the style's fonts lack, a blurry photo.
- **After review, zero issues (the Phase 2 gate: 95% of designs).** Each scene goes through the quality loop: code checks, then the vision critique once they pass, then up to three rounds of fixes. A scene counts when no fixable check issue and no major critique point is left. Issues for the owner (a missing price, a blurry photo) don't count.
- Fallbacks to the rule-based planner, issues still in the final scenes, and token usage.

## Running it on the Gemini free tier

Put your key in `engine/.env` (copy `.env.example`), then run `npm run models` to see which models the key can use. It spends no quota.

One menu costs about 5 to 10 requests:

- 1 for the brief
- 1 per format for the plan
- 1 to 2 per format for the critique
- 0 to 3 per format for fixes

Retries add more. The Flash models allow 20 requests a day each and the Flash Lite models 500, so a 50-menu eval needs one of two approaches:

- **One model for everything:** `npm run eval -- --model "Gemini 3.5 Flash Lite"`. This keeps results comparable and fits in a day.
- **The default chains, over several days:** best model first, then the next as each day's quota runs out. The eval stops when every model is out, and `npm run eval -- --resume` carries on after the reset at midnight Pacific time.

Each result records which model answered each request.

Each live run saves the model's outputs to `out/eval/<id>/responses.json`. `npm run eval -- --replay` re-runs the layout steps on those saved outputs without calling the API. Use it to measure layout changes at no cost.

## What is here now

`inputs/s01`…`s12` are **synthetic**: written for this repo, not taken from real restaurants. Each one covers a different kind of input:

| Input | What it tests |
| --- | --- |
| WhatsApp-style text | Text with no clear structure |
| CSV | Spreadsheet-style input |
| Half/full and 6/12-piece variants | Several prices on one dish |
| Three-size pizza prices | Several prices on one dish |
| No prices | The parser must ask the owner |
| No dishes | The parser must ask the owner |
| Hinglish | Mixed-language input |
| Devanagari | Non-Latin script |
| Add-ons, sold-out dish, menu URL | Add-ons, unavailable dishes, the QR code |
| (V)/(NV) marks | Diet marks |
| 40-dish A4 menu | Long menus |
| 3-dish story | Very short promo |

`inputs/k01`…`k08` are **synthetic** too, two for each new kind:

| Input | Kind | What it tests |
| --- | --- | --- |
| Salon rate card | Price list | Services in sections, short/long variants, two formats |
| Tuition fee chart (CSV) | Price list | Non-food items from a spreadsheet, a one-time fee as a note |
| Diwali sale, Hinglish | Offer | The offer, dates and fine print from a WhatsApp-style message |
| Buy 1 Get 1 café offer | Offer | A link that becomes the QR code, terms as fine print |
| Pottery workshop | Event | Date with year, price, booking link, a seat limit |
| Open mic, Hinglish | Event | Date and time with no year, free entry |
| Holiday hours | Announcement | Several dates and times, a phone number |
| Now hiring | Announcement | A hiring call with walk-in hours |

`inputs/k09`…`k11` cover step C's figures:

| Input | Kind | What it tests |
| --- | --- | --- |
| NGO year in numbers | Stats | Four figures with Indian grouping ("1,84,000") and "₹38 lakh", a donate link |
| Gym members by month | Chart | One measure across five months as a chart, not five stats; a headline that quotes a figure |
| Exam form how-to | Announcement | Numbered steps and a three-column table of deadlines, with a line that titles the table |

For these, `expectations.json` can also give the `kind`, the poster `lines` by type (a line of that type must contain the text; for a figure, any of its parts) and the `url` the QR code should carry.

They are a smoke test of the pipeline. They don't measure the gate.

## What the gate needs

Add 50 real menus as they arrive from owners: a photo transcription, a WhatsApp message, a PDF's text or a spreadsheet export. Add them as they came; don't clean them up. Name each one `r01-<short-name>.txt` and add its expected dish count, plus its section count and formats where clear, to `expectations.json`. Get the owner's permission before committing a menu; remove phone numbers and addresses.

Step B needs 30 real briefs per kind, named `r-<kind>-<nn>-<short-name>.txt`, with at least the expected `kind` in `expectations.json`. Step C needs the same for stat posters and charts, and some briefs with steps or tables in the other kinds. Its number check is automatic: every scene the eval builds is checked for numbers that are not in the content and for bars drawn at the wrong length.
