# Payments end to end test plan (admin phase)

Date: 2026-11-16, updated 2026-12-01 for service fees on every money type, sponsorship removal with refunds, the `payments_admin` role, direct group support, group sponsored earnings and house-funded money. Phase 1 of the rollout: admins only, Stripe test mode, prod or local. Every row has an owner to tick, a result and notes in the margin when printed. Rows tagged **$** move money, so also check Stripe (test dashboard) and the matching admin screen.

**Setup**
- **People**: Admin A is the hirer and sponsor. Admin B is the cleaner and claimer. Admin C is a second sponsor, pool contributor and group lead. Admin P holds only the `payments_admin` role (not a site admin). User X is a normal user with no role. A Plus member and a non-Plus member are needed for the caps. A Plus group that is open to sponsors with its payout account ready is needed for direct group support. A partner business with a second business admin is needed for the business sponsor rows. Use separate browser profiles.
- **Stripe test cards**: `4242 4242 4242 4242` pays. `4000 0000 0000 0002` is declined. `4000 0000 0000 9995` has no funds. `4000 0025 0000 3155` asks for 3D Secure. `4000 0000 0000 0259` pays, then is disputed. `4000 0000 0000 0341` saves, then fails the charge.
- **Connect**: finish onboarding with Stripe test data for B (individual) and for a group payout account. Leave one second cleaner un-onboarded for the "no payout account" tests.
- **Tools**: `stripe listen` forwarding to the webhook route, Stripe test dashboard open (Payments, Transfers, Disputes, Events), admin Payments and Marketplace screens, and the sweep (`POST /marketplace/sweep` with the service key) to run lapses and auto release on demand.
- **Settings to shorten**: arrive minutes, auto release days, claim windows and the strike limit are admin game settings. Set them small for the run, note the values here, restore them after.
- **Rule for every $ row**: amount in the app equals the Stripe amount, the fee is the configured percent, and the job or sponsorship status matches the Stripe object.
- **Service fee rules** (default 5.5%, game setting `marketplace_platform_fee_percent`, rounded to the cent). The fee is always added on top, so the app only ever shows the amount as money available and never amount plus fee.

| Money type | Fee | Shown as | Where to check |
| --- | --- | --- | --- |
| Hire job | On top of the job price | Pricing preview: price, fee, total | J1, J5, W5 |
| Site or group area sponsorship | On top | Goes to cleanups, Service fee, You pay | P1, P8 |
| Add money (top-up) | On top, charged on the top-up | Goes into the pot, Service fee, You pay | P5 |
| Crowdfund pool contribution | On top | Goes toward the goal, Service fee, You pay | F2, F4, F16 |
| Direct group support | On top, group gets exactly the amount | Goes to the group, Service fee, You pay | G1 |
| General fund gift | No fee | Amount only | U6 |
| House-funded (Frontline balance) | No fee | No card step, Frontline funded tag | Y1 to Y8 |

  Checkout shows the fee as its own **Service fee (5.5%)** line. Known 1 cent gap: on some amounts the form fee and the Checkout fee can differ by a cent (for example $7 shows $0.39 on the form and may show $0.38 in Checkout). Record it, do not fail the row for it.
- **Amount limits**: general fund gifts have a $5 floor, every sponsorship, Add money and pool contribution uses the configured minimum, and all of them stop at the configured maximum. The form shows a plain message on both sides.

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
| J1 | A posts a board job: category, price, address, photos, land permission checkbox | Pricing preview shows price, fee at the configured percent and total. Job is open on the board. Address hidden until assigned | $ No charge yet | [ ] |
| J2 | Post a lot, park or beach job without the permission checkbox | Blocked | Nothing created | [ ] |
| J3 | Try a hazardous category or description | Blocked by policy | Nothing created | [ ] |
| J4 | A posts a direct job to a named cleaner (B) | Only B sees a request. Not on the board | Status `requested` | [ ] |
| J5 | B accepts (direct) or takes (board) | Card charged now, job `accepted`, hold `held` | $ PaymentIntent equals price plus fee, funds in platform balance | [ ] |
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
| C2 | A cancels after B accepted, before start | Cancelled, full refund with the service fee, B told | $ Refund equals the whole charge including fee, hold `refunded` | [ ] |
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
| P1 | A sponsors a site for $100 through Checkout with the pass card | Form and review show $100.00 / $5.50 / $105.50. Checkout has a Service fee line, total $105.50. Site funded with **$100** available (site page and map popup), shows on Earn, A sees it on Impact | $ Checkout session paid for $105.50, webhook `checkout.session.completed` handled once, row stores amount and fee | [ ] |
| P2 | A abandons Checkout (closes the page) | Sponsorship stays `pending_funding`, never shown as funded, no charge | $ Open or expired session | [ ] |
| P3 | Declined card, then retry | Clear failure, retry works, one sponsorship | $ One succeeded payment | [ ] |
| P4 | Replay the same webhook event in the Stripe dashboard | No double funding | $ One row, one credit | [ ] |
| P5 | B (second user) adds $20 to A's site | Form shows $20.00 / $1.10 / $21.10. Site balance rises by exactly $20. Add money note says what B gets back if the sponsor removes the site | $ Second payment of $21.10 on its own payment intent, linked to the site as a top-up | [ ] |
| P6 | A removes an unclaimed sponsorship (Remove sponsorship, confirm the preview) | Site leaves the map at once, full refund including fee, A told | $ One refund for the whole charge. Detail in section 13 | [ ] |
| P7 | A removes the site while B holds a live claim | Site goes to `closing`, B can still finish and get paid, refund of the rest goes out afterward | $ No refund until the claim ends. Detail in section 13 | [ ] |
| P8 | Sponsor an area for a group (per attendee rule) for $250 | Fee $13.75, pay $263.75, Checkout matches. Area funded with $250 available, shows on the group page with the per person rate and weekly cap | $ Payment of $263.75 | [ ] |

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
| F2 | C and A contribute with the pass card (for example $25 on a $100 goal) | Form shows $25.00 / $1.38 / $26.38. Progress shows **$25** raised, never $26.38. Contributions held by the platform | $ Payments of $26.38, none transferred | [ ] |
| F3 | A contributes with the declined card, closes Checkout early | No contribution recorded | $ No paid session | [ ] |
| F4 | Pool reaches the goal (a custom amount over the goal drops to what is still needed, fee follows) | Status funded, all contributors notified, post raise options unlock, the funded site is worth the goal | $ Sum of amounts equals the goal. Sum of payments equals goal plus fees | [ ] |
| F5 | Pool passes its deadline unfunded, run the sweep | Expired, every contributor refunded in full including the fee, notified with the full amount | $ One refund per payment, each equal to what that person paid | [ ] |
| F6 | Owner cancels an open pool (Cancel and refund) | All contributions refunded with fees. Notification states the paid amount (for example $10.55 on a $10 chip in) | $ Refunds equal payments, fee included | [ ] |
| F7 | Contributor requests a refund before funding | Refunded and the progress drops | $ One refund | [ ] |
| F8 | Post raise plan: fund a site, then run it | Site sponsorship created from the pool, claim flow works as in section 8 | $ Pool balance falls by the funded amount | [ ] |
| F9 | Extend the pool, vote, accept the handoff | Extension and votes counted once per contributor. Handoff accepted by the group | n/a | [ ] |
| F10 | Group declines or lets the handoff lapse | Notices sent, money stays in the pool or is refunded per the rule | $ No unexplained movement | [ ] |
| F11 | Jobs budget pool: post a job, a cleaner finishes it, contributors approve | Cleaner paid by transfer, budget falls | $ Transfer | [ ] |
| F12 | A contributor disputes a pool job | Payment held until an admin decides | $ No transfer | [ ] |
| F13 | Close a pool with money left | Pro rata refunds to contributors with the matching fee share, rounding adds up to the remainder, leftover cents stay with the platform | $ No refund is larger than that person's charge. Refund sum is at most the remaining balance plus fees | [ ] |
| F14 | Admin freezes a pool mid raise | No new contributions, payouts, or spending until unfrozen | n/a | [ ] |
| F15 | Thank you notes after a pool completes | Sent once to each contributor | n/a | [ ] |
| F16 | Start a pool with its first contribution (creator pays at creation) | Pool is `pending_funding` and hidden until the payment lands, then goes live. Fee shown on the first payment | $ Payment before the pool is live | [ ] |
| F17 | Leave Checkout of a new pool without paying | Pool never created, creator sees "Pool not created. Nothing was charged." Placeholder is cleared | $ No paid session, no pool row left | [ ] |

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
| U6 | General fund gift: $25, then below the $5 floor and above the configured maximum | **No service fee** line on the card or in Checkout, pay exactly $25. Limits enforced with a plain message. Appears on Impact as a gift | $ Payment of exactly $25 for valid ones | [ ] |
| U7 | Refund a gift or a sponsorship payment in the Stripe dashboard | Impact total drops. A partial refund of a sponsorship takes its amount share off the balance and keeps it live. A full refund marks it `refunded` | $ Refund. See R12 | [ ] |

### 11. Stripe, flags and system
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| X1 | Send a webhook with a bad signature | Rejected with 400, nothing changes | Logs | [ ] |
| X2 | Replay every event type once more (paid, refunded, dispute, subscription, transfer). Include `charge.refunded` for a refund the app made itself (it carries `frontline_cancel` metadata) | No duplicate state or money. App made refunds are not counted a second time | Event log | [ ] |
| X3 | Kill the backend mid Checkout, then restart | Webhook retry completes funding, no orphan state | $ Stripe retries succeed | [ ] |
| X4 | Payout fails in Stripe (test bank, failed payout) | Admin sees it, user told, nothing marked paid | $ Payout failed | [ ] |
| X5 | Turn `payments_enabled` off | Pages hidden. New charges, claims and pool contributions refuse. Existing refunds and payouts still work | n/a | [ ] |
| X6 | Signed out and non admin user opens Earn, Fund, Impact, a job, a pool | Hidden by the flags. The backend public read routes still leak, so record what a signed out call returns | Known gap, gate before phase 3 | [ ] |
| X7 | Rate limits: spam take, claim, contribute | Throttled with a clear message | n/a | [ ] |
| X8 | Mobile app (Android and iOS build): add card, Checkout, Connect onboarding, return to the app | Returns to the app after external pages. Native back button safe | n/a | [ ] |
| X9 | Notifications and emails for each money event | Sent once, link correct, no em dash or raw ids | Inbox | [ ] |
| X10 | With a leftover test mode job still accepted or in progress, take a live mode job (and the reverse) | The other mode's job never blocks it. Same for a sponsored site claim | n/a | [ ] |
| X11 | A pool whose contributions are all from the other mode | Hidden from lists and its page in this mode. Pools with this mode's contributions still show | n/a | [ ] |
| X12 | Open Impact after house-funded runs | House money is not counted as sponsor revenue and never includes fees | Impact totals | [ ] |

### 12. Service fees on every money type
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| V1 | Run one purchase of each type in the Setup table (job, site, area, top-up, pool contribution, group support, gift) and read the fee at each step | Fee on the form, review step and Checkout agrees with the configured percent. Gift shows none | $ Stripe amount equals amount plus fee, or amount only for the gift | [ ] |
| V2 | Change `marketplace_platform_fee_percent` (for example to 3), repeat V1 for one site | New percent shows everywhere and Checkout matches. Old sponsorships keep the fee they were charged. Restore the setting | $ Old and new charges differ as expected | [ ] |
| V3 | Set the fee to 0 | No Service fee line in forms or Checkout, charge equals amount | $ Charge equals amount | [ ] |
| V4 | Amounts with odd cents ($7, $33.33) on each type | Fee rounds to the cent, a 1 cent form versus Checkout gap noted at most. App balance is the amount only | $ Fee and amount add to the charge | [ ] |
| V5 | Cleaner payout on a sponsored site (claim, approve) | Cleaner is paid exactly the payout rule. Available amount falls by that and nothing else. Fee is not paid out | $ Transfer equals rule amount | [ ] |
| V6 | Hire job paid out (W5) | Cleaner gets the job price, platform keeps the fee | $ Transfer equals price | [ ] |
| V7 | Below minimum and above maximum on every type | Plain range message, Checkout never opens | $ Nothing created | [ ] |
| V8 | Refund paths (job cancel C2, pool F5 to F7 and F13, sponsorship removal in section 13) | Every refund returns the amount plus its matching fee share, never more than the person paid | $ Refund amounts | [ ] |

### 13. Removing a sponsorship and refunds
Full scenario detail is in `sponsorship-cancel-test-plan-2026-12-01.md`. Run these rows for the money check, then the full plan for edge cases.

| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| R1 | A sponsors a site for $50 and removes it before any claim | Preview shows $0 paid out and the full refund. Site leaves the map at once. Row `cancelled`, A told the money went back, Remove button gone | $ One refund for the whole charge including fee, `frontline_cancel` in metadata | [ ] |
| R2 | A sponsors $50, B adds $25, A removes | Preview lists A's refund and B's refund. Both notified. Both rows `cancelled` | $ Two refunds on two payment intents, each in full | [ ] |
| R3 | Pay out $20 of a $50 site, then A removes | Preview shows $20 already paid, refund is the $30 left plus its fee share. With top-ups the shares are pro rata on what is left | $ Refund matches | [ ] |
| R4 | Fully spent site (`exhausted`) | Blocker "Nothing is left to refund" | $ Nothing | [ ] |
| R5 | Remove while a claim is live | Row `closing`. Site gone from the map for others. Cleaner can still finish and get paid. Remove and Add money refused while closing | $ No refund yet | [ ] |
| R6 | Finish R5 each way: approved, rejected, released by the cleaner, expired, submitted with nothing to review | Approved pays the cleaner then refunds the rest. Rejected refunds the full balance. Release, expiry and no review refund right away or on the next map load | $ Refund follows the outcome, once | [ ] |
| R7 | Remove a group area with one finished event waiting for review and one upcoming event | Group admins told about the upcoming event. The finished event still pays on approval. Rest refunded after the last review | $ One refund after the last review | [ ] |
| R8 | Remove a site made by a pool | Blocker says close the pool instead. Pool owner and payments admin can close it | n/a | [ ] |
| R9 | Start a sponsorship, leave Checkout, remove it | Row `cancelled`, Checkout session expired | $ Session expired, nothing to refund | [ ] |
| R10 | Open Checkout in tab 1, remove the pending site, pay in tab 1 (same for an Add money checkout after the site is removed) | The late payment is refunded in full automatically and the payer is told | $ Full refund of the late payment | [ ] |
| R11 | Payments admin refunds one top-up on a live site | Top-up gets its share back and is `cancelled`, site balance falls by that share, site stays live. Sponsor untouched | $ One refund for the top-up share | [ ] |
| R12 | Dashboard refunds: partial and full on a live site, on a top-up, on a closing site | Partial keeps the site live and drops the balance by the amount share. Full marks `refunded`. App made refunds are not double counted | $ Balances match Stripe | [ ] |
| R13 | Make the refund fail (broken key or already refunded charge) | Row stays `closing`, payments admins alerted. After the 5 minute backoff the next map load retries and finishes. With several contributors only the failed one is retried | $ No duplicate refund | [ ] |
| R14 | Double tap Confirm, and remove the same site from two browsers | One refund. The second actor gets a clear message | $ One refund | [ ] |
| R15 | Odd amounts ($33.33 plus a $7.77 top-up) | Sum of refunds never exceeds the leftover plus fees, none above what that person paid, spare cents stay with the platform | $ Amounts add up | [ ] |
| R16 | Business sponsor: owner and a second business admin remove a business sponsored site | Both allowed. A user outside the business gets 403 | n/a | [ ] |

### 14. Payments admin role and who may move money
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| A1 | Site admin grants P the `payments_admin` role, then revokes it | Role appears and disappears. Revoked access ends at once | Role rows | [ ] |
| A2 | P (only that role) opens the sponsorships admin list, allocation review, Pay, mark paid out, Release, refund top-up, pool freeze, cancel and close | All work and are logged with who and when | $ Money moves only on the intended actions | [ ] |
| A3 | P removes any sponsorship, with a reason | Preview and confirm work for any sponsorship. Reason is stored and shown on the admin list | $ Refund | [ ] |
| A4 | A group approver, an event manager and user X call the same actions, in the UI and directly against the API and Next proxy routes | 403 everywhere, nothing changes | n/a | [ ] |
| A5 | Admin list columns | Shows `closing` and `cancelled`, refunded amount, cancel date and reason, and top-up links | n/a | [ ] |

### 15. Direct group support and group sponsored earnings
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| G1 | On a Plus group page open to sponsors, tap Support and give $50 | "Goes to {group}" $50.00 / $2.75 / $52.75, Checkout matches. No review step, sponsorship shows as released | $ One charge of $52.75 with a transfer of exactly $50 to the group account | [ ] |
| G2 | Group is not Plus, has not opted in, or has no payout account ready | Card is hidden or giving is refused with a clear message | $ Nothing charged | [ ] |
| G3 | Add a message to the gift | Visible to the group admins and Frontline | n/a | [ ] |
| G4 | Try to remove the gift afterward | Not removable, nothing automatic to refund. A refund can only be made by hand in Stripe | $ No automatic refund | [ ] |
| G5 | Group admin opens the group page | Sponsored earnings shows Total received and Pending, the sponsored events by state, and the gifts with the giver's name | Totals match payouts and gifts above | [ ] |
| G6 | Non admin member and a signed out visitor open the same page | No earnings section. Direct API call is refused | n/a | [ ] |
| G7 | Run a sponsored event: log the team total, approve, pay | Event moves from Awaiting results to In review to Paid, Total received and Pending update | $ Group transfer equals the allocation | [ ] |

### 16. My activity history (money view)
| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| H1 | Open My activity as A after the runs above and check the tabs | Each row's amount matches the job price or sponsorship amount, never amount plus fee. Removed and refunded sponsorships show their state | Amounts equal Stripe | [ ] |
| H2 | Same as B and C | B's tabs show what they were paid. Nothing from other users | n/a | [ ] |

### 17. Reconciliation and sign off
1. Add up all test charges, refunds, transfers and fees in Stripe for the run. Compare to the totals in the admin Payments screen and Impact. They must match to the cent. House payouts reduce the platform balance directly, so reconcile them against it too (Y3, Y9). Fees collected must equal the configured percent of every fee bearing amount (allowing the 1 cent form gap), and gift rows must show zero fee.
2. No job or sponsorship is stuck in `held`, `pending_funding` or `disputed` or `closing` unless it was left there on purpose. Impact and every available figure exclude `cancelled` and `refunded` money and never include fees.
3. No double refund, no double transfer. Platform balance equals charges minus refunds minus transfers. Every refund is at most what that person was charged.
4. Every strike, refund and release has an admin log entry with who and when.
5. List every defect with its row id. Phase 1 exits when all $ rows pass and the open defects are accepted or fixed.

### 18. House-funded money (Frontline balance)
Setup: fund the Stripe test balance first (card `4000 0000 0000 0077` or test funds in the Dashboard). Only a `payments_admin` can create house money.

| # | Do this | Expect | Check | Done |
| --- | --- | --- | --- | --- |
| Y1 | As a non admin, look for the house toggle on a sponsorship, job and pool form, then call the create routes directly | Toggle hidden, API returns 403, nothing created | n/a | [ ] |
| Y2 | As P, sponsor a site and an area from the house balance | Created already funded: no Checkout, no PaymentIntent, fee 0. Frontline funded tag shows on the site and area pages | $ No new Stripe charge | [ ] |
| Y3 | As P, post a house job with no card. A cleaner takes it, finishes, and it is released | No charge on take. Transfer comes from the platform balance with no fee | $ Transfer equals price, no source charge | [ ] |
| Y4 | As P, add a house contribution to a pool | Counts toward the goal. Tag on the pool page shows the amount, no fee | $ No charge | [ ] |
| Y5 | Make a house amount larger than the available balance | Fails with the balance insufficient message, no half created rows | $ Nothing created | [ ] |
| Y6 | Cancel or refund a house job | No Stripe refund, the hold is just released | $ No refund object | [ ] |
| Y7 | View the tagged job, site and pool signed out | Tag visible to everyone. On mobile a tap opens the tooltip and does not open the card | n/a | [ ] |
| Y8 | Check the tag in lists and cards (My activity, job and site pages, pool page) | Shown where listed. Known gap: not on map popups, Earn cards or board cards | Todo item | [ ] |
| Y9 | Compare the platform balance before and after Y2 to Y6 | Falls only by the house payouts made | $ Balance | [ ] |
| Y10 | Known gap: a house top-up on a regular sponsor's site | Shows the admin's name in contributors and no site tag. Record only | Todo item | [ ] |

Run date: ____ Tester: ____ Build: ____ Stripe mode: test
