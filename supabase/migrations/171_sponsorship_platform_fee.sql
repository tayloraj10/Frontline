-- Service fee on sponsorships, "Add money" top-ups and pool contributions, set up the same way as Hire jobs
-- (marketplace_jobs.platform_fee_cents + fee_on_top).
--
-- The fee is added on top at checkout (game_settings.marketplace_platform_fee_percent, 5.5% by default), so the
-- whole amount_cents still goes to cleanups. Refunds give the fee back too.
-- Existing rows keep platform_fee_cents = 0 and fee_on_top = false: they were charged with no fee.

ALTER TABLE sponsorships
  ADD COLUMN IF NOT EXISTS platform_fee_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_on_top boolean NOT NULL DEFAULT false;

ALTER TABLE sponsorship_pool_contributions
  ADD COLUMN IF NOT EXISTS platform_fee_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_on_top boolean NOT NULL DEFAULT false;

-- Ceiling on any single payment (sponsorship, donation, Add money, pool goal, Hire job price), in cents. $10,000 by default.
INSERT INTO game_settings (key, value, category, label, description)
VALUES (
  'max_payment_cents',
  1000000,
  'payments',
  'Maximum payment (cents)',
  'Highest amount allowed for one sponsorship, donation, Add money top-up, pool goal or Hire job price, in cents. Users only see it if they type more.'
)
ON CONFLICT (key) DO NOTHING;
