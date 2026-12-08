# CI workflows and how to skip them

## What runs and when

| Workflow | Runs on | Blocks merge? |
|---|---|---|
| Frontend (types, lint, build) | every PR | yes, once added to the ruleset |
| Backend (pytest) | every PR | yes, once added to the ruleset |
| Release notes | every PR | yes. Needs a new `unreleased` bullet when `frontend/src` changed |
| Migration files | every PR | yes. Naming, unique numbers, new ones numbered highest, no edits to existing migrations |
| Prod migrations | after merge to master, when migrations changed. Also by hand | n/a. Waits for your approval in the `production` environment |
| Vercel (frontend deploy) | PR pushes and merges, only when `frontend/` changed | no. Set in Vercel > Settings > Build and Deployment > Ignored Build Step > Custom: `git diff HEAD^ HEAD --quiet -- .` |
| Dependabot | weekly | opens PRs |
| Supabase keepalive | twice a week | no |

Required check names for the ruleset: `Frontend`, `Backend`, `Release notes`, `Migration files`.
Frontend lint is informational (about 180 old errors); the type check and build are what block.

## Skipping

- `[skip ci]` in the commit message skips every workflow for that push. With required checks in the
  ruleset, skipped checks stay pending and block the merge, so add yourself to the ruleset bypass list.
- Label `no-release-notes` skips only the release notes bullet requirement.
- Label `edits-existing-migration` allows a PR to edit or delete an existing migration file.
- Do not use `[skip ci]` on a migration PR: the prod migrations job would not run. Start it by hand
  from Actions > Prod migrations > Run workflow (action `run`).

## Release notes flow

1. Each PR adds one short, user-facing bullet to `unreleased` in `frontend/src/data/release-notes.json`.
2. When enough pile up (the Release notes check always prints a reminder with the count), run `/release` on the
   PR branch. It stamps a dated version and bumps `frontend/package.json` in the same PR.
3. Payments, admin, security and sign-in work stay out of the notes until public.

## Prod migrations setup (one time)

1. GitHub > Settings > Environments > New environment `production`. Add yourself as required reviewer.
2. Add the environment secret `SUPABASE_DB_URL`: Supabase > Connect > Session pooler URL, with the DB
   password filled in. (The direct connection is IPv6 only and GitHub runners cannot reach it.)
   The job reads it as `secrets.SUPABASE_DB_URL`, only after you approve, and it is masked in logs.
3. Run Actions > Prod migrations > Run workflow with action `baseline` and the highest migration number
   already applied in prod. This records history without running it, and is only ever done once.
4. List any migration that must not auto-apply in `supabase/migrations-hold.txt`, one filename per line.

After that, new migrations apply on their own after merge, with your approval click.

The job only applies files numbered above the latest one recorded. A held file that falls below
that number will not apply on its own, so renumber it when you take it off the hold list.

Any older file missing from the table is listed as `Not applied` on the run page and in the PR comment.
After applying one by hand, record it:
`INSERT INTO public.applied_migrations (filename) VALUES ('NNN_name.sql');`

## Not yet exercised (watch the first time each shows up)

Added 2026-12-06. Tick each off after it has run for real once.

- [ ] Migration PR: the Migration files check on a PR that adds a migration, and on one that edits an old one (label `edits-existing-migration`)
- [ ] Release due comment (last step of release-notes.yml): on a PR that leaves 5+ unreleased bullets, or 1+ bullets and 14+ days since the last release, the PR gets one "Release due" comment (updated in place) telling you to run /release on the branch before merging. It should disappear once the branch stamps a release, and stay silent on Dependabot and fork PRs. Thresholds are MAX_BULLETS and MAX_DAYS in that step.
- [ ] Prod migrations summary and PR comment: after the first merged migration PR, check the run page shows the summary box and the merged PR gets an "applied" comment (and that a failure posts the FAILED comment)
- [ ] Prod migrations: first baseline attempt (2026-12-06) failed with "Permission denied" because the script was not executable; workflow now calls it with `bash`. Re-run once that is on master. Then `baseline` by hand, then `plan`, then the first automatic run after merge (approval click, per-file "Applying" lines, final "Done" line, failure stops the run)
- [ ] Vercel, should build (added 2026-12-08): a PR that changes something in `frontend/` gets a preview, and merging it deploys production
- [ ] Vercel, should skip (added 2026-12-08): a PR with no `frontend/` changes (backend or docs only) shows the Vercel deployment as Canceled, both on the PR and after merge
- [ ] Release notes: the "needs a new bullet" rule on a normal frontend PR, and the `no-release-notes` label bypass
- [ ] Release reminder notice showing the unreleased count
- [ ] `/release` stamping on a PR branch, then the check passing on that PR
- [ ] Dependabot: first batch of PRs
- [ ] `[skip ci]` with required checks in the ruleset (bypass list works)
- [ ] Ruleset requiring `Frontend`, `Backend`, `Release notes`, `Migration files`
- [ ] Making frontend lint blocking once the old errors are cleaned up
