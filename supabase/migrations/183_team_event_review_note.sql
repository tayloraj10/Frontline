-- Optional reason a reviewer gives when flagging a team event submission.
-- Lives on the edit log, which only site admins can read directly, so it stays private.
ALTER TABLE team_event_submission_edits ADD COLUMN IF NOT EXISTS review_note TEXT;
