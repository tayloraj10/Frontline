---
name: release
description: Cut a release. Stamps the "unreleased" bullets in frontend/src/data/release-notes.json into a new versioned entry and bumps frontend/package.json. Use when the user says "release", "bump version" or "cut a release".
disable-model-invocation: true
---

Cut a Frontline release. Edit files only. Never commit, push or stage.

1. Read `frontend/package.json` (current version) and `frontend/src/data/release-notes.json`.
2. Find user-facing work since the last bump: `git log` from the last commit that changed `version` in `frontend/package.json`. If `unreleased` is empty or looks incomplete, draft bullets from those commits and PRs.
3. Pick the next version (patch for fixes and small features, minor for a large feature set; ask if unsure) and show the user: the new version, a title if the release has a theme, and the bullets. Wait for approval.
4. After approval, run `node frontend/scripts/stamp-release.mjs --bump <patch|minor|major> [--title "..."]` from the repo root's `frontend` folder. It adds the dated entry, clears `unreleased` and bumps only `version` in `frontend/package.json`. If you edited the bullets during review, save them to `unreleased` first.
5. For any release that covers more than one area, show the headings in step 3. After stamping, replace the new entry's `items` with `sections`: `[{ "heading": "Team events", "items": [...] }]`. Single-area releases keep the flat `items`. `unreleased` is always a flat list.
6. Run `node frontend/scripts/check-release-notes.mjs` and report the result.

Writing rules for bullets:
- User-facing only. No admin tools, security, sign-in or auth, database, performance internals, build or dev work.
- Leave out anything gated or unreleased (payments, Earn, Fund/Hire, sponsorships, Frontline Plus) until it is public.
- Plain language, short, starts with what the user can do or what changed for them.
- No em dashes or en dashes anywhere.
