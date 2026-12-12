# Photo auto-fill: classification rules

How we want photos read. Add to this as we test. The model only follows a rule once it is in the prompt (`backend/app/services/vision.py`), so each rule has a status.

- **In prompt**: the model is told this today.
- **To add**: agreed from labeling notes, not in the prompt yet.
- **Proposed**: suggested from test results, needs a yes or no.

## Bag counting

| # | Rule | From | Status |
|---|---|---|---|
| C1 | Count filled or partly filled bags and buckets of collected litter. Not loose trash or empty bags. | build | In prompt |
| C2 | Small is about a grocery bag. Large is a kitchen bag or bigger, including contractor bags and buckets. | build | In prompt |
| C3 | Ignore trash that belongs to a public trash can, including its liner. A bag of collected litter placed on or in a can still counts. | cleanup-01, 06, 17 | In prompt |
| C4 | Ignore hands, dog leashes and other things that are not bags of litter. | cleanup-11 | In prompt |
| C5 | Ignore other trash and objects in the background. | cleanup-09-4 | In prompt |
| C6 | A bag that is collapsed or not upright still counts. | cleanup-09-1 | In prompt |
| C7 | A bag still counts when seen from straight above, low in the frame, off center or blurry. Flag it if unsure. | cleanup-08, 09-4, 13 | In prompt |
| C8 | When the size is unclear, count it as small and flag it. Most logged bags are small and close-ups look bigger. | test run 1 | In prompt |

| C9 | A filled bag sitting inside a public can is a collected bag, not the liner. | run 2, cleanup-17 | Proposed |

## Multiple photos

| # | Rule | From | Status |
|---|---|---|---|
| M1 | Photos may show the same bags. Count each physical bag once. | build | In prompt |
| M2 | If one photo is hard to make out, go by the clearer one. | cleanup-15 | In prompt |

Open problem: two photos can be the same bags or different bags from the same cleanup, and sometimes a person cannot tell either (cleanup-15). The model merged cleanup-16 into one bag.

Possible user-facing note, not added to the app yet:

> Show all your bags in one photo if you can. With several photos, check the count.

## Trash report severity

| # | Rule | From | Status |
|---|---|---|---|
| S1 | Low: a few scattered or loose items, a tree bed with a little litter, a single pizza box. | report-03, 05 to 09 | In prompt |
| S2 | Medium: a noticeable pile, or few items that include larger ones such as a bin or bucket. | report-04 | In prompt |
| S3 | High: bulky items (shelf, mattress), hazards, or a large dump. | report-01 | In prompt |
| S4 | High: many full bags, especially with some ripped open. | report-10 | In prompt |
| S5 | Ignore leaves. | report-02 | In prompt |
| S6 | Ignore bricks and stones that are part of the setting. | report-05 | In prompt |

## Test runs

Run from `backend/`: `.venv/Scripts/python -m scripts.vision_eval` (billed). Labels are in `vision-test-photos/labels.md`, full answers in `vision-test-photos/results/`.

| Run | Date | Model | Cleanups exact | Cleanup bag total right | Severity | Cost |
|---|---|---|---|---|---|---|
| 1 (baseline) | 2026-12-12 | Sonnet 5.5 | 8 of 15 | 13 of 15 | 9 of 10 | $0.24 |
| 2 (C3 to C8, M2, S1 to S6) | 2026-12-12 | Sonnet 5.5 | 12 of 15 | 13 of 15 | 10 of 10 | $0.24 |

Photo by photo report: `vision-test-photos/results/report-2026-12-12.md` (local only).

The rules came from these photos, so expect lower accuracy on new ones.

Run 2 misses:

- cleanup-09-1: silver insulated bag read as large (flagged unclear).
- cleanup-16: two bags still read as one (flagged unclear).
- cleanup-17: your bag inside a public can read as the liner, so nothing counted (see C9). New in run 2.

Run 1 misses:

- Small bag read as large: cleanup-05, 09-1, 12, 15, 17 (all flagged unclear, see C8).
- Wrong total: cleanup-01 (extra bag from a trash can, see C3), cleanup-16 (two bags read as one).
- Severity: report-10 read as medium, labeled high (see S4).
- Not run: cleanup-10 (iPhone HEIC file the script cannot open; the app converts these on upload).

Only one large-bag photo was tested, so large-bag accuracy is still unknown.
