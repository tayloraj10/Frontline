-- Payments beta tester agreement (v1). Source text: dev-docs/beta-tester-waiver-2026-12-08.md
-- Users flagged profiles.rewards_beta must accept it before using the money features (until payments_enabled = 1).

ALTER TABLE marketplace_agreements DROP CONSTRAINT IF EXISTS marketplace_agreements_kind_check;
ALTER TABLE marketplace_agreements
  ADD CONSTRAINT marketplace_agreements_kind_check CHECK (kind IN ('cleaner', 'customer', 'beta'));

INSERT INTO marketplace_agreements (kind, version, title, body, is_current) VALUES
(
  'beta',
  1,
  'Frontline Payments Beta: Agreement, Release and Waiver',
  $beta$PLEASE READ ALL OF THIS. IT LIMITS YOUR LEGAL RIGHTS, INCLUDING YOUR RIGHT TO SUE AND TO JOIN A CLASS ACTION.

This agreement is between you and FRONTLINE MAPS INC ("Frontline", "we"). You must accept it to use the payment features during the beta (the "Beta").

1. What the Beta covers

The Beta includes any feature that moves money or pays for work, including sponsorships, funding pools, paid sites, hired jobs (including cleanup and snow shoveling), payouts, Frontline Plus and one-time gifts. Access is by invitation, is personal to you and cannot be shared or transferred.

2. Eligibility

You confirm that you are at least 18, live in the United States, can legally enter this agreement, and will give accurate information. Payment and payout features are provided through Stripe, and you must also accept Stripe's terms.

3. This is unfinished software

The Beta is experimental. It may contain bugs and errors, including:

- charges or payouts that are delayed, failed, duplicated or in the wrong amount;
- incorrect balances, fees, job statuses or records;
- downtime, lost data, or features that change or are removed without notice.

Do not rely on the Beta for income you need or for work that is urgent.

4. Real money

Payments and payouts in the Beta use real money. Charges are made to your real card, and payouts go to your real bank account. Section 5 explains how we correct payment errors.

5. Your money

- We may set limits on amounts, hold, delay or review any payment or payout, and pause or end the Beta at any time.
- If a payment error happens, we may correct it. You authorize us and Stripe to reverse or offset money sent to you by mistake, and you agree to return it if we cannot.
- If we end the Beta or remove your access, we will still pay amounts you have properly earned and refund amounts you paid for work or services not delivered, subject to fraud review and the law.
- Tell us about a payment problem within 30 days at frontlinemapsapp@gmail.com, and give us a chance to fix it before starting a chargeback. This does not remove any right you have with your bank or card issuer.
- Sponsorships, pool contributions, gifts and subscriptions paid to Frontline are NOT CHARITABLE DONATIONS AND ARE NOT TAX DEDUCTIBLE.
- You are responsible for your own taxes on money you receive.

6. Physical activity and meeting people

Cleanups, snow shoveling and other jobs are physical and carry risks, including cuts, needle sticks, exposure to hazardous materials, falls, weather, traffic, animals, other people's conduct, serious injury and death. Meeting someone for a job or letting someone onto your property carries risks too. We do not run background checks, supervise work, or guarantee any user, site or job. YOU TAKE PART BY CHOICE AND ACCEPT THESE RISKS.

You will follow the safety rules, only work or request work where you have permission, never handle hazardous waste, sharps or unknown chemicals, and stop if a site is unsafe. You are responsible for your own health and accident insurance. If you take paid work, you do so as an independent contractor, not as our employee or agent.

7. Release and waiver

TO THE FULLEST EXTENT THE LAW ALLOWS, YOU RELEASE FRONTLINE AND ITS OFFICERS, DIRECTORS, SHAREHOLDERS, EMPLOYEES, VOLUNTEERS AND AGENTS FROM ALL CLAIMS, LOSSES AND DAMAGES ARISING FROM THE BETA, INCLUDING CLAIMS BASED ON OUR ORDINARY NEGLIGENCE. This covers injury, death, property damage, financial loss, lost data, and the acts of other users, payment processors and other third parties.

This release does not cover gross negligence, reckless or intentional misconduct, fraud, our obligation to pay or refund money under section 5, or any right that cannot be waived by law.

If you live in California, you waive Civil Code section 1542, which says: "A general release does not extend to claims that the creditor or releasing party does not know or suspect to exist in his or her favor at the time of executing the release and that, if known by him or her, would have materially affected his or her settlement with the debtor or released party."

8. No warranties and limit of liability

THE BETA IS PROVIDED "AS IS" AND "AS AVAILABLE", WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED.

WE ARE NOT LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL OR PUNITIVE DAMAGES, OR LOST PROFITS OR INCOME. OUR TOTAL LIABILITY FOR EVERYTHING RELATED TO THE BETA IS LIMITED TO THE GREATER OF $100 OR THE SERVICE AND SUBSCRIPTION FEES YOU PAID US IN THE 3 MONTHS BEFORE THE CLAIM. This limit does not reduce money we owe you under section 5, or apply where the law does not allow a limit.

9. Indemnity

You will defend and cover Frontline against third party claims, costs and reasonable legal fees that result from your breaking this agreement or the law, your jobs, your property, your content, or harm you cause to someone else.

10. Feedback, confidentiality and data

- We may use your feedback freely, with no payment to you.
- Do not publicly share screenshots, unreleased features or bugs without our permission. Tell us about security problems privately and do not exploit them.
- We may record and review your activity in the Beta, including payments, photos, messages and job location and times, to run and improve it, prevent fraud and resolve disputes. The Privacy Policy applies.

11. Disputes

Contact us first and allow 30 days to resolve the problem. After that, disputes are decided by binding individual arbitration under the American Arbitration Association's Consumer Rules in New York City, New York, or online. Either side may use small claims court instead. YOU AND FRONTLINE GIVE UP THE RIGHT TO A JURY TRIAL AND TO BRING OR JOIN A CLASS OR REPRESENTATIVE ACTION. You may opt out of this section by emailing us within 30 days of accepting. New York law governs this agreement.

12. General

This agreement adds to the Terms of Service, Privacy Policy, and any cleaner agreement or customer terms you accept. If they conflict about the Beta, this one controls. If part of it cannot be enforced, the rest still applies. Sections 5 to 12 survive after the Beta ends. You can leave the Beta at any time by telling us.

Acceptance

By checking the boxes and typing your full legal name, you confirm that you are at least 18, you have read and understood this agreement, you know it includes a release of claims and an arbitration clause, and you agree to it. Typing your name is your signature.$beta$,
  TRUE
)
ON CONFLICT (kind, version) DO NOTHING;
