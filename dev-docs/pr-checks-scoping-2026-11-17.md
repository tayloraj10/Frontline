# PR Checks and Automation Scoping (2026-11-17)

## Why

PR #138 showed 4,000+ changed lines where about 20 were real. Four files (`login/page.tsx`, `signup/page.tsx`, `CleanupEventDetail.tsx`, `GroupMembershipButton.tsx`) were committed with CRLF line endings while master uses LF, so git marked every line as changed. Nothing in the repo caught it. The app is live in production, so we also want automated checks that catch breakage before merge.

## Current state

- Only workflow: `.github/workflows/supabase-keepalive.yml`
- No CI on pull requests
- No pre-commit hooks (no `.husky`, no `.pre-commit-config.yaml`)
- No `.gitattributes`
- Frontend has `npm run lint` (eslint) but nothing runs it
- Backend has a `tests/` folder but nothing runs it
- `core.autocrlf=true` on the dev machine (Windows), which did not prevent the CRLF commit

## Line endings: what happened

- Master has 0 CR characters in `login/page.tsx`. The PR branch has 332 CRs on 332 lines, so the whole file is CRLF (not a mix).
- Likely cause: a tool did a full-file rewrite and wrote CRLF. `autocrlf=true` did not normalize it on commit. Files edited line by line were not affected.
- Real changes in the four files, ignoring line endings: 4, 4, 11 and 5 lines.

## Proposed checks, in priority order

### 1. Frontend PR workflow
Runs on every PR touching `frontend/**`:
- `npm ci`
- `npm run lint`
- `npx tsc --noEmit`
- `npm run build` (note: `prebuild` builds the local capacitor plugin package)

Highest value. A build catches most breakage before it reaches prod.

### 2. Backend PR workflow
Runs on every PR touching `backend/**`:
- Install `requirements.txt`
- `pytest backend/tests`
- Optional: `ruff check` and `ruff format --check` (fast, and the backend has no linter today)
- Optional, non-blocking at first: `mypy` or `pyright`, only if the code is reasonably typed
- Docker build of `backend/Dockerfile`, to confirm the image that ships still builds

### 3. Line-ending guard
- Add `.gitattributes` with `* text=auto eol=lf` so git stores LF regardless of machine settings.
- Optional CI step that fails if any tracked text file contains CRLF.
- One-time: normalize the four affected files to LF (`sed -i 's/\r$//' <file>`).

### 4. Migration sanity check
- Spin up a Postgres service container in CI.
- Apply `supabase/migrations` in order and fail on any error.
- CI only. Never touches prod (see the never-run-prod-migrations rule).

### 5. Dependabot
- `.github/dependabot.yml` for npm, pip and github-actions, weekly.

### 6. Secret scanning and dependency audits
- Secret scanning: gitleaks in CI, or GitHub's built-in push protection. Matters because the app now has Stripe live keys.
- `npm audit --audit-level=high` for the frontend and `pip-audit -r requirements.txt` for the backend. Start non-blocking, since audits are noisy.

### 7. Branch protection (GitHub setting, not a file)
- Require checks 1 to 3 to pass before merging to master. Without this, none of the checks block anything.
- Require a PR to merge (no direct pushes to master).
- Keep the existing rule: every PR merge still needs explicit go-ahead.

### 8. Optional, lowest priority
- CodeQL code scanning (free for public repos).

## Skipped for now

- Pre-commit hooks. CI covers the same ground without per-machine setup.
- Prettier `--check`. Low value until we commit to enforced formatting.

## Open questions and risks

- Unknown whether `eslint`, `tsc` and backend tests pass cleanly today. The first CI run may surface existing failures. Run each locally first and decide whether to fix them or start with non-blocking checks.
- The frontend build needs env vars (Supabase URL, keys, etc.). Decide on dummy values in CI versus repo secrets.
- Backend tests may need a database or secrets. Check `backend/tests` before writing the workflow.
- Path filters (`frontend/**`, `backend/**`) keep runs fast, but required checks with path filters need care so skipped workflows do not block merges.

## Suggested rollout

1. `.gitattributes` plus normalize the four files (fixes PR #138).
2. Run lint, tsc, build and pytest locally and record the baseline.
3. Add the frontend and backend workflows.
4. Add the migration check and Dependabot.
5. Add secret scanning and the non-blocking dependency audits.
6. Turn on branch protection once checks are stable.
