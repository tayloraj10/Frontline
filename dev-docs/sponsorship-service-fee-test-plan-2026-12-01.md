# Sponsorship service fee: user flow test (2026-12-01)

Staged work (migration 171). Do it on a phone-width window. Pay with `4242 4242 4242 4242`, any future date, any CVC.
Before you start: `stripe listen --forward-to localhost:8000/api/payments/webhooks/stripe` running in its own terminal.

Accounts: **A** = `tayloraj10` (sponsor and admin), **B** = `test` (second user), **C** = `bushwicktrashlady` (cleaner).

What to look for everywhere: the form shows **Goes to cleanups / Service fee / You pay**, Checkout has a separate **Service fee (5.5%)** line, and the app only ever shows the amount (never the amount plus fee) as money available.

## 1. Sponsor a site (A)

1. Fund > Sponsor a place > Site. Drop a pin, enter $100.
2. Expect $100.00 / $5.50 / $105.50 on the form and again on the review step.
3. Continue to Checkout: two lines, total $105.50. Pay.
4. Back in the app the site shows as funded with **$100** available (site page and map popup).

## 2. Sponsor a group area (A)

1. Fund > Sponsor a place > Group area. Pick a neighborhood, enter $250.
2. Expect fee $13.75, pay $263.75. Checkout matches. Area shows $250 available.

## 3. Give to the general fund (A)

1. Your profile > Or give once, $25.
2. Expect **no** fee on the card or in Checkout. Pay $25.

## 4. Add money to a site (B)

1. Log in as B, open A's site from step 1, tap Add money, enter $20.
2. Expect "Goes into the pot" $20.00 / $1.10 / $21.10, and the button reads "Add $20.00 (pay $21.10)".
3. Pay. The site now shows **$120** available.
4. Rounding check: start Add money again with **$7**. Note the fee on the form ($0.39 expected), go to Checkout and compare. If Checkout says $0.38, that is the known 1 cent mismatch. Back out without paying.

## 5. Crowdfund a pool (A starts, B chips in)

1. As A: Fund > Crowdfund, start a pool with a $100 goal.
2. As B: open the pool, pick $25. Expect "Goes toward the goal" $25.00 / $1.38 / $26.38. Pay. Pool progress shows **$25** raised.
3. As B: type a custom $500. The breakdown should drop to the $75 still needed, fee $4.13 on the form. Checkout will likely say $4.12 (same rounding gap as 4.4). Pay. The pool hits its goal and becomes a funded site worth **$100**.

## 6. Pool refund gives the fee back (A starts, B chips in, A cancels)

1. As A: start another pool, $100 goal.
2. As B: chip in $10 (pay $10.55).
3. As A: open the pool's manage panel, Cancel and refund.
4. As B: the notification says **$10.55** is on its way back. In the Stripe dashboard (test mode) B's payment shows a $10.55 refund.

## 7. Cleaner payout ignores the fee (C, then A)

1. As C: Earn > Claim a site, claim the step 1 site, do the before and after photos.
2. As A: approve it in the review queue.
3. C is paid exactly the payout rule amount. The site's available amount drops by that amount and nothing else.

## 8. Support a group (only if a Plus group is set up)

1. Needs a Plus group that is open to sponsors with payouts ready (none locally yet).
2. On the group page tap Support, $50. Expect "Goes to {group}" $50.00 / $2.75 / $52.75, Checkout matches, and the review queue shows $50.

## Done when

All of the above match, and the only surprise is the possible 1 cent rounding gap in 4.4.
