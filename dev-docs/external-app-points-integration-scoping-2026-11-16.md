# External App Points Integration - Scoping - 2026-11-16

**Status: scoping only, nothing built.** Builds on `shared-points-api-scoping-2026-08-13.md`, which scoped a fully standalone ledger service. This doc starts from what Frontline's schema actually looks like today and asks: what is the smallest thing that lets other apps hook in, and what has to change in our tables first?

## TL;DR

Build it inside Frontline (existing FastAPI backend and Supabase Postgres) in phases, and extract to a standalone service only if a second consumer appears.

1. Ledger foundation: `point_accounts` + `points_ledger`, backfill opening balances, triggers dual-write, nightly drift check. Internal only and the riskiest step, so it ships alone with a rollback plan.
2. Inbound credit API: `partner_apps`, hashed scoped API keys, idempotent `POST /v1/credits`, caps, pending-then-settled window, per-partner exchange rate, kill switch, clawback, admin UI, sandbox mode, one pilot partner onboarded by hand. Partner-earned points are spendable only (not leaderboard).
3. Webhooks and hardening: signed webhooks with retries, per-partner reporting, abuse monitoring, ledger export.
4. Link flow and outbound spend (only if wanted): OAuth-style consent, link external account to profile, `/v1/redemptions`, settlement design.

Before launch: ToS says points are non-purchasable, non-refundable, non-cashable; partner agreement; legal check on cross-app redemption.

Infrastructure: almost nothing new. New tables, a `/v1` router, an API-key auth dependency, a ledger service, rate limiting, a DB-polled webhook worker, and a scheduled reconciliation job. See section 8.

## 1. What we have today (the constraint)

- Points live as two columns on `profiles`: `points` (lifetime, drives leaderboard) and `spendable_points` (redeemable). Migrations 024, 032.
- They are **derived by triggers** (`sync_profile_points`, `sync_profile_points_from_report`) on `contributions` and `problem_reports`. There is **no points ledger**. Delete a contribution and the trigger subtracts it back out.
- Spending: `redeem_offer` in `backend/app/api/routes/partners.py` does `SELECT spendable_points ... FOR UPDATE` on the profile row, then decrements and claims a code. Record of the spend is `partner_redemptions.points_spent`.
- `profiles.id` is a FK to `auth.users(id)`. Every point-bearing row (`contributions.user_id`, `partner_redemptions.user_id`, `partner_offer_codes.claimed_by`) points at `profiles`.
- Migration 136 guards privileged profile columns, so clients cannot write points directly. Good, keep that property.

**The core problem:** a point balance cannot exist without a Supabase auth user, and a points change cannot exist without a contribution row. An external app's user has neither.

## 2. What "integrate" can mean (pick the scope first)

| Direction | Meaning | Example |
|---|---|---|
| A. Inbound credit | Partner app awards Frontline points for actions in their app | Tree-planting app credits 5 points per verified planting |
| B. Outbound spend | Points are spendable inside a partner app / at their businesses | Partner app lets users pay with Frontline points |
| C. Portable balance | One balance visible and spendable across apps | Shared wallet |
| D. Frontline actions credit them | Our events award points in their system | Reverse of A |

Recommend: **A first** (cheapest, highest value, we stay the issuer), **B second** (needs a redemption API and settlement story), skip C/D until there is a real second partner. A and B only need one balance, ours.

## 3. Identity: how do external users own points?

### Option 1: Shadow auth users (create a real `auth.users` + `profiles` row per external user)
- Everything works unchanged: leaderboards, redemption, RLS, triggers.
- Cons: pollutes `auth.users` and profile counts, every email/push/notification path must learn to skip them, username collisions, and when the person later signs up for Frontline directly you need an account merge. We are live in prod, so cleaning up a polluted auth table is painful.
- Verdict: fast but creates debt. Avoid.

### Option 2: Separate point accounts decoupled from profiles (recommended)
Introduce an account concept that profiles also use:

```
point_accounts
  id uuid PK
  profile_id uuid NULL REFERENCES profiles(id)      -- set for native users
  app_id uuid NULL REFERENCES partner_apps(id)      -- set for external users
  external_user_id text NULL                        -- partner's opaque ID
  points numeric, spendable_points numeric          -- cached balances
  UNIQUE (app_id, external_user_id)
  CHECK (profile_id IS NOT NULL OR (app_id IS NOT NULL AND external_user_id IS NOT NULL))
```

- External users get an account with **no PII and no auth row**. Partner supplies an opaque ID.
- Native users get an account too (one-to-one with profile), so the ledger, redemption, and balance code have a single path.
- Later, when an external user links to a real Frontline profile (section 5), the external account is **attached to the profile** (or its ledger entries move) rather than created from scratch.

### Option 3: Standalone service (the Aug 13 doc)
- Cleanest trust boundary, but Frontline is the only consumer today and we would have to retrofit our own points onto it first. Same ledger work as Option 2 plus a network hop and a second deploy. Defer; design Option 2 so it can be extracted later (stable `/v1` API, no joins into Frontline-only tables from the points code).

### Option 4: Federated login (Frontline trusts partner tokens, or is the OIDC provider)
- "Sign in with Frontline" or Frontline accepting partner-issued JWTs. Users end up with real Frontline profiles, which is great for linking but heavy to build, and wrong for use case A where the partner just wants to say "this user did a thing." Treat as the **link flow** in phase 2, not the base integration.

## 4. Prerequisite: add a real ledger

This is the unavoidable first step regardless of option. Trigger-derived counters cannot give us idempotency, audit, per-partner reporting, or reconciliation.

```
points_ledger (append-only)
  id uuid PK
  account_id uuid FK point_accounts
  delta_points numeric            -- lifetime effect
  delta_spendable numeric         -- spendable effect
  source_type text                -- 'contribution' | 'problem_report' | 'redemption' | 'partner_credit' | 'partner_debit' | 'admin_adjust' | 'opening_balance'
  source_app_id uuid NULL         -- which partner issued it
  source_ref text NULL            -- contribution id, partner's event id, etc.
  idempotency_key text NULL
  created_at timestamptz
  UNIQUE (source_app_id, idempotency_key)
```

Migration approach (prod is live, migrations are applied by the user, never by us):
1. Add `point_accounts` + `points_ledger`, backfill one account per profile and one `opening_balance` ledger row equal to current `points`/`spendable_points`.
2. Make the existing triggers also write ledger rows. `profiles.points`/`spendable_points` stay as the cache so leaderboard and `redeem_offer` keep working untouched at first.
3. Add a nightly reconciliation check: `SUM(ledger) == cached balance` per account. Alert on drift.
4. Only later move `redeem_offer` to lock/update `point_accounts` and write a `redemption` ledger row.

Open wrinkle: the delete-reverses-points trigger behavior. With a ledger, a deleted contribution should write a compensating row, not erase history.

## 5. Authentication and authorization

Two different trust questions, two mechanisms:

**App-to-Frontline (who is calling?)**
- Per-partner API key + secret, stored hashed (`partner_api_keys`), shown once, rotatable, revocable. Key prefix for identification (`fl_live_xxxx`).
- Server-to-server only. Never ship keys in a partner's client app. Optional HMAC request signing + timestamp for replay protection (webhooks too).
- Scopes per key: `points:credit`, `points:read`, `points:debit`, `offers:read`. Default new partners to credit-only.

**User-to-Frontline (is this the same human as a Frontline user?)**
- Not needed for inbound credit (A): the partner vouches for its own user ID. Frontline never learns who they are.
- Needed to read a Frontline user's balance in the partner app, or to spend (B), or to merge. Use an **OAuth-style link flow**: partner redirects to a Frontline consent page, user (logged into Frontline) approves, Frontline redirects back with a short-lived code the partner exchanges for a scoped, revocable user token. Same shape as "Connect Strava." On success, `point_accounts` row for `(app_id, external_user_id)` is linked to the profile.
- Do **not** infer links from hashed email or phone (crackable, and the Aug 13 doc already rules this out).

## 6. The part that is actually hard: trust and inflation

A partner can mint points for any user. That is real money-adjacent value because points redeem at partner businesses. Guardrails to design in from day one:

- **Per-partner caps**: daily and lifetime credit budgets, per-user-per-day caps, max single credit.
- **Pending then settled**: new partners' credits land as `pending` for N days (or until manually approved) before becoming spendable.
- **Exchange rate per partner**: partner sends their own units, we convert (`points_per_unit` on `partner_apps`), so we control how much a partner action is worth.
- **Separate buckets (decision needed)**: should partner-earned points count toward `points` (leaderboard rank) or only `spendable_points`? Recommend spendable-only by default, otherwise a partner can inflate leaderboards and tank the meaning of rank.
- **Kill switch**: `partner_apps.status` (`sandbox`, `active`, `suspended`), plus admin ability to claw back credits by `source_app_id`.
- **Idempotency**: required header on every credit/debit. Partners retry; we must not double-credit.
- **Who funds spend (B)**: if Frontline points get spent in a partner app, either the partner is reimbursed (settlement/ledger of what we owe) or it is a closed loop at our own businesses. This is a business decision before it is a technical one.

## 7. API surface (versioned, separate router, e.g. `backend/app/api/routes/partner_api.py`)

```
POST /v1/credits                      -- idempotent; {external_user_id, units, reason, ref, idempotency_key}
POST /v1/debits                       -- scope-gated; reverse-credit or spend; idempotent
GET  /v1/accounts/{external_user_id}  -- balance (own app's accounts only)
GET  /v1/accounts/{external_user_id}/ledger?cursor=
GET  /v1/offers                       -- partner offers browsable/redeemable (phase 2)
POST /v1/redemptions                  -- phase 2, needs linked user token
POST /v1/links/start | /v1/links/exchange   -- phase 2 OAuth link flow
GET  /v1/me                           -- who am I, scopes, remaining budgets
```

Outbound **webhooks** (signed, retried with backoff, delivery log): `credit.pending`, `credit.settled`, `credit.reversed`, `account.linked`, `redemption.created`.

All endpoints run as the backend service role, with an explicit `app_id` filter on every query (RLS does not protect service-role paths, so isolation must be enforced in code and tested). External accounts are never readable via Supabase client RLS.

## 8. Infrastructure checklist

**Database (new):** `partner_apps`, `partner_api_keys`, `point_accounts`, `points_ledger`, `partner_credit_caps` (or columns), `account_link_codes`, `webhook_endpoints`, `webhook_deliveries`, `api_request_log`.

**Backend:**
- API key auth dependency (hash lookup, scope check, rate limit per key). Separate from the Supabase JWT dependency in `backend/app/core/auth.py`.
- Ledger service (single write path, transactional, row lock on the account, idempotency).
- Rate limiting (per key and per IP); check what already exists per `backend-security-plan-2026-10-30.md` before adding.
- Webhook dispatcher with retry queue (can start as a DB-polled worker, no new infra).
- Reconciliation job and alerts. Run as a scheduled job (cron) or a Supabase `pg_cron` task; no new service needed.
- Mark old direct profile-points writes as deprecated so everything funnels through the ledger service.

**Admin UI (AdminPanel):** create/suspend partner apps, issue/rotate keys, set rate and caps, view per-partner credit totals, claw back, view webhook failures. Fits the existing admin-roles work.

**Frontend (phase 4 only):** a consent page in the existing Next.js app for the OAuth-style link flow (logged-in user approves linking an external account). Nothing needed in phases 1-3.

**Hosting/deploy:** no new hosting for phases 1-3, everything rides the existing FastAPI deploy and Supabase project. Migrations are applied to prod by the user. A standalone service (own Postgres, own deploy; Fly.io or Railway plus Neon per the Aug 13 doc) is only needed if extracted in phase 5.

**Developer-facing:**
- OpenAPI spec (FastAPI already generates one; publish a curated `/v1` subset).
- Short integration guide + curl examples + a tiny reference client (Python/JS).
- **Sandbox**: separate `sandbox` status where credits write to a throwaway ledger partition and never become spendable. Cheaper than a second environment, though `staging-environment-scoping-2026-08-10.md` may already give us one.
- Partner onboarding: a manual process is fine for the first few (you create the app and hand over a key), so skip a self-serve developer portal until there is demand.

**Legal/policy (blocker for launch, not for prototyping):**
- Points redeemable across independently owned apps resembles stored value. Same flag as the Aug 13 doc, plus now relevant to `payments-rollout-and-legal-risk-2026-11-16.md`. Keep points non-purchasable, non-refundable, non-cashable, and have the ToS say so before any partner can credit.
- Partner agreement: what they may credit for, verification standards, clawback rights, data handling (they send us opaque IDs only).
- Privacy policy update if any link flow shares data.

## 9. Recommended phasing

1. **Ledger foundation** (no external users yet): `point_accounts` + `points_ledger`, backfill, triggers dual-write, reconciliation. Pure internal refactor, shippable and verifiable on its own. Largest risk, so isolate it.
2. **Inbound credit API (A)**: `partner_apps`, API keys, `/v1/credits`, `/v1/accounts`, caps, idempotency, pending/settle, admin UI, one pilot partner by hand, sandbox mode.
3. **Webhooks + hardening**: signed webhooks, ledger export, per-partner reporting, abuse monitoring.
4. **Link flow + outbound spend (B)**: OAuth consent, link external account to profile (with merge rules), `/v1/redemptions`, settlement design.
5. **Extract to standalone service** only if a second partner or trust-boundary need appears. Revisit the Aug 13 doc then.

Difference from the Aug 13 recommendation: that doc built the shared service first and had Frontline call out to it. This one keeps the ledger inside Frontline until there is a real second consumer, since Frontline is the only issuer today and the ledger retrofit is the same work either way.

## 10. Open questions for you

1. Which direction matters first: partners crediting our points (A), partners letting users spend them (B), or a genuinely shared balance (C)?
2. Should partner-earned points count toward the leaderboard (`points`) or only be spendable?
3. Is there an actual pilot partner in mind? Their trust level and verification story drive the caps and pending window.
4. For spend (B): do we reimburse partners, or are redemptions only at our own partner businesses?
5. Do external users ever need to see their balance in Frontline itself, or only inside the partner's app? (Decides whether the link flow is needed early.)
6. Appetite for the ledger refactor in prod: it touches the core earning path, so it needs a rollback plan and a drift check before anything builds on it.

## 11. Related docs

- `shared-points-api-scoping-2026-08-13.md` (standalone-service version, privacy-preserving linking design)
- `payments-rollout-and-legal-risk-2026-11-16.md`, `backend-security-plan-2026-10-30.md`, `staging-environment-scoping-2026-08-10.md`
- `todo.md` line 92 (Shared Points API item); this doc supersedes the "standalone first" ordering there if you agree
