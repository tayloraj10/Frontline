# Payment methods: jobs and sponsorships

2026-12-08. US only. Built, not yet released.

Goal: offer as many ways to pay and get paid as work safely.

## Paying in

The difference between the two flows: a sponsorship is paid right away at checkout. A job saves the payment
method first and charges it later, when a cleaner takes the job, with the payer not present. Only methods
that can be saved and charged like that work for jobs.

| Method | Sponsorships | Jobs | Notes |
|---|---|---|---|
| Credit and debit cards | Yes | Yes | Works today |
| Apple Pay, Google Pay | Yes | Yes | Shown by Stripe on supported devices |
| Link, including bank accounts through Link | Yes | Yes | Works today |
| Cash App Pay | No | No | Skipped (decided 2026-12-09), too uncommon |
| Amazon Pay | No | No | Skipped (decided 2026-12-09), too uncommon |
| Klarna | No | No | Pay later. Skipped (decided 2026-12-08) |
| Affirm | No | No | Pay later. Skipped (decided 2026-12-08) |
| ACH Direct Debit (typing in bank details) | No | No | Skipped (decided 2026-12-08). Link covers paying from a bank |
| PayPal | No | No | Stripe does not offer it to US businesses |
| Venmo, Zelle | No | No | Not in Stripe's list of payment methods |

## Getting paid

Cleaners, sponsorship earners and groups all use the same Stripe Express payout account, so one list covers
both jobs and sponsorships.

| Destination | Offer | Notes |
|---|---|---|
| US bank account | Yes | Works today |
| Debit card | Maybe | Needs "Allow debit cards" in the Stripe Connect settings (current setting not checked) |
| Instant payout (about 30 minutes) | Later | Has a fee. Stripe must grant a daily limit, and Frontline covers losses from refunds or disputes. May need little code: eligible people can get it in their Stripe Express dashboard |
| PayPal, Venmo, Cash App, Zelle | No | Stripe pays out only to bank accounts and debit cards |

## How it works

- One method list for job setup, sponsorships, top ups and pools: `backend/app/services/checkout_methods.py`.
  It is card only, which covers cards, Apple Pay, Google Pay and bank accounts through Link.
- A method switched on in the Stripe dashboard no longer appears in these checkouts by itself.
- Instant payouts: not set up, and Frontline cannot offer them yet.

## Still to check

- "Allow debit cards" in the Stripe Connect payout settings, then add debit card to the Earn popup.

## In the app

A text and icon button that opens a popup: "Ways to pay" on Fund, "Ways to get paid" on Earn
(`frontend/src/components/billing/PaymentMethodsInfo.tsx`).

## Not covered

Plus subscriptions.

## Sources

Stripe docs: payment method support, Cash App Pay, Amazon Pay, Klarna, Affirm, ACH Direct Debit, PayPal,
Connect external accounts, Connect Instant Payouts.
