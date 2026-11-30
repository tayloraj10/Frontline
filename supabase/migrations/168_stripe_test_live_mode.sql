-- Stripe test/live switch (backend/app/services/stripe_mode.py). Additive only: nothing is dropped or rewritten.
--
-- Stripe ids exist in one mode only, so a sandbox customer id is "No such customer" in live and the reverse.
-- 1. Cached ids and the flags derived from them get a live twin column. The existing unsuffixed columns hold
--    test-mode values, which is what every existing row already is.
-- 2. Money rows get a livemode flag. Existing rows are all sandbox, so the default false is correct for them.
--    The backend writes the flag explicitly on every new row.

-- 1. Per-mode cached ids ------------------------------------------------------------------------------

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS stripe_customer_id_live text UNIQUE,
  ADD COLUMN IF NOT EXISTS hire_card_on_file_live boolean NOT NULL DEFAULT false;

ALTER TABLE groups
  ADD COLUMN IF NOT EXISTS stripe_customer_id_live text UNIQUE;

ALTER TABLE cleaner_profiles
  ADD COLUMN IF NOT EXISTS stripe_connect_account_id_live text UNIQUE,
  ADD COLUMN IF NOT EXISTS payouts_enabled_live boolean NOT NULL DEFAULT false;

ALTER TABLE payout_accounts
  ADD COLUMN IF NOT EXISTS stripe_connect_account_id_live text UNIQUE,
  ADD COLUMN IF NOT EXISTS payouts_enabled_live boolean NOT NULL DEFAULT false;

ALTER TABLE group_payout_accounts
  ADD COLUMN IF NOT EXISTS stripe_connect_account_id_live text UNIQUE,
  ADD COLUMN IF NOT EXISTS payouts_enabled_live boolean NOT NULL DEFAULT false;

-- 2. Mode flag on money rows ---------------------------------------------------------------------------

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS livemode boolean NOT NULL DEFAULT false;
ALTER TABLE sponsorships ADD COLUMN IF NOT EXISTS livemode boolean NOT NULL DEFAULT false;
ALTER TABLE sponsorship_pool_contributions ADD COLUMN IF NOT EXISTS livemode boolean NOT NULL DEFAULT false;
ALTER TABLE marketplace_jobs ADD COLUMN IF NOT EXISTS livemode boolean NOT NULL DEFAULT false;
ALTER TABLE stripe_webhook_events ADD COLUMN IF NOT EXISTS livemode boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS subscriptions_owner_mode_idx ON subscriptions (owner_type, owner_id, livemode);

-- 3. The live twins are as privileged as the originals (see migration 136) ------------------------------

CREATE OR REPLACE FUNCTION guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 OR is_site_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin
     OR NEW.points IS DISTINCT FROM OLD.points
     OR NEW.spendable_points IS DISTINCT FROM OLD.spendable_points
     OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
     OR NEW.stripe_customer_id_live IS DISTINCT FROM OLD.stripe_customer_id_live
     OR NEW.hire_card_on_file IS DISTINCT FROM OLD.hire_card_on_file
     OR NEW.hire_card_on_file_live IS DISTINCT FROM OLD.hire_card_on_file_live
     OR NEW.first_cleanup_bonus_claimed_at IS DISTINCT FROM OLD.first_cleanup_bonus_claimed_at
     OR NEW.first_checkin_bonus_claimed_at IS DISTINCT FROM OLD.first_checkin_bonus_claimed_at THEN
    RAISE EXCEPTION 'this profile field can only be changed by an admin';
  END IF;
  RETURN NEW;
END;
$$;
