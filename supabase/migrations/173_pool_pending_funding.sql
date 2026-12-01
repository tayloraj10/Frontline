-- A pool is created together with its starter's first contribution. Until that payment lands the pool
-- sits in pending_funding: hidden from everyone but its creator. If checkout is abandoned or expires
-- the row is deleted, so there is no such thing as a saved draft.

ALTER TABLE sponsorship_pools DROP CONSTRAINT sponsorship_pools_status_check;
ALTER TABLE sponsorship_pools
  ADD CONSTRAINT sponsorship_pools_status_check
  CHECK (status IN ('pending_funding', 'open', 'goal_missed', 'handoff', 'voting', 'choosing', 'active', 'closed', 'expired', 'cancelled'));
