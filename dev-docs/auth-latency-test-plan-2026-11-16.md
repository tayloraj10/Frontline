# Auth latency fix: test plan (2026-11-16)

Branch: `fix/auth-latency-speed-insights`

## What changed

- Middleware and 27 read-only pages plus the header, legal gate, flair provider and homepage now use `getClaims()` (local JWT check) via the cached `getServerUser()` helper in `frontend/src/lib/supabase/serverUser.ts`, instead of a network `auth.getUser()` per call.
- Admin pages, `api/**` route handlers, server actions, `lib/*.server.ts` helpers and client components still use `getUser()` on purpose.
- Vercel Speed Insights is added to the root layout.

## Before deploying

1. Supabase dashboard, Auth, JWT Signing Keys: confirm the prod project uses asymmetric keys (ES256/RS256). If it is on the legacy HS256 secret, `getClaims()` falls back to a network call. Nothing breaks, but there is no speedup.
2. Local Supabase CLI usually uses HS256, so local testing checks correctness only, not speed.

## Local checks (logged in and logged out)

1. Logged out: `/`, `/campaigns`, `/groups`, `/partners`, `/users/<name>` load. Header shows "Sign In".
2. Logged out: open `/profile`, `/achievements`, `/settings/account`. Each redirects to `/login?next=...`.
3. Log in (email and Google). Header shows your name, points and avatar. Homepage auto-redirects to the map.
4. Logged in: open a group page, a user page, a campaign page, `/earn`, `/impact`, `/settings/profile`, `/settings/account`. All render with the right membership and role state.
5. Logged in as a group admin: `/groups/<slug>/edit`, `/organizer`, `/events/new` open. As a non-admin they redirect or deny.
6. Logged in as an app admin: `/admin` still works (still on `getUser()`).
7. Log out from the user menu. Header returns to "Sign In" and protected routes redirect again.
8. Account settings page shows the correct sign-in provider (email vs Google).

## Preview deploy checks (prod Supabase)

1. Repeat steps 1 to 4 and 7 above on the Vercel preview URL.
2. Leave a tab open past token expiry (about 1 hour) and navigate. The session should refresh without logging you out.
3. Open the Vercel function logs and confirm no `AuthRetryableFetchError` or 409 "Too many concurrent token refresh requests" appear during normal navigation.

## After merge

1. Enable Speed Insights in the Vercel project settings (Speed Insights tab) so data starts collecting.
2. Compare page load times in Speed Insights and Sentry traces over the next few days.
3. If slowness recurs, check Supabase status and Railway deploy history for the same window first.

## Known tradeoffs

- A revoked or deleted user keeps read access to these pages for up to about an hour (until the token expires). Writes are still protected by RLS and the backend.
- `email`, `user_metadata` and `app_metadata` come from the token, so changes show after the next token refresh.

## Rollback

Code only, no migrations. Revert the PR.

## Not done yet

- Supabase region is us-west-2 while Vercel and Railway are in the east. Moving it needs a new project and a migration window. Decide after Speed Insights shows how much time goes to queries.
- Optional FastAPI request-timing middleware (log slow requests, `Server-Timing` header).
