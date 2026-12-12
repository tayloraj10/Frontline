-- Photo auto-fill for the cleanup and trash report forms. One row per analysis: it backs the daily
-- caps, tracks token spend and keeps what the model suggested so it can be compared with what the
-- person actually submitted (match on the photo URL).
CREATE TABLE vision_analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('cleanup', 'trash_report')),
  photo_urls text[] NOT NULL,
  model text,
  input_tokens integer,
  output_tokens integer,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX vision_analyses_created_at_idx ON vision_analyses (created_at);

-- Only the backend reads or writes this table.
ALTER TABLE vision_analyses ENABLE ROW LEVEL SECURITY;

INSERT INTO game_settings (key, value, category, label, description) VALUES
  ('vision_autofill_enabled', 1, 'automation', 'Photo auto-fill',
   'Read photos with AI to pre-fill the cleanup and trash report forms. Each analysis costs money. Turn off to stop all analyses.'),
  ('vision_autofill_public', 0, 'automation', 'Photo auto-fill for everyone',
   'While off, only site admins get photo auto-fill. Turn on to open it to all signed-in users (needs Photo auto-fill on).'),
  ('vision_daily_cap_per_user', 10, 'automation', 'Photo analyses per person per day',
   'Most photo analyses one person can trigger in 24 hours.'),
  ('vision_daily_cap_global', 100, 'automation', 'Photo analyses per day, everyone',
   'Most photo analyses across the whole app in 24 hours. This is the spending safety net.')
ON CONFLICT (key) DO NOTHING;
