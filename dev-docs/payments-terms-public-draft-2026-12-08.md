# Payments and paid work terms (public draft)

Date: 2026-12-08. Status: draft for lawyer review. Not legal advice, not final wording, not built in the app.

For everyone, once payments are fully live. Replaces the [beta agreement](beta-tester-waiver-2026-12-08.md).

**Internal: the live cleaner agreement and customer terms (version 3) are still drafts awaiting lawyer review.** The draft labels were removed from the app (migration 180) without a new version. Before launch, publish a final version if the review changes anything.

---

## Frontline Payments and Paid Work Terms

**Please read all of this. It limits your legal rights, including your right to sue and to join a class action.**

These terms are between you and FRONTLINE MAPS INC ("Frontline", "we"). You accept them the first time you pay, get paid, or post or take a paid job.

### 1. What these cover

Any feature that moves money or pays for work (the "Payment Features"), including sponsorships, funding pools, paid sites, hired jobs (including cleanup and snow shoveling), payouts, Frontline Plus and one-time gifts.

### 2. Eligibility

You confirm that you are at least 18, live in the United States, can legally enter this agreement, and will give accurate information. Payments and payouts are processed by Stripe, and you must also accept Stripe's terms.

### 3. Your money

- Prices and fees are shown before you pay.
- We may set limits and may hold, delay or review a payment or payout to prevent fraud, resolve a dispute or follow the law.
- If a payment error happens, we may correct it. You authorize us and Stripe to reverse or offset money sent to you by mistake, and you agree to return it if we cannot.
- If we end a feature or close your access, we will still pay amounts you have properly earned and refund amounts you paid for work or services not delivered, subject to fraud review and the law.
- Tell us about a payment problem within 30 days at frontlinemapsapp@gmail.com, and give us a chance to fix it before starting a chargeback. This does not remove any right you have with your bank or card issuer.
- Sponsorships, pool contributions, gifts and subscriptions paid to Frontline are **not charitable donations and are not tax deductible**.
- You are responsible for your own taxes on money you receive.

### 4. Physical activity and meeting people

Cleanups, snow shoveling and other jobs are physical and carry risks, including cuts, needle sticks, exposure to hazardous materials, falls, weather, traffic, animals, other people's conduct, serious injury and death. Meeting someone for a job or letting someone onto your property carries risks too. We do not run background checks, supervise work, or guarantee any user, site or job. **You take part by choice and accept these risks.**

Only work or request work where you have permission, never handle hazardous waste, sharps or unknown chemicals, and stop if a site is unsafe. You are responsible for your own health and accident insurance.

### 5. Our role

Frontline connects people. We are not the contractor, and people who take paid work are independent contractors, not our employees or agents.

### 6. Release

**To the fullest extent the law allows, you release Frontline and its officers, directors, shareholders, employees, volunteers and agents from claims for injury, death or property damage arising from jobs, cleanups or meetings connected to the Payment Features, including claims based on our ordinary negligence, and from claims arising from the acts of other users or third parties.**

This release does **not** cover gross negligence, reckless or intentional misconduct, fraud, our obligation to pay or refund money under section 3, or any right that cannot be waived by law.

If you live in California, you waive Civil Code section 1542, which says: "A general release does not extend to claims that the creditor or releasing party does not know or suspect to exist in his or her favor at the time of executing the release and that, if known by him or her, would have materially affected his or her settlement with the debtor or released party."

### 7. No warranties and limit of liability

**The Payment Features are provided "as is" and "as available", without warranties of any kind, express or implied.**

**We are not liable for indirect, incidental, special, consequential or punitive damages, or lost profits or income. Our total liability for everything related to the Payment Features is limited to the greater of $100 or the service and subscription fees you paid us in the 12 months before the claim.** This limit does not reduce money we owe you under section 3, or apply where the law does not allow a limit.

### 8. Indemnity

You will defend and cover Frontline against third party claims, costs and reasonable legal fees that result from your breaking these terms or the law, your jobs, your property, your content, or harm you cause to someone else.

### 9. Records

We may record and review activity in the Payment Features, including payments, photos, messages and job location and times, to run them, prevent fraud and resolve disputes. The Privacy Policy applies.

### 10. Disputes

Contact us first and allow 30 days to resolve the problem. After that, disputes are decided by **binding individual arbitration** under the American Arbitration Association's Consumer Rules in New York City, New York, or online. Either side may use small claims court instead. **You and Frontline give up the right to a jury trial and to bring or join a class or representative action.** You may opt out of this section by emailing us within 30 days of accepting. New York law governs these terms.

This section is about disputes between you and Frontline. Job disputes between a customer and a cleaner follow the cleaner agreement and customer terms.

### 11. Changes and general

If we change these terms in an important way, you must accept the new version before your next payment action. These terms add to the Terms of Use, Privacy Policy, cleaner agreement and customer terms. For a specific job, the cleaner agreement or customer terms control if they conflict with these. If part of these terms cannot be enforced, the rest still applies.

---

## Notes for us (not part of the terms)

### Changed from the beta agreement

- Removed: invitation only, unfinished software, test money, feedback and confidentiality.
- Added: our role, changes, job disputes.
- Narrowed the release to physical harm and other people's acts. A release of all money claims against us for a live paid product is more likely to be thrown out; the liability cap covers that instead.
- Liability cap window raised from 3 to 12 months of fees.

### To build it (small, not done)

- New agreement kind in `marketplace_agreements`, same signing record.
- Required for anyone before a money action, not only flagged testers.
- Beta testers sign again. The beta gate already turns off when `payments_enabled` is on, so this must ship before or with that switch.

### Ask counsel

1. Should the liability cap and arbitration also go in the Terms of Use, so free volunteers are covered?
2. Do the cleaner and customer agreements (both still drafts) agree with these? Consider merging overlapping safety and release wording.
3. Is the injury release enforceable in the states we operate in?
4. Do gifts and subscriptions bought through the app stores need different refund wording?
5. The Terms of Use allows age 13 and up. Confirm the 18+ limit here is enough.
