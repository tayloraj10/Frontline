# Photo auto-fill for Log Cleanup and Report Trash

Scoped 2026-12-11. Phases 1 and 2 built 2026-12-12 on branch `photo-autofill`.

First accuracy run done 2026-12-12, results and rules in `photo-autofill-classification-rules.md`. Still to do: tune the prompt, test large bags, then the rollout below. Migration 184 is applied locally.

Rollout: admins only at first (`vision_autofill_public` = 0).

Decided 2026-12-12:

- Reports get severity only (low, medium, high). No size details and no `problem_reports` migration.
- Analysis runs only when the user taps a button (Group & Bags step, and "How bad is it?" step). Changed 2026-12-12 from running as soon as a photo was added.
- Don't present it as an AI feature in app copy or release notes. When announced, say it can work out bags and severity from photos.

Where the build differs from the plan below:

- Photos are resized to 2048 px on the long edge, and the default model is Sonnet 5.5 (first pick, to be checked in the accuracy test).
- Suggestions are not yet stored next to the submitted values (see Points integrity).

## Goal

The user snaps a photo, we pre-fill the form, they check it and submit. Nothing is ever submitted automatically, and manual entry always works.

## Recommendation

- Send the photo to a Claude vision model from our FastAPI backend. No model training, no new native plugin.
- Build one shared vision service. The Instagram flyer prefill can use it later.
- Test accuracy on real photos before building any UI. Bag size from a single photo is the main risk.

## How the flows work today

**Log Cleanup** (`ContributionPanel.tsx`)

- Guided steps: How & Where, Photo & Notes, Group & Bags. The photo already comes before the bag fields, so it fits.
- Points basis: small/large bags, granular bag types, pounds, or countable item.
- Bag types come from the admin-editable `bag_types` table (5 gal bucket, grocery plastic, grocery paper, 13 gal kitchen, 30 gal plastic, 30 gal paper lawn, 40-80 gal contractor).
- Photos upload at submit time, at full size.

**Report Trash** (same file)

- Steps: Snap the trash, Where is it?, How bad is it?
- The only judgement field is severity (low/medium/high). It also sets how long a claimant has to post the after photo.

## What we can fill in

| Field | Expected quality | Notes |
|---|---|---|
| Number of bags | Good when bags are separate and visible | Piles hide bags. Treat as a minimum. |
| Large vs small | Good | This is the `size_class` we already have. |
| Exact bag type | Not filled | Out of scope for now (decided 2026-12-12). Only small and large counts are filled. |
| Pounds | Do not estimate | Not reliable, and it feeds points. |
| Countable items (butts) | Do not estimate | Too small and too many. |
| Report severity | Good | Matches the three descriptions already in the UI. |

## Design

```
photo taken -> downscale -> upload to R2 -> POST /api/vision/... -> suggestions -> user edits -> submit
```

**Backend**

- `app/services/vision.py`: one function that takes an image URL, a prompt and a Pydantic schema, and returns a validated result.
- `POST /api/vision/cleanup` and `POST /api/vision/trash-report`.
- `ANTHROPIC_API_KEY` in `app/core/config.py` and Railway. This is the first LLM use in the app.
- Only two sizes are counted, small (grocery bag) and large (kitchen bag or bigger), matching the Small/Large bags fields.
- Use structured outputs (`client.messages.parse()`), handle a refusal, and time out quickly.

Cleanup response:

```json
{ "small_bags": 1, "large_bags": 3, "unclear": false, "note": "Some bags may be hidden behind others." }
```

Report response:

```json
{ "trash_visible": true, "severity": "medium", "note": "" }
```

**Frontend**

- Start the analysis only when the user taps the button. Never block the Next button on it.
- Reuse the uploaded URL at submit so the photo is not uploaded twice.
- Resize to about 1568 px on the long edge first. This cuts upload time and cost.
- Cleanup: fill the Small bags and Large bags counts, and show "Filled from your photo, please check".
- Report: preselect severity with the same label.
- Never overwrite a field the user already edited.
- Prompt the user to photograph the bags. Before/after scenery photos will not give a count.
- Multiple photos: analyze them in one request and tell the model they may show the same bags.

Capture already works through `PhotoCaptureInput` on web and native, and the apps load the live site, so this should not need a store release.

## Model and cost

Rough estimates for one downscaled photo, to be confirmed in the accuracy test.

| Model | Per photo | Per 1,000 photos |
|---|---|---|
| Claude Opus 5.5 | about $0.02 | about $20 |
| Claude Sonnet 5.5 (default) | about $0.01 | about $10 |
| Claude Haiku 5.5 | under $0.001 | under $1 |

Run all three on the same test photos and pick from the results.

## Guards

- Require a signed-in user (`require_user` in `app/core/auth.py`; the frontend helper is `lib/fastapiAuth.ts`).
- Accept only image URLs under our own R2 bucket.
- Per-user daily cap and a global daily cap. This needs a small usage table.
- On/off switch in `game_settings`.
- Set a spend limit in the Claude Console.
- Disclose in the privacy policy that photos are processed by Anthropic, and check the App Store and Play data disclosures.

## Points integrity

The suggestion is only a starting value, and the user can change it, same as typing it today. Store the suggestion next to the submitted values (`cleanups.metrics_detail`). That shows how accurate we are and lets admins spot large mismatches. Do not auto-reject or auto-award from the AI result.

## Phases

| Phase | Work | Rough size |
|---|---|---|
| 0 | Accuracy test: 50 to 100 labeled photos, a script that runs each model, a results table | 1 day |
| 1 | Vision service, cleanup endpoint, guards, cleanup UI | 2 to 3 days |
| 2 | Report severity | under 1 day |
| 3 | Flyer prefill on the same service | separate task |

Suggested bar for leaving phase 0: large/small counts within 1 bag on most photos, and severity agreeing with your own rating on most photos. Test photos and labels are in `vision-test-photos/` (git-ignored, real users' photos).

## Open questions

1. Should tracked route photos be analyzed too? Suggested: not yet.

## Railway setup

Only the backend API service needs this.

| Variable | Value | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | A key created just for production | Required. Without it production returns 503 and the form stays manual. |
| `VISION_MODEL` | Leave unset | Defaults to `claude-sonnet-5-5`. |

- `R2_PUBLIC_URL` and `ENVIRONMENT=production` are existing settings. Check both are set, since auto-fill only accepts photos under that R2 URL.
- `anthropic` is already in `backend/requirements.txt`, so there is no extra install step.
- In the Claude Console, give the production key its own workspace with a monthly spend limit. A local key should be separate.
- No Vercel variables.

## Rollout

### Stage 1: admins only

- `vision_autofill_enabled` = 1, `vision_autofill_public` = 0.
- The PR needs the `no-release-notes` label, since users see nothing yet.
- Use it on real cleanups and reports for a week or two. Note where the counts or severity are wrong.
- Run the accuracy test on the labeled prod photos.

### Stage 2: before opening to everyone

1. **Consent prompt (to build).** Apple guideline 5.1.2(i) requires clear disclosure and explicit permission before personal data goes to third-party AI. Show it the first time a user taps the button, before anything is sent, and store the answer on the profile. Declining leaves the form manual. The backend should refuse analysis without it.
2. **Privacy policy** (`PrivacyContent.tsx`, draft below).
3. **Version bump.** Change `CURRENT_PRIVACY_VERSION` in `frontend/src/lib/legal.ts`. This makes every user accept again, so ship it together with the other items.
4. **App Store Connect.** Review the App Privacy answers for photos.
5. **Play Data safety.** A service provider acting on our behalf is not counted as "sharing". Confirm Anthropic's commercial terms fit that, and review the photo answers.
6. **Release note** bullet in `release-notes.json`.
7. **Store suggestions next to submitted values** (see Points integrity), so accuracy can be tracked with real users.
8. **Daily caps.** Currently 10 per user and 100 overall, and the form shows each person how many they have left. Measured 2026-12-12: about $0.011 per cleanup request and $0.008 per report, so the overall cap is about $1 a day.

### Stage 3: cutover

Turn on `vision_autofill_public` in admin Game Settings. To roll back, turn it off. `vision_autofill_enabled` = 0 turns it off for admins too.

### Draft language

Not legal-reviewed. Not on the site yet.

Consent prompt:

> **Fill this in from your photo?**
> To suggest bag counts and severity, we send your photo to Anthropic, an AI company. Please avoid photos showing faces or license plates. You can always fill in the form yourself.
> [Allow] [No thanks]

Privacy policy, section 2 (How We Use It):

> If you allow photo auto-fill, we use AI to analyze your cleanup and trash report photos and suggest values for the form. You review them before submitting.

Privacy policy, section 6 (Third-Party Services):

> **Anthropic**: AI analysis of photos for auto-fill. Anthropic receives the photo and does not use it to train its models. It generally deletes it within 30 days, but may keep content flagged as violating its usage policy for up to 2 years, or longer where the law requires.

Sources for the Anthropic and Apple statements, checked 2026-12-12:

- https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training
- https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
- https://developer.apple.com/app-store/review/guidelines/
- https://support.google.com/googleplay/android-developer/answer/10787469
