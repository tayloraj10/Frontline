-- House-funded Hire jobs and pool contributions (Frontline pays from its Stripe platform balance, no card involved).
-- Follows 175 (sponsorships). Additive only.

ALTER TABLE marketplace_jobs
  ADD COLUMN IF NOT EXISTS house_funded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS house_funded_by uuid REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE sponsorship_pool_contributions
  ADD COLUMN IF NOT EXISTS house_funded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS house_funded_by uuid REFERENCES profiles(id) ON DELETE SET NULL;
