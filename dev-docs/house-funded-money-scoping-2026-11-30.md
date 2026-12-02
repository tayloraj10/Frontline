# House-funded jobs and sponsorships: scoping (2026-11-30)

Status: built 2026-12-01 (all phases), awaiting review. Migrations 175 and 176 are not applied yet. Notes: pool house contributions are deliberately left out of the balance "owed" figure (no clean measure of unspent pool money); house rewards still count toward earning caps; unused house job holds keep `hold_status = 'refunded'` plus the `house_funded` flag; Impact shows `house_funded_cents` ("of which funded by Frontline") in the API, the page text is not yet wired. Tracks the "House-funded jobs and sponsorships with no Stripe card fee" item in `todo.md`.

## Goal

Let Frontline put its own money into the app (Earn sponsorships, community pools, Hire jobs) without paying Stripe card fees on our own funds. Today every dollar enters through a card Checkout or a saved-card charge, so we pay roughly 2.9% + 30 cents going in, and refunds do not return that fee.

House money should:
- skip Checkout and card charges entirely
- pay recipients by transfer from the Stripe platform balance, the same way pool jobs already do
- be marked so it never counts as sponsor revenue, never earns a service fee, and is easy to filter in admin views
- work in both Stripe modes (test for rehearsal, live for real), following the `livemode` split

Out of scope: letting non-admins fund for free, house-funded Plus subscriptions, and any change to Connect onboarding (recipients still need a ready Connect account).

## What already exists

- **Earn payouts without a card charge.** `earn_payouts.pay_allocation` only sets `source_transaction` when the sponsorship has a `stripe_payment_intent_id`. With none, the transfer comes straight from the platform balance. A sponsorship row with no payment intent is already payable.
- **Hire jobs paid from the platform balance.** `marketplace_payments.pay_out` skips `source_transaction` for pool jobs (`pool_id` set) and `create_job` sets the fee to 0 for them. House jobs can reuse that branch.
- **Refunds keyed on the payment intent.** `marketplace_payments.refund` and `sponsorships.mark_refunded_from_payment_intent` are no-ops without a payment intent, so house rows cannot trigger a refund by accident.
- **Admin auth.** `require_admin` and the admin pages under `/fund/admin` and `/earn/admin` are where new admin actions belong.

## Data model

One migration, additive only, safe to apply before the code ships.

- `sponsorships.house_funded boolean NOT NULL DEFAULT false`
- `marketplace_jobs.house_funded boolean NOT NULL DEFAULT false`
- `sponsorship_pool_contributions.house_funded boolean NOT NULL DEFAULT false` (only if pools are in phase 1, see below)
- `house_funded_by uuid REFERENCES profiles(id)` on each, for the admin who created it (audit trail)

We keep `sponsor_type` as is. Making a house sponsorship needs a sponsor, so it uses either the admin's own user id or a "Frontline" row in `partner_businesses` (decision 2). Adding a new `sponsor_type` value would mean changing the CHECK constraints and every query that branches on it.

## Phase 1: house-funded Earn sponsorships (sites and areas)

Smallest change with the most use: rewards for cleanups at sites and areas we pick.

Backend:
- `sponsorships.create_house_sponsorship(...)`: same validation and INSERT as `create_sponsorship_checkout_session`, but it inserts with `status = 'funded'`, `funded_at = now()`, `remaining_cents = amount_cents`, `house_funded = true`, `livemode = stripe_mode.is_live()`, and does not call Stripe. It must do the same post-funding work as `mark_funded_from_checkout_session` (anything that runs on funded: notifications, map refresh, early access window). Pull that into a shared helper so the two paths cannot drift.
- Top-ups: an admin can add house money to a site through the same helper (a `topup_of` row with `house_funded = true`).
- Route: `POST /api/sponsorships/admin/house` behind `require_admin` and `limit_money`.
- Balance check before creating it (see "Platform balance").

Frontend:
- On the admin sponsorship tools, a "Fund from Frontline balance" option on the site and area creation form, admin only. Same form, so `CreateCleanupEventForm` style duplication does not happen.
- A small "Frontline funded" tag on house sites in admin lists (not shown to the public unless decision 4 says so).

Payouts need no change: `pay_allocation` already pays without a payment intent.

## Phase 2: house-funded Hire jobs

For admin-posted jobs (for example, a block we want cleaned).

Backend:
- `create_job` takes `house_funded` (admin only). When set: skip the saved-card requirement, set `platform_fee_cents = 0` and `fee_on_top = false` (the cleaner gets the full price, like pool jobs).
- `take_job` / `accept_direct_job`: skip `_charge` for house jobs. Set `hold_status = 'held'` with no payment intent, after the balance check.
- `pay_out`: treat `house_funded` like `pool_job` (no `source_transaction`, add `house_funded` to the transfer metadata).
- Cancel and refund: `refund` is already a no-op without a payment intent. `_refund` still sets the status and `hold_status = 'refunded'`. Consider a clearer `hold_status = 'released_unused'`, or keep `'refunded'` and let the `house_funded` flag explain it (decision 5).
- Board visibility: the board hides jobs from posters with no card on file (`cards_required`). House jobs need an `OR j.house_funded` in `_BOARD_WHERE`.

Frontend:
- "Fund from Frontline balance" checkbox on the post form, admin only. The fee line and card prompt are hidden when it is ticked.

## Phase 3 (optional): house contributions to community pools

Pools hold contributions and pay jobs from the platform balance already. A house contribution is a `sponsorship_pool_contributions` row with `house_funded = true`, no Checkout, marked paid at creation, then the same `_activate_if_funded` check. Lower priority: phase 1 and 2 cover direct funding.

## Platform balance

Without `source_transaction`, a transfer draws on the platform's **available** balance. A new live account starts at zero, and card money takes days to become available.

- **Funding the balance:** Stripe Dashboard > Balances > Add to balance (a bank top-up by ACH). No card fee. Top-ups take several business days to settle. Treat this as an ops step in `payments-admin-guide-2026-11-01`.
- **Check before committing money:** read `client.balance.retrieve()` in the current mode and compare the available USD against the new amount plus everything house-funded that is still owed (house sponsorships' `remaining_cents` plus held house jobs). Refuse with "Frontline balance is short by $X. Add funds in Stripe and try again once they settle." Advisory only: the real guard is the transfer itself failing, which already records `payout_error` and can be retried.
- **Failure path:** an Earn transfer that fails for lack of balance already sets `payout_error`, and the admin can retry with `POST /allocations/{id}/pay`. A failed Hire payout sets `payment_error` and notifies admins. No new failure handling is needed, but the error message should say "top up the balance" when Stripe returns `balance_insufficient`.

## Reporting

- **Impact page** (`services/impact.py`): decision 4. The default proposal is to count house money in "sponsored" totals but show "of which $X funded by Frontline" so the numbers stay honest.
- **Admin payments views and digests:** exclude house rows from sponsor revenue and fee income, and show a separate "house money spent" line.
- **Earning limits:** house rewards still count toward a person's daily and weekly earning caps (`earning_limits.py`). That is the anti-abuse control and should not have a house bypass.

## Testing your own flows

For checking the app end to end without spending real money, keep using test mode (`STRIPE_LIVE=false` locally or on staging, card 4242). House funding is for real money we choose to put in, not a replacement for test mode. Paying yourself through a house job still goes through Connect and earning caps, as it would for anyone.

## Decisions needed

1. **Who can create house money?** Proposal: admins only, no per-admin cap at first, every row records `house_funded_by`.
2. **Who shows as the sponsor?** A "Frontline" partner business row (public, consistent) or the admin's own account. Proposal: a Frontline business row.
3. **Phase order.** Proposal: phase 1 (sponsorships) first, phase 2 (jobs) next, pools only if needed.
4. **Impact page treatment.** Count house money in totals with a "funded by Frontline" breakdown, or keep it out entirely.
5. **Unused house job holds.** Keep `hold_status = 'refunded'` with the flag, or add a new value.

## Rough size

- Migration: small.
- Phase 1: shared funded helper, admin route, form option, balance check. About a day.
- Phase 2: create/take/payout/cancel branches, board filter, post form checkbox, tests. About a day.
- Reporting changes: half a day.
- Tests: add cases to the existing sponsorship and marketplace tests for house rows (no Stripe charge, payout without `source_transaction`, refund is a no-op, excluded from revenue).
