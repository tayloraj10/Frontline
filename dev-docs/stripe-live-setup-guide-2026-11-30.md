# Stripe Live Setup Guide (2026-11-30)

Checklist for turning on live Stripe. Details for each dashboard screen are in `stripe-go-live-runbook-2026-11-01.md` (section numbers below point there). Every step here is done by you: Claude does not touch prod, Railway or the Stripe dashboard.

## How the switch works

- `STRIPE_LIVE` on the Railway backend service picks the Stripe account: `true` is live, `false` or unset is test. Change it and redeploy. Any value other than true/false/1/0/yes/no/on/off stops the backend from starting.
- Railway holds both key sets side by side: `STRIPE_TEST_*` and `STRIPE_LIVE_*`.
- A key in the wrong slot (a `sk_test_` key in `STRIPE_LIVE_SECRET_KEY` or the reverse) is treated as missing, never used.
- The webhook accepts the test and live signing secrets at the same time and handles each event in its own mode.
- Data is not wiped. Stripe ids have a test column and a `_live` column, and money rows carry a `livemode` flag (migration 168). Flipping back to test brings the sandbox data back.
- Listings only show the current mode: sponsored sites and areas (list, map, event area picker), open Hire jobs, and community pools. Claiming a site, attaching an event to an area, taking a job and contributing to a pool also refuse the other mode's rows. A pool nobody has paid into yet shows in both modes. History (impact stats, past claims, finished jobs) is not filtered.
- This is separate from the game settings in Admin > Settings > Payments (`payments_enabled`, `payments_admin_preview`, `marketplace_enabled`), which still control who sees payments.

## Done

- [x] Migration 168 applied to prod, `stripe-live-mode` merged and deployed.
- [x] Railway moved to the new names: `STRIPE_TEST_*` set, `STRIPE_LIVE=false`, `STRIPE_MODE` and the old unprefixed vars deleted.
- [x] Live account submitted to Stripe for approval (EIN, legal name, representative, Novo bank account).

## Remaining step A. Check the live Stripe and Connect setup (runbook section 1)

In the Stripe dashboard, leave the sandbox and open the live account.

Account:

- [ ] Approval came through: no "action required" banner, charges and payouts both enabled. Watch email for requests for more documents.
- [ ] Novo is the payout bank (Settings > Business > Bank accounts) and is verified. If Stripe sent micro deposits, confirm the amounts from the Novo app.
- [ ] Public details: business name, website `https://www.frontlinemaps.com`, support email, statement descriptor (for example `FRONTLINE`). This is the name customers see on Checkout and card statements.
- [ ] 2FA on for your Stripe login.
- [ ] 1a. Branding, customer receipt emails, decide on Stripe Tax.

Connect:

- [ ] 1b. Connect is set up in live mode (it does not carry over from the sandbox): platform or marketplace, Express accounts, United States, platform profile (platform handles refunds and disputes), Connect branding.
- [ ] The platform account is **not restricted** (Connect > Settings and the Connect overview).

Products, portal, keys, webhooks:

- [ ] 1c. Product **Frontline Plus** with two monthly prices (individual and group, both $5 for now). Copy both `price_...` ids.
- [ ] 1d. Settings > Billing > Customer portal in live mode: allow cancel, payment method update, invoice history, then **Save**.
- [ ] 1e. Developers > API keys: copy the live secret key `sk_live_...` straight into Railway (step B). The publishable key is not needed.
- [ ] 1f. Developers > Webhooks: add endpoint `https://frontline-production-fceb.up.railway.app/api/payments/webhooks/stripe` with these events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`, `charge.refunded`, `account.updated`, `charge.dispute.created`, `transfer.reversed`. Turn on "Listen to events on Connected accounts" (or make a second endpoint for Connect). Copy each signing secret `whsec_...`.

Save every value in your password manager, never in the repo.

## Remaining step B. Live vars into Railway

Keep `STRIPE_LIVE=false` while adding these, so nothing changes for users yet.

| Variable | Value |
|---|---|
| `STRIPE_LIVE_SECRET_KEY` | `sk_live_...` |
| `STRIPE_LIVE_WEBHOOK_SECRET` | main live endpoint signing secret |
| `STRIPE_LIVE_CONNECT_WEBHOOK_SECRET` | live Connect endpoint secret (empty if one endpoint receives both) |
| `STRIPE_LIVE_PRICE_ID_INDIVIDUAL` | live individual price id |
| `STRIPE_LIVE_PRICE_ID_GROUP` | live group price id |

- [ ] Deploy.
- [ ] In the **live** dashboard, use "Send test webhook" on each endpoint. Should return **200**. 400 means a wrong secret, 503 means the secret is not set. Run it once in the **test** dashboard too to confirm sandbox still works.
- [ ] Check `FRONTEND_URL`, `ADMIN_API_SECRET` and `CORS_ORIGINS` are right (runbook section 2). The sweep cron and Vercel need no Stripe changes.

## Then. Flip to live and test with real money

- [ ] Admin > Settings > Payments: `payments_enabled` off, `payments_admin_preview` on.
- [ ] Remove seeded marketplace data (`POST /api/admin/seed/marketplace` with `remove=true`).
- [ ] Set `STRIPE_LIVE=true` and deploy.
- [ ] Run the real-money admin test in runbook section 5 with small amounts: Plus, sponsorship, cleaner payout onboarding, Earn, group payouts, Hire (add, change and remove a card), sweep, alerts. Refund your test charges afterward.
- [ ] Check Developers > Logs and Events in the live dashboard for any 4xx or 5xx.
- [ ] Only then turn on `payments_enabled` (runbook section 6).

## Rollback

Set `STRIPE_LIVE=false` and deploy. Nothing is deleted. Live data stays in the `_live` columns and `livemode` rows and comes back on the next flip to live.

## After launch

- Users re-onboard Connect and re-add cards once in live. Their sandbox ids stay untouched.
- Optional cleanup of sandbox sponsorships, pools and jobs later with a reviewed `WHERE NOT livemode` delete, run read only first.
- Consider a restricted API key instead of the standard secret key (runbook 1e lists the permissions).
