# Sponsorship removal and refunds: scope (2026-11-30)

**Status (2026-11-30): built, local only.** Migration 172 applied locally, not to prod. Not built yet: a sponsor-side remove button for group support (admins can cancel it from Sponsorship admin).

## Where things stand today

- **Pools** already refund: cancel refunds everyone in full (fee included), close refunds each contributor's unspent share pro rata (`services/sponsorship_pools.py`, `_refund_contributions`, `_close_jobs_pool`).
- **Sponsorships** (site, group area, group support) and **Add money top-ups** have no in-app cancel or refund.
- Admin **Release** (`POST /api/sponsorships/{id}/release`) only flips status to `released`. No money moves.
- The only refund path is a manual refund in the Stripe dashboard. The `charge.refunded` webhook calls `mark_refunded_from_payment_intent`, which:
  - marks the row `refunded` on **any** refund, even a partial one,
  - ignores money already paid out of the balance,
  - for a top-up, subtracts the full top-up amount from the parent even if the refund was partial.

## How the balance works (what "what is left" means)

- `remaining_cents` on the parent row is the live balance. Top-ups add to it when funded.
- Claims do not touch the balance. An allocation in `pending_review` reserves money (`_pool_available_cents` subtracts it).
- Approving an allocation subtracts it from `remaining_cents` (and flips an emptied row to `exhausted`). Approved and paid-out money is spent.
- So the refundable amount is `remaining_cents - pending_review allocations`.

## Proposal

### Who can remove

| Model | Sponsor (user, or business creator/admin, same check as `is_mine`) | Payments admin |
|---|---|---|
| Site | Yes | Yes |
| Group area | Yes | Yes |
| Group support | Yes, only while its single allocation is still `pending_review` (nothing reviewed yet) | Yes, same rule |
| Top-up row | No on its own: refunded as part of the parent's removal | Yes, can refund one top-up by itself |
| Pool-born sponsorship (`sponsorship_pools.sponsorship_id`) | No: use the pool's Close, which already refunds contributors | Same |
| `pending_funding` | Nothing was charged: just mark cancelled (and expire the Checkout session) | Same |

### What gets refunded

- Refundable = `remaining_cents - pending_review allocations`.
- Split pro rata across every funded contributor to that site (the parent and each funded top-up), same math as pool close:
  `share_i = charged_i * refundable / total_funded_amount - already_refunded_i`
  where `charged_i = amount_cents + platform_fee_cents` when `fee_on_top`, so the fee comes back in proportion.
- One Stripe refund per payment intent (`refunds.create(payment_intent, amount=share_i, metadata={"frontline_cancel": sponsorship_id})`).
- Each contributor gets a notification ("$X went back to your card; $Y had already been paid to cleaners").
- Rounding leftovers (a cent or two) stay with the platform, same as pool close.

### Decisions (2026-11-30)

- In-flight work: **wind down** (Option B below).
- Payments admin: **add `payments_admin`**, full admins keep money powers.
- Top-ups: **v1 refunds every contributor** when the original sponsor removes the site, and the copy must say so clearly:
  - Add money form: "If the sponsor removes this site, you get back your share of what is left, fee included."
  - Remove confirm sheet: "N people added money here. They get their share of what is left back too."
  - Contributor notice: "The sponsor removed {site}. $X of your $Y went back to your card ($Z had already been paid to cleaners)."
- Phase 2 (todo.md, medium): keep top-ups alive and tied to their contributor when the original sponsor leaves.

### In-flight work

A site can have a live claim (`claimed` / `in_progress`), and any row can have `pending_review` allocations; a group area can have upcoming events holding money (`pool_holds_cents`).

- **Option A, block (simplest):** refuse removal while a claim is live or an allocation is pending; show why. Claims expire on their own deadlines, admins review allocations. The sponsor tries again later.
- **Option B, wind down (recommended):** removal immediately hides the site from the map and blocks new claims (new status `closing`). In-flight claims can finish and get paid. When the last live claim ends and no allocation is pending, the leftover is refunded automatically (hooked into claim end / allocation review, plus a periodic sweep as a backstop). Upcoming group events on an area get a notice that the area is no longer funding them.

### Data changes (migration 172)

- `sponsorships.status` adds `closing` and `cancelled`.
  - `cancelled` = removed by sponsor/admin, leftover refunded.
  - `refunded` stays for a full refund from the Stripe dashboard.
- `sponsorships.refunded_cents int not null default 0` (amount refunded on this row's own payment intent, fee share included).
- `sponsorships.cancelled_at`, `cancelled_by`, `cancel_reason`.

### Webhook fix

`charge.refunded`:

- Skip refunds we started (metadata `frontline_cancel`), since the cancel flow already updated the rows.
- For dashboard refunds, use `charge.amount_refunded` vs `refunded_cents` to get the new delta:
  - take the amount part of the delta (strip the fee proportion) off the balance (the parent's for a top-up),
  - only set `refunded` when the whole charge is refunded.

### API

- `GET /api/sponsorships/{id}/cancel-preview` returns refundable, already spent, pending, each contributor's share, and any blocker.
- `POST /api/sponsorships/{id}/cancel` with an optional reason (sponsor or payments admin).
- `POST /api/sponsorships/{id}/refund-topup` (payments admin only) refunds one top-up's share of the balance.

### UI (mobile-first)

- **Site and area detail pages** (`SiteDetail.tsx`, `AreaDetail.tsx`), when `is_mine`: a "Remove sponsorship" button at the bottom. It opens a confirm sheet showing "Already paid out $X / Refund to you $Y (incl. $Z fee) / Refund to N others $W" and the blocker or wind-down note.
- **Group support:** the same on the sponsor's view while it is unreviewed.
- **Admin** (`AdminPanel.tsx` sponsorships list): "Cancel and refund" next to Release, with the same preview, plus per-top-up refund.

## Payments admin role

Recommendation: **yes, add `payments_admin`** to `ADMIN_ROLES` (`services/admin_roles.py`). It is cheap because the scoped-role pattern already exists (`has_admin_role`, which full admins also pass).

Gate on it:

- cancel/refund any sponsorship, refund a top-up,
- allocation review, Pay, mark paid out, Release,
- pool admin freeze/cancel,
- the Payments guide in admin.

This lets you hand money operations to someone without giving them full admin, and lets you keep a short list of who can move money. Full admins keep these powers unless you also want money actions **restricted** to payments admins only (then `is_admin` alone would no longer be enough; a bigger change, not recommended yet).
