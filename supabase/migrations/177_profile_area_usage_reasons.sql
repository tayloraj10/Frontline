-- Optional profile area, a list of why the user is on Frontline. Additive only.
-- home_area is free text kept general on purpose (city or region, never an address).
-- usage_reasons holds keys from the edit profile form (run_group, track_data, get_paid, ...).
-- Both show on the user's profile page only, not on leaderboards.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS home_area text CHECK (home_area IS NULL OR char_length(home_area) <= 60),
  ADD COLUMN IF NOT EXISTS usage_reasons text[] NOT NULL DEFAULT '{}' CHECK (cardinality(usage_reasons) <= 12);

-- Which causes the user cares about most (keys from frontend/src/lib/usageReasons.ts).
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS interests text[] NOT NULL DEFAULT '{}' CHECK (cardinality(interests) <= 12);
