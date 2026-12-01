-- Drop the old per-cleaner Stripe Connect columns. Follow-up to 169.
--
-- Hire and Earn share one account per person in payout_accounts, and the backend no longer reads these columns.
-- HOLD: run only after the 169 backend is deployed to prod. The code before that still reads them.
--
-- Safety check: stops without changing anything if a cleaner account was never copied into payout_accounts.
-- If it fails, run 169 again, then this.

DO $$
DECLARE
  missing integer;
BEGIN
  SELECT count(*) INTO missing
  FROM cleaner_profiles c
  LEFT JOIN payout_accounts p USING (user_id)
  WHERE (c.stripe_connect_account_id IS NOT NULL AND p.stripe_connect_account_id IS NULL)
     OR (c.stripe_connect_account_id_live IS NOT NULL AND p.stripe_connect_account_id_live IS NULL);
  IF missing > 0 THEN
    RAISE EXCEPTION '% cleaner payout account(s) are not in payout_accounts yet. Run migration 169 again first.', missing;
  END IF;
END $$;

ALTER TABLE cleaner_profiles
  DROP COLUMN IF EXISTS stripe_connect_account_id,
  DROP COLUMN IF EXISTS stripe_connect_account_id_live,
  DROP COLUMN IF EXISTS payouts_enabled,
  DROP COLUMN IF EXISTS payouts_enabled_live;
