# Payments rollout plan and legal risk assessment

Date: 2026-11-16. Status: planning draft. The legal page is a scoping aid, not legal advice. Every item marked "ask counsel" or "ask CPA" needs a professional before launch.

---

## Page 1: Phased rollout of Earn, Fund and Impact

Two tracks run together: **who can see it** (people) and **whose money moves** (Stripe).

### Stripe track

| Step | State | Needs |
| --- | --- | --- |
| A. Test mode | Now. Fake cards, fake payouts. | Nothing new. |
| B. Live cutover | When the C corp EIN and business bank account are ready. | Live keys, live webhook endpoints, Connect live onboarding, bank account on the Stripe account, new price IDs for Plus, a tested refund path. |

Rules for the cutover:
- Do it as one switch of environment variables, rehearsed in staging first. Never mix test and live objects (customers, prices, Connect accounts do not carry over).
- Prod migrations are applied by hand beforehand, as usual.
- Keep a kill switch: `payments_enabled` off hides everything again, and the new money routes should refuse work when it is off.

### People track

| Phase | Who | Stripe | Gate (already in code) | Exit criteria |
| --- | --- | --- | --- | --- |
| 1. Admin play | Admins only, in prod | Test mode | `payments_admin_preview` | Core flows pass the test plan: sponsor a site, claim, photos, payout, job post, hire, refund. No data loss. |
| 2. Trusted testers | A small hand-picked group (admins plus people we trust) | Test mode first, then live with small real amounts after step B | `profiles.rewards_beta`, set per person on the admin Rewards Beta card | One real payment, payout and refund each completed end to end. Fees and tax reports match Stripe. |
| 3. Controlled rollout | People request access, admins approve | Live | Requesters get their own bucket: a new `profiles` column (for example `rewards_access_requested_at`), separate from `rewards_beta`. Approval grants the same access as `rewards_beta`. Request form not built yet, none found in the app | A set weeks with no critical bug, no unresolved dispute, support load manageable. Admins cap the cohort size. |
| 4. Public release | Everyone | Live | `payments_enabled` on | Legal page below cleared, terms updated, store review notes updated. |

### Work to do before phase 3
1. Backend public read routes (`/sponsorships/sites`, `/group-areas`, `/sponsorship-pools`) ignore the payment flags, so a signed-out caller gets data. Gate them server side.
2. Build the request-access form and an admin approval queue. Requests write only the new requested column, so trusted testers (`rewards_beta`) stay a separate list from early-access requesters. The queue is everyone requested and not yet approved, and approving grants access and records who and when. The column must follow the existing admin-only guard on access flags (migrations 129 and 136), with the request itself going through a backend route. A separate bucket lets us cap cohort size, compare the two groups, and revoke requesters without touching testers.
3. Small cohort limits and spend limits per user (lower weekly ceilings during rollout).
4. Support path: a visible contact, a dispute process, and a place for admins to see failed payouts.
5. Rehearse refunds, a failed payout, and a chargeback in test mode before any real money.

### Proposed timeline (6 weeks to 1/1/27)
- Now to Dec 5: phase 1, fix gaps above, finish legal scoping with counsel and CPA.
- Dec 5 to Dec 31: phase 2 in **test mode** only. Wait for the bank account and EIN paperwork.
- **Jan 1, 2027: live cutover, with phase 2 testers on live Stripe.** Live money starts in the 2027 tax year, so all 2027 reports (1099s, sales tax, books) begin clean.
- Late Jan to Feb: phase 3. Public release (phase 4) when the exit criteria hold, likely Feb or March.

Recommendation: tie **1/1/27 to the live cutover, not to the public release.** A one-day public launch with real money, new legal terms and no soak time carries more risk than a split tax year would. If the date still matters to you, the compromise is a public release on 1/1 for Fund and Impact only, with Hire and sponsorship payouts staying in the controlled group.

---

## Page 2: Legal risk and tax setup, by payment pathway

Frontline is a C corp. It is a for-profit company, which matters for the donation and deduction questions below.

### Risk by pathway

Today's funds flow: every payment (sponsorship, pool contribution, job charge, Plus, gift) is charged to Frontline's **own Stripe platform balance**. Payouts to cleaners and groups are Stripe Connect transfers from that balance after release. Frontline never uses its own bank account as a middle step, but it does sit between payer and payee, so Stripe is the processor, not the party holding the risk.

| Pathway | Main risks | Today in the app | To get there | Mitigation |
| --- | --- | --- | --- | --- |
| **1. Sponsorships and pools** | **Money transmission** (federal MSB, state licenses) from holding funds for a third party. Pool money held until a goal is met. **Unclaimed property** for unspent balances. Sponsors assuming a tax deduction. | Stripe Checkout for payment. Pool copy says "held until the goal is met, refunded in full if not". Pro rata refunds on close and per-contribution refunds go through Stripe. Payouts are idempotent Connect transfers. Per-person and weekly caps, no self-paying. No expiry rule for unspent balances. No "not deductible" wording. | Counsel opinion on the money transmission exemptions (agent of the payee, Stripe Connect structure) and whether holding pool money needs restructuring. Add a sponsor terms page and "not tax deductible" copy at checkout. Decide a refund or expiry rule for unspent balances. | Clear refund terms, no-deduction wording, a rule for unspent balances. |
| **2. Hired jobs (escrow-style)** | Money transmission again. **Worker classification** (strict in NY, CA, NJ). **Injury, property damage, trespass.** Chargebacks after payout. | Customer card charged on accept, held in the platform balance, released to the cleaner after confirmation or auto after a window, refunded on cancel. Cleaner agreement v3 (draft for legal review) has contractor status, assumption of risk, waiver, Stripe-hosted ID and tax capture, and an 18+ check recorded with IP. Customer terms exist. Land-permission checkbox, hazardous jobs barred by policy, dispute flow with admin review, Report and Block. Admins are alerted on `charge.dispute.created` and `transfer.reversed`. | Lawyer review of both agreements and the escrow wording. Add Stripe Identity (researched, not built). Buy general liability cover and check that it covers marketplace activity. Add a chargeback playbook and a reserve policy for a payout that was already sent. Review contractor tests state by state. | Contractor agreement, no hazardous jobs, land permission checkbox, waiver and indemnity, liability insurance, Stripe Identity for neighbor jobs, strike system. |
| **3. Frontline Plus** | **Auto-renewal laws**, **sales tax** on subscriptions, **Apple and Google in-app rules** for digital goods, refund promises. | Stripe Checkout subscription and the Stripe billing portal for cancel. The widget shows the renewal date and "Cancel any time". No Stripe Tax and no tax collected. Terms of Service has no subscription, refund or renewal section. | Add renewal and refund terms to the Terms of Service. Turn on Stripe Tax before live (web only, the stores collect tax on their own sales). Send a renewal reminder email where state law requires it. Build App Store and Google Play subscriptions for the native apps, feeding the same entitlements as Stripe, and handle store refunds, cancels and the 15 to 30 percent fee. | Plain renewal terms, one-tap cancel, Stripe Tax, App Store and Google Play subscriptions, decide who contracts for group plans. |
| **4. One-time gifts** | Not a 501(c)(3), so **not tax deductible**. "Donation" wording risks **charitable solicitation** rules and misleading-claims. | A "Give once" card ($1 to $10,000) stored as a `general` sponsorship, and shown on Impact as "Donated". Copy says "No subscription, no strings", with no statement about deductibility. Same Checkout and refund path. | Rename to "support" or "gift" in the UI and on Impact (internal `donated_cents` is fine). Add "not tax deductible" copy. Or route real donations through a fiscal sponsor. This must be decided before phase 2. | No deductible language. Rename it, or use a fiscal sponsor. Decide before phase 2. |

### Cross-cutting
- **Terms and privacy**: the Terms of Service has 10 sections and none cover payments, refunds, subscriptions or sponsorship. Update it, the privacy policy and the agreements for payments, Stripe Identity, location and photo data. Check state privacy laws (CCPA and similar).
- **Age**: payouts need adults. Collect age and rely on Stripe's verification.
- **KYC, sanctions and fraud**: Stripe covers identity and sanctions for Connect accounts. We cover our own fraud rules (no self-paying, one claim per person per site, weekly ceilings, photo review).
- **Disputes**: because funds sit in our platform balance, a chargeback after a payout is our loss. Keep a reserve and a clear dispute policy. Admin alerts exist, no reserve or recovery process does yet.

### Tax setup checklist (confirm each with the CPA)
1. Federal **EIN** in hand. Register for state tax accounts where we operate and have nexus.
2. **Form W-9 / TIN** from every payee: Stripe Connect onboarding collects this for individuals.
3. **Information returns**: Stripe Connect can file 1099s for the platform (Stripe Tax Reporting). Decide with the CPA between 1099-K and 1099-NEC treatment per pathway. Thresholds changed recently (1099-K back to $20,000 and 200 transactions, 1099-NEC and MISC up to $2,000 for 2026 payments), so verify current numbers.
4. **Sales tax**: Stripe Tax on Plus subscriptions and platform fees. Check whether marketplace facilitator rules apply to cleaning services in our states.
5. **Books**: separate business bank account, accounting software, record platform fees as revenue and pass-through money as customer funds (liability), reconcile Stripe payouts monthly.
6. **C corp filings**: Form 1120 and state returns, estimated tax payments, annual report and registered agent in the state of formation.
7. **Calendar**: 1099s are due January 31 each year, so a 1/1/27 live date means the first filings land January 2028 and nothing real is reportable for 2026. Any live-money testing in December 2026 would start a 2026 reporting trail, so keep December in test mode.

### Next steps
- Book a short session with a startup or fintech lawyer covering pathways 1, 2 and 4 (money transmission, donation wording).
- Book a CPA session on information returns, sales tax and the 2026 versus 2027 question.
- Decide pathway 4 wording this week, because it changes copy already in the app.
