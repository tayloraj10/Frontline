# Loading sample jobs and sponsorships into prod (noted 2026-11-13)

Status: planned, nothing run against prod. Decisions in "Open decisions" are still needed before building.

## Goal

Replace the sample jobs and sponsored sites/areas currently in prod (all admin-created sample data) with a trimmed, varied set based on the local seed data. Owners must be real prod accounts, not the fake `mk_*` users used locally.

## Why the current seeders can't be used in prod

- The `/admin/seed/*` router is excluded in production (see `main.py`; `admin_prod.py` only mirrors a few secret-protected endpoints).
- `MarketplaceSeeder` creates fake users (`mk_maria`, `mk_devon`, `mk_priya`, `mk_jamal`, ...) and `PaymentsMockSeeder` uses `mock_` Stripe session ids. Neither belongs in prod.
- Project rule: Claude never runs migrations or writes against prod. The user applies it.

## Approach: one-off SQL file the user runs

1. Generate `prod-sample-data.sql` (kept out of the repo's migrations folder), run by the user in the prod SQL editor inside a single transaction.
2. Top of the file: variables for the owner username(s). Every job's `customer_id` and every sponsorship's `sponsor_user_id` is looked up from `profiles` by those usernames. No fake users are created.
3. Part 1, the wipe. Part 2, the inserts.
4. Only open jobs are inserted. Skip the seeded cleaner-flow states (accepted, in progress, completed, chat, reviews, offers).
5. Skip job photos. Local photos live in the local storage bucket and prod would need its own uploads.

## The wipe

Scoped deletes, never `TRUNCATE`:

- `marketplace_jobs` (offers, photos, messages and reviews should cascade, verify the FKs before running).
- `sponsorships` (`sponsorship_site_claims` and allocations cascade).

Before running it, run read-only checks in prod and confirm all rows are sample data:

```sql
SELECT status, count(*) FROM marketplace_jobs GROUP BY status;
SELECT status, model, count(*), count(*) FILTER (WHERE stripe_checkout_session_id NOT LIKE 'mock_%') AS real_stripe
FROM sponsorships GROUP BY status, model;
```

Deleting rows does not refund anyone. If any sponsorship or job has a real Stripe payment behind it, refund it in Stripe first.

## The user's own test data

- Dev jobs under the `test` user (3): export the rows and re-insert them under the user's real prod account (same title, type, size, price, location or area, time mode).
- Dev sponsorships under `test` (6): cannot be copied. They were funded through Stripe test mode, and those sessions are meaningless in live mode. Recreate them like the other samples.

## Trimmed sample set

About 16 jobs, 2 per type, mixed pins and drawn areas:
litter, sidewalk, park_nature, light_yard_work, lot_cleanup, storm_drain, beach_lake, snow_shoveling. Mix of sizes, include one with no size.

About 7 sponsorships:
- 4 pin sites: cover flat_per_cleanup, per_bag, equal_split, different radii. Optionally one nearly empty.
- 3 areas: 1 drawn polygon plus 2 neighborhoods (geo units). No circle areas, since no screen offers them.

Source data: `backend/app/services/seeders/marketplace.py` (`JOBS`, v1-v14 are the variety jobs) and `backend/app/services/seeders/payments_mock.py` (`SAMPLE_SITES`, `SAMPLE_AREAS`). Neighborhood areas look up `geo_units` by `display_name` and `unit_type = 'nyc_neighborhood'`, so confirm those names exist in prod.

## Open decisions

1. **Sponsorship money.** A sample sponsorship with no real money behind it can't pay out. If a cleaner claims it, the payout has no funds. Options: fund 2 or 3 small ones for real through the normal checkout and make the rest display-only (visible on the map, not claimable), or fund them all for real. Leaning toward 2 or 3 really funded plus the rest display-only.
2. **Job payments.** Someone accepting a sample job in prod would trigger a charge to its owner. Decide whether sample jobs stay open and acceptable, or are labeled or limited.
3. **Owner account(s).** Which prod username(s) own the samples: one real account, or a few real admin accounts for variety.

## Local-only reminders

- The local seed data uses `mk_*` users (password `password`) and `mock_` Stripe session ids. It never touches Stripe.
- Local re-seed: `POST /api/admin/seed/marketplace` (`remove`, `fresh_brooklyn`) and `POST /api/admin/seed/payments-mock?sponsor_username=<name>&sample_sponsored=true`.
- Migration 149 (job category badge and description fixes) must be applied to prod by the user before the new category copy shows up there.
