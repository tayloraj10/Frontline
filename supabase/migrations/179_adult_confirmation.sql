-- 18+ is required for anything payment related. This records the confirmation for people who have not
-- signed an agreement with the 18+ box ticked.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS adult_confirmed_at timestamptz;
