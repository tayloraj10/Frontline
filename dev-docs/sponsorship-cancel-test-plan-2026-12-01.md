# Sponsorship cancel and refund: test plan (user flows)

Scope: removing a sponsorship and refunding what is left, the `payments_admin` role, top-up refunds, and the `charge.refunded` webhook fix. Design is in `sponsorship-cancel-refund-scoping-2026-11-30.md`. Run in Stripe test mode on local, then once more on a mobile viewport.

## Setup

| Who | What they need |
|---|---|
| Sponsor A | Normal user, test card 4242 4242 4242 4242 |
| Sponsor B | Second user who will Add money to A's site |
| Cleaner C | Payout account finished (Connect test account) |
| Host group G | A group with an admin user, payout account ready |
| Admin P | `payments_admin` role only (not a site admin) |
| User X | Unrelated user, no role |
| Business sponsor | A partner business with an extra business admin |

Keep the Stripe test dashboard open on Payments and Refunds. For each refund, check the amount, the `frontline_cancel` metadata, and the notification text.

Service fee is on, so every charge is amount plus fee. "Refund" always means amount plus the matching fee share.

## 1. Sponsor removes an untouched site

1. A sponsors a site for $50 and pays. Site shows on the map.
2. A opens the site, taps Remove sponsorship. Preview shows $0 paid out, full refund to A, no others.
3. Confirm. Message says the refund is on its way.

Expect: site leaves the map right away. Stripe shows one refund for the full charge (fee included). A gets "Your sponsorship was removed, all $X went back to your card". Row is `cancelled`, `refunded_cents` equals the charge, remaining is 0. The Remove button is gone on reload.

## 2. Site with Add money top-ups

1. A sponsors $50. B adds $25 (fee on top). X adds nothing.
2. A opens Remove. Preview lists A's refund, "1 other" and B's refund. The top-up note is visible.
3. A confirms.

Expect: two separate Stripe refunds on two payment intents, each full. A and B each get their own notification (B's says "A site you added money to was removed"). Top-up row also `cancelled`.

Also check B's Add money form shows "If the sponsor removes this, you get back your share of what is left, fee included."

## 3. Site partly spent

1. A sponsors $50. C claims, cleans, submits. Admin P approves a $20 payout and it pays out.
2. A removes the site.

Expect: preview shows $20 already paid, refund is the $30 left plus its fee share. Stripe refund matches. Notification says "X of your Y went back, the rest had already been paid to cleaners". With top-ups, shares are pro rata on what is left.

If the site was fully spent (status exhausted), preview shows the blocker "Nothing is left to refund".

## 4. Removing while a cleanup is underway (wind-down)

Start each variant with A's $50 site and C holding a live claim.

1. A removes. Preview says a cleanup is underway and amounts can go down.
2. Immediately after: site is gone from the map for X and everyone else, X cannot claim it by direct link. C still sees it with "The sponsor removed this site. You can still finish your cleanup and get paid."
3. No refund has gone out yet. Row is `closing`.

Then finish it each way and check the auto refund follows:

| Variant | Expect |
|---|---|
| 4a. C submits after photo, P approves | C is paid, then the rest is refunded to A (and top-up contributors) |
| 4b. C submits, P rejects | Full balance refunded |
| 4c. C releases the claim | Refund goes out right away |
| 4d. C lets the claim expire | Refund goes out on the next map load or expiry sweep |
| 4e. C submits, no review needed | Refund goes out right after submit |
| 4f. Claim is live and nothing else happens | Row stays `closing`, no refund, no error |

While `closing`: A cannot remove it again (blocker "already being removed"), Add money is not offered or is refused, and the Remove button is hidden on the site page.

Also test pending review only (no live claim, one allocation waiting): preview shows "Waiting on review", removal winds down, refund goes out after the review.

## 5. Group area removal

1. A sponsors a group area. Group G schedules two events in it.
2. One event has finished and its payout is waiting for review. The other is still upcoming.
3. A removes the area.

Expect:
- G's admins get "Sponsored area removed" for the upcoming event, linking to it.
- The finished event still gets paid when P approves it.
- Area leaves the map and cannot host new events.
- Finish the upcoming event after removal: no payout is created for it.
- Re-log the team total on the already waiting event while the area is closing: its payout is recalculated, not lost.
- After the last review, the rest is refunded.

Also test an area with no events (immediate refund).

## 6. Group support

1. A supports a group; the payout sits in `pending_review`.
2. Admin P opens Cancel and refund. Preview shows the full amount refundable (the pending payout is not subtracted).
3. P adds a reason and confirms.

Expect: payout rejected, full refund, A is notified. After P has already reviewed the payout, cancel shows the blocker "already reviewed". There is no sponsor-side remove for this. Group support is being changed to pay the group directly, with no review step.

## 7. Pool-born sponsorships

Open the Remove flow on a site created by a pool. Expect the blocker telling the user to close the pool instead. Close the pool as the pool owner and as P (payments admin) and as a group approver (should be refused).

## 8. Payments in flight

| Case | Steps | Expect |
|---|---|---|
| 8a. Unpaid sponsorship | A starts checkout, leaves, then removes it | Row `cancelled`, checkout session expired, no refund needed |
| 8b. Paid after removal | A opens checkout in tab 1, removes the pending site, pays in tab 1 | Payment is refunded in full automatically, A is told "Your payment was refunded" |
| 8c. Top-up paid after removal | B opens Add money checkout, A removes the site, B pays | B refunded in full, B notified |
| 8d. Top-up on a closing site | Try Add money while closing | Refused |
| 8e. Admin refunds one top-up | P uses refund-topup on B's top-up of a live site | B gets their share back, top-up `cancelled`, site balance drops by B's amount share, site stays live. A is untouched. Site goes to exhausted if the balance hits 0 |
| 8f. Refund-topup on a non-top-up or closing site | Call it | 404 or 409 with a clear message |

## 9. Who is allowed

| Actor | Preview / Remove | Admin screens and money actions |
|---|---|---|
| Sponsor A | Yes, own only | No |
| Business admin of a business sponsor | Yes | No |
| User X | 403 | 403 |
| P (payments_admin only) | Yes, any sponsorship | Yes: allocation list, review, Pay, mark paid out, Release, refund-topup, pool freeze/cancel/close, claim track |
| group_approver / event_manager | 403 | 403 |
| Site admin | Yes | Yes |

Hit the endpoints directly as well as through the UI, and check the Next proxy routes (`/api/sponsored/{id}/cancel`, `cancel-preview`, `refund-topup`, `/api/admin/sponsorships`). Also check that granting and revoking `payments_admin` in the admin Roles tab works and the Payments guide mentions it.

## 10. Refunds made in the Stripe dashboard

The webhook must not double count refunds the app made itself.

| Case | Expect |
|---|---|
| 10a. Partial dashboard refund on a live site | Site stays live, balance drops by the amount share, A is told "X of your Y went back" |
| 10b. Full dashboard refund on a live site | Row `refunded`, A notified |
| 10c. Dashboard refund on a top-up | Top-up row updates, parent balance drops by its share |
| 10d. Refund made by the app (cases 1 to 4) | Webhook does nothing extra: no second notification, no balance change |
| 10e. Dashboard refund while the site is closing | Row stays `closing`. The final refund then stops at what is left on the charge instead of failing. Top-up contributors still get their share |
| 10f. Partial dashboard refund on a top-up, then A removes the site | Shares use what each person still has in the balance; nobody is refunded more than their charge |

## 11. Failure and retry

1. Make the refund fail (for example refund the charge fully in the dashboard first, then trigger a removal that still tries to refund, or break the Stripe key locally).
2. Expect: row stays `closing`, payments admins get "Sponsorship refund failed", no crash for the user.
3. Fix the cause. Next map load after the 5 minute backoff retries and finishes the refund.
4. If one contributor of several fails, a retry refunds only the others once (no duplicate refunds in Stripe).

## 12. Repeat and parallel actions

- Double-tap Confirm: one refund only.
- Two browsers removing the same site at once: one succeeds, the other gets a clear message.
- Remove, then reload the site page: shows removed state or not found, no stale Remove button.
- Cancel after the site is already `cancelled` or `refunded`: blocker message.

## 13. Rounding

Use amounts that do not divide evenly (for example $33.33 plus a $7.77 top-up, 3 percent fee, refund of an odd leftover). Expect the sum of refunds never exceeds the leftover plus fees, any extra cents stay with the platform, and no refund is more than what that person was charged.

## 14. Admin and reporting screens

- Admin Cancel and refund shows "the sponsor" wording and a reason box; the reason is stored.
- Sponsorships admin list shows the new statuses (`closing`, `cancelled`), refunded amount, cancel date and reason, and top-up links.
- Earn admin page and Payments guide read correctly.
- Impact summaries and totals do not count cancelled or refunded money as spent.

## 15. Regression

- Normal sponsor, claim, submit, approve, pay flow with no removal.
- Add money on a healthy site, service fee breakdown, min and max amount messages.
- Site and area pages for non-sponsors (no Remove button, Add money still works).
- Release (admin), pool contribute, pool close.
- Phone width: preview, confirm and result states fit and are tappable.

## Sign-off checklist

- [ ] Flows 1 to 4 pass in test mode
- [ ] Flow 5 including the finished-after-removal event
- [ ] Flows 6 and 7
- [ ] Flow 8 (all six)
- [ ] Flow 9 permission matrix, UI and direct API
- [ ] Flow 10 and the double-count check
- [ ] Flows 11 to 13
- [ ] Flows 14 and 15
