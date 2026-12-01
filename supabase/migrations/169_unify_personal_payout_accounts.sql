-- One Stripe Connect account per person (and mode), shared by Hire and Earn.
--
-- Cleaners used to keep their account on cleaner_profiles while Earn used payout_accounts, so someone who set up
-- Earn first had to onboard again as a cleaner and ended up with two accounts. The backend now reads and writes
-- payout_accounts only. This copies every cleaner account across. Additive and safe to re-run: the
-- cleaner_profiles columns stay (unused) and are dropped in a later migration once this is deployed.
--
-- When a person has both, the cleaner account is kept unless only the Earn one can receive payouts. The other
-- account stays in Stripe untouched; money already sent to it is unaffected.

-- Test mode
INSERT INTO payout_accounts (user_id, stripe_connect_account_id, payouts_enabled)
SELECT user_id, stripe_connect_account_id, payouts_enabled
FROM cleaner_profiles
WHERE stripe_connect_account_id IS NOT NULL
ON CONFLICT (user_id) DO UPDATE
  SET stripe_connect_account_id = EXCLUDED.stripe_connect_account_id,
      payouts_enabled = EXCLUDED.payouts_enabled
  WHERE payout_accounts.stripe_connect_account_id IS NULL
     OR EXCLUDED.payouts_enabled
     OR NOT payout_accounts.payouts_enabled;

-- Live mode
INSERT INTO payout_accounts (user_id, stripe_connect_account_id_live, payouts_enabled_live)
SELECT user_id, stripe_connect_account_id_live, payouts_enabled_live
FROM cleaner_profiles
WHERE stripe_connect_account_id_live IS NOT NULL
ON CONFLICT (user_id) DO UPDATE
  SET stripe_connect_account_id_live = EXCLUDED.stripe_connect_account_id_live,
      payouts_enabled_live = EXCLUDED.payouts_enabled_live
  WHERE payout_accounts.stripe_connect_account_id_live IS NULL
     OR EXCLUDED.payouts_enabled_live
     OR NOT payout_accounts.payouts_enabled_live;
