-- House-funded sponsorships: Frontline puts its own money into a site or area without a card charge.
-- See dev-docs/house-funded-money-scoping-2026-11-30.md.
--
-- A house row is inserted already 'funded' with no Stripe payment intent, so payouts come straight from the
-- platform balance (earn_payouts.pay_allocation skips source_transaction when there is no payment intent) and a
-- removal refunds nothing. house_funded_by records the admin who created it.
-- Additive only: existing rows are card-funded (false).

ALTER TABLE sponsorships
  ADD COLUMN IF NOT EXISTS house_funded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS house_funded_by uuid REFERENCES profiles(id) ON DELETE SET NULL;
