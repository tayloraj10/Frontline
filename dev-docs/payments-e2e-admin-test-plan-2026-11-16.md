# Payments end to end test plan (admin phase)

Date: 2026-11-16. Phase 1 of the rollout: admins only, Stripe test mode, prod or local. Every row has an owner to tick, a result and notes in the margin when printed. Rows tagged **$** move money, so also check Stripe (test dashboard) and the matching admin screen.

**Setup**
- **People**: Admin A is the hirer and sponsor. Admin B is the cleaner and claimer. Admin C is a second sponsor, pool contributor and group lead. A Plus member and a non-Plus member are needed for the caps. Use separate browser profiles.
- **Stripe test cards**: `4242 4242 4242 4242` pays. `4000 0000 0000 0002` is declined. `4000 0000 0000 9995` has no funds. `4000 0025 0000 3155` asks for 3D Secure. `4000 0000 0000 0259` pays, then is disputed. `4000 0000 0000 0341` saves, then fails the charge.
- **Connect**: finish onboarding with Stripe test data for B (individual) and for a group payout account. Leave one second cleaner un-onboarded for the "no payout account" tests.
- **Tools**: `stripe listen` forwarding to the webhook route, Stripe test dashboard open (Payments, Transfers, Disputes, Events), admin Payments and Marketplace screens, and the sweep (`POST /marketplace/sweep` with the service key) to run lapses and auto release on demand.
- **Settings to shorten**: arrive minutes, auto release days, claim windows and the strike limit are admin game settings. Set them small for the run, note the values here, restore them after.
- **Rule for every $ row**: amount in the app equals the Stripe amount, the fee is the configured percent, and the job or sponsorship status matches the Stripe object.

---

## Part 1: Hired jobs (marketplace)

### 1. Money setup
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| M1 | A opens Fund and adds a card with the pass card | Card saved, last 4 shown | $ Stripe customer and payment method exist | [ ] |
| M2 | A adds the declined card, then the 3D Secure card | Decline shows a plain message. 3D Secure completes | Setup intent states | [ ] |
| M3 | B starts payout onboarding, stops halfway, returns | Status says setup incomplete, jobs that need payout are blocked or flagged | Connect account `details_submitted` false | [ ] |
| M4 | B finishes onboarding | Status ready, payout and card sections correct | Connect account payouts enabled | [ ] |
| M5 | Cleaner profile: B accepts the cleaner agreement, A accepts the customer terms | Agreement version and time recorded, jobs cannot be posted or taken before | Agreement rows | [ ] |

### 2. Create a job and get it taken
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| J1 | A posts a board job: category, price, address, photos, land permission checkbox | Pricing preview shows fee and total. Job is open on the board. Address hidden until assigned | $ No charge yet | [ ] |
| J2 | Post a lot, park or beach job without the permission checkbox | Blocked | Nothing created | [ ] |
| J3 | Try a hazardous category or description | Blocked by policy | Nothing created | [ ] |
| J4 | A posts a direct job to a named cleaner (B) | Only B sees a request. Not on the board | Status `requested` | [ ] |
| J5 | B accepts (direct) or takes (board) | Card charged now, job `accepted`, hold `held` | $ PaymentIntent for total, funds in platform balance | [ ] |
| J6 | B takes a job while A's card fails (use the `0341` card) | Take fails cleanly, job stays open or requested, `payment_error` shown, no strike | $ Failed PaymentIntent, no hold | [ ] |
| J7 | B declines a direct request | Job closed for B, A told, no charge | $ Nothing charged | [ ] |
| J8 | Price change flow: B flags the price, A changes it (up and down) | New total shown. Charge differences handled as designed, no double charge | $ PaymentIntent or adjustment matches new total | [ ] |
| J9 | Job messages A and B, then admin reads them | Messages delivered. Admin can review and hide a message | Admin moderation log | [ ] |
| J10 | Second user tries to see the exact address or take a second job while one is active | Address hidden. "One active task" error | n/a | [ ] |

### 3. Do the job, review, get paid
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| W1 | B starts the job far from the site | Blocked with a distance message (site radius setting) | n/a | [ ] |
| W2 | B starts on site, sends a location track, adds before and after photos | Status `in_progress`, track saved, photos stored. B cannot see photo coordinates | Customer and admin can see them after completion | [ ] |
| W3 | B completes with too few track points | Rejected or flagged per setting | n/a | [ ] |
| W4 | B completes properly | Status `completed`, A notified, review window starts | Auto release time set | [ ] |
| W5 | A confirms | Funds transferred to B minus fee, status `paid`, hold `released` | $ Transfer to B, fee kept, amounts match preview | [ ] |
| W6 | A leaves a review for B, B leaves a review for A | Both saved once, ratings update, no duplicate review allowed | n/a | [ ] |
| W7 | Instead of confirming, wait past the auto release days and run the sweep | Auto released, same result as W5 | $ One transfer only, run the sweep twice to prove it is idempotent | [ ] |
| W8 | B has no connected account when A confirms | Release waits, B told to finish setup, pays after onboarding | $ No transfer until onboarding, then exactly one | [ ] |
| W9 | Admin releases a completed job early | Same payout as W5 and admin action logged | $ One transfer | [ ] |
| W10 | Delete a photo before completion, try after | Allowed before, blocked after | n/a | [ ] |

### 4. Cancel and back out
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| C1 | A cancels an open or requested job | Cancelled, no charge ever made | $ Nothing in Stripe | [ ] |
| C2 | A cancels after B accepted, before start | Cancelled, full refund, B told | $ Refund equals charge, hold `refunded` | [ ] |
| C3 | A tries to cancel after work started | Blocked, tells A to open a dispute | n/a | [ ] |
| C4 | B backs out of a board job before its start time | Job back on the board, refunded, no strike | $ Refund. Strike count unchanged | [ ] |
| C5 | B backs out after the start time (accepted) | Back on the board, refunded, strike added | $ Refund. Strike +1 | [ ] |
| C6 | B backs out while in progress | Same as C5 | $ Refund. Strike +1 | [ ] |
| C7 | B backs out of a direct job | Cancelled for A, refunded, as per direct rule | $ Refund | [ ] |
| C8 | B takes a job and never starts it. Run the sweep after the arrive window | Job lapses, refunded or reopened, strike added, both notified | $ Refund. Strike +1 | [ ] |
| C9 | Refund fails (simulate by an already refunded charge or a Stripe error) | Job not left in a half state, error visible to admin, sweep retries | $ No double refund | [ ] |
| C10 | An unclaimed job passes its deadline, run the sweep | Job expired, nothing charged | $ Nothing in Stripe | [ ] |

### 5. Disputes, admin and trust
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| D1 | A disputes a completed job with a reason and photos | Status `disputed`, funds stay held, admin queue shows it | $ No transfer | [ ] |
| D2 | Admin resolves for the customer | Refund to A, job closed | $ Refund | [ ] |
| D3 | Admin resolves for the cleaner | B paid as in W5 | $ Transfer | [ ] |
| D4 | Admin resolves with each other outcome the screen offers (for example a partial split) | Amounts match what the admin entered, never more than the charge | $ Refund plus transfer sum to the charge minus fee | [ ] |
| D5 | Resolve the same dispute twice | Second attempt refused | $ No second movement | [ ] |
| D6 | Report a user, then block a user, from the job page | Report in admin queue and resolvable. Block hides the other party and prevents new jobs between them | n/a | [ ] |
| D7 | Chargeback (use the `0259` card) on a released job | Admin alert fires on `charge.dispute.created`. Dispute shows in the admin Payments screen | $ Dispute object, note the loss for the reserve policy | [ ] |
| D8 | Reverse a transfer in Stripe | Admin alert on `transfer.reversed`, no silent state | $ Transfer reversal | [ ] |

### 6. Strikes and suspension
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| S1 | Earn one strike by C5, a second by C6, a third by C8 inside the window | Each strike notifies B with "n of limit". At the limit the profile is suspended | Strike rows with job and kind | [ ] |
| S2 | Suspended B tries to take a job, accept a request, or appear on the board | Blocked everywhere, existing profile hidden | n/a | [ ] |
| S3 | Admin reactivates B | B can take jobs again, strikes still count until they age out | Admin status log | [ ] |
| S4 | A strike older than the window | No longer counts, cannot re-suspend | Count excludes it | [ ] |
| S5 | Free back out (C4) and customer cancels (C2) | No strike for either | Strike count | [ ] |
| S6 | Admin overview | New strikes appear in the digest and the cleaner status list | n/a | [ ] |

---

## Part 2: Sponsorships and crowdfund pools

### 7. Sponsor a site or area
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| P1 | A sponsors a site through Checkout with the pass card | Site funded, shows on the map and Earn, A sees it on Impact | $ Checkout session paid, webhook `checkout.session.completed` handled once | [ ] |
| P2 | A abandons Checkout (closes the page) | Sponsorship stays `pending_funding`, never shown as funded, no charge | $ Open or expired session | [ ] |
| P3 | Declined card, then retry | Clear failure, retry works, one sponsorship | $ One succeeded payment | [ ] |
| P4 | Replay the same webhook event in the Stripe dashboard | No double funding | $ One row, one credit | [ ] |
| P5 | A tops up the same site | Balance rises by the top up only | $ Second payment | [ ] |
| P6 | A releases an unclaimed sponsorship | Money refunded, site closed | $ Refund | [ ] |
| P7 | A tries to release while B holds a claim | Blocked or handled as designed, no refund of money owed to B | n/a | [ ] |
| P8 | Sponsor an area for a group (per attendee rule) | Funded, shows on the group page with the per person rate and weekly cap | $ Payment | [ ] |

### 8. Claim, work and get paid
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| E1 | A tries to claim A's own site | Blocked | n/a | [ ] |
| E2 | B claims from far away | Success, the before photo window starts, active task card appears | Claim row | [ ] |
| E3 | B tries a second claim, or the same site again the same day | Blocked, one active task, once per site per day | n/a | [ ] |
| E4 | B uploads the before photo far away, then near | Far rejected (distance), near accepted, finish window starts | n/a | [ ] |
| E5 | B lets the before window lapse, run the sweep | Site reopens, B told, no payment | n/a | [ ] |
| E6 | B releases the claim herself | Site reopens | n/a | [ ] |
| E7 | B extends once, then tries again | First allowed, second refused per setting | n/a | [ ] |
| E8 | B submits after photos and bag count, with a location track | Claim awaiting review. Photo coordinates hidden from B | n/a | [ ] |
| E9 | Admin or sponsor approves | B paid: per site, per bag or per hour as set, capped by per person, weekly and sponsor balance | $ Transfer with source charge, amount equals rule | [ ] |
| E10 | Reject the claim | No payment, B told with the reason, site reopens | $ Nothing moved | [ ] |
| E11 | Approve when B has no connected account | Payment waits, B told to finish setup, pays once onboarded | $ One transfer after onboarding | [ ] |
| E12 | Approve twice, or pay twice by hand | Second attempt refused | $ One transfer | [ ] |
| E13 | Mark paid out manually (admin) | State changes with no Stripe call, logged | No transfer | [ ] |
| E14 | Hit the per person cap, then the weekly cap, as non-Plus and as Plus | Payout reduced to the cap, message clear. Plus ceiling is higher | $ Amount equals the capped value | [ ] |
| E15 | Group event in a sponsored area: check in 3 of 5 RSVPs | Only checked in people are paid, group weekly cap holds, total never above the sponsor balance | $ Group transfer amounts | [ ] |

### 9. Crowdfund pools
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| F1 | A creates a pool for a site or area with a goal, plan and deadline | Pool open, shows on Fund | n/a | [ ] |
| F2 | C and A contribute with the pass card | Progress bar updates, contributions held by the platform | $ Payments, none transferred | [ ] |
| F3 | A contributes with the declined card, closes Checkout early | No contribution recorded | $ No paid session | [ ] |
| F4 | Pool reaches the goal | Status funded, all contributors notified, post raise options unlock | $ Total equals sum of payments | [ ] |
| F5 | Pool passes its deadline unfunded, run the sweep | Expired, every contributor refunded in full, notified | $ One refund per payment | [ ] |
| F6 | Owner cancels an open pool | All contributions refunded | $ Refunds equal payments | [ ] |
| F7 | Contributor requests a refund before funding | Refunded and the progress drops | $ One refund | [ ] |
| F8 | Post raise plan: fund a site, then run it | Site sponsorship created from the pool, claim flow works as in section 8 | $ Pool balance falls by the funded amount | [ ] |
| F9 | Extend the pool, vote, accept the handoff | Extension and votes counted once per contributor. Handoff accepted by the group | n/a | [ ] |
| F10 | Group declines or lets the handoff lapse | Notices sent, money stays in the pool or is refunded per the rule | $ No unexplained movement | [ ] |
| F11 | Jobs budget pool: post a job, a cleaner finishes it, contributors approve | Cleaner paid by transfer, budget falls | $ Transfer | [ ] |
| F12 | A contributor disputes a pool job | Payment held until an admin decides | $ No transfer | [ ] |
| F13 | Close a pool with money left | Pro rata refunds to contributors, rounding adds up to the remainder | $ Refund sum equals remaining balance | [ ] |
| F14 | Admin freezes a pool mid raise | No new contributions, payouts, or spending until unfrozen | n/a | [ ] |
| F15 | Thank you notes after a pool completes | Sent once to each contributor | n/a | [ ] |

---

## Part 3: Plus, gifts, Stripe edges and reconciliation

### 10. Plus and gifts
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| U1 | Subscribe to Plus with the pass card | Entitlement on at once, higher weekly ceiling and early access sites unlock | $ Subscription active | [ ] |
| U2 | Open the billing portal, cancel | Plus stays until the period ends, widget shows the end date | $ `cancel_at_period_end` | [ ] |
| U3 | Resubscribe, then let a renewal fail (`0341` card) | Past due state handled, access ends per policy, user told | $ Failed invoice | [ ] |
| U4 | Refund a Plus charge in Stripe | Entitlement ends or stays as the policy says, no crash | $ `charge.refunded` handled | [ ] |
| U5 | Plus group seats (if enabled) | Seats grant and revoke correctly | n/a | [ ] |
| U6 | Gift $1, $10,000, then $0.99 and $10,001 | Limits enforced, wording shows no deduction. Appears on Impact as a gift | $ Payments for valid ones | [ ] |
| U7 | Refund a gift in Stripe | Impact total drops | $ Refund | [ ] |

### 11. Stripe, flags and system
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| X1 | Send a webhook with a bad signature | Rejected with 400, nothing changes | Logs | [ ] |
| X2 | Replay every event type once more (paid, refunded, dispute, subscription, transfer) | No duplicate state or money | Event log | [ ] |
| X3 | Kill the backend mid Checkout, then restart | Webhook retry completes funding, no orphan state | $ Stripe retries succeed | [ ] |
| X4 | Payout fails in Stripe (test bank, failed payout) | Admin sees it, user told, nothing marked paid | $ Payout failed | [ ] |
| X5 | Turn `payments_enabled` off | Pages hidden. New charges, claims and pool contributions refuse. Existing refunds and payouts still work | n/a | [ ] |
| X6 | Signed out and non admin user opens Earn, Fund, Impact, a job, a pool | Hidden by the flags. The backend public read routes still leak, so record what a signed out call returns | Known gap, gate before phase 3 | [ ] |
| X7 | Rate limits: spam take, claim, contribute | Throttled with a clear message | n/a | [ ] |
| X8 | Mobile app (Android and iOS build): add card, Checkout, Connect onboarding, return to the app | Returns to the app after external pages. Native back button safe | n/a | [ ] |
| X9 | Notifications and emails for each money event | Sent once, link correct, no em dash or raw ids | Inbox | [ ] |

### 12. Reconciliation and sign off
1. Add up all test charges, refunds, transfers and fees in Stripe for the run. Compare to the totals in the admin Payments screen and Impact. They must match to the cent.
2. No job or sponsorship is stuck in `held`, `pending_funding` or `disputed` unless it was left there on purpose.
3. No double refund, no double transfer. Platform balance equals charges minus refunds minus transfers.
4. Every strike, refund and release has an admin log entry with who and when.
5. List every defect with its row id. Phase 1 exits when all $ rows pass and the open defects are accepted or fixed.

Run date: ____ Tester: ____ Build: ____ Stripe mode: test
