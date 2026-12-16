-- Admin CRM. App users are not copied here: a contact row is created only for an outside
-- contact, or the first time an admin adds a tag, note, task or deal to an app user.

CREATE TABLE crm_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  email text,
  name text,
  organization text,
  contact_type text CHECK (contact_type IN ('funder', 'sponsor', 'partner', 'press', 'government', 'volunteer', 'other')),
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_contacts_identified CHECK (user_id IS NOT NULL OR name IS NOT NULL OR email IS NOT NULL)
);

CREATE UNIQUE INDEX crm_contacts_outside_email_idx ON crm_contacts (lower(email)) WHERE user_id IS NULL;

CREATE TABLE crm_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES crm_contacts(id) ON DELETE CASCADE,
  author_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX crm_notes_contact_idx ON crm_notes (contact_id, created_at DESC);

CREATE TABLE crm_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES crm_contacts(id) ON DELETE CASCADE,
  title text NOT NULL,
  due_date date,
  done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX crm_tasks_open_idx ON crm_tasks (due_date) WHERE done_at IS NULL;

CREATE TABLE crm_deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES crm_contacts(id) ON DELETE CASCADE,
  pipeline text NOT NULL CHECK (pipeline IN ('funding', 'sponsor', 'partner')),
  stage text NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead', 'contacted', 'meeting', 'committed', 'declined')),
  title text NOT NULL,
  amount_cents bigint CHECK (amount_cents >= 0),
  next_step text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE crm_saved_filters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  filters jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Who took email addresses out of the CRM, when, and with which filters.
CREATE TABLE crm_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('copy', 'csv')),
  filters jsonb NOT NULL,
  row_count integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Only the backend reads or writes these tables: RLS on, no client policies.
ALTER TABLE crm_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_saved_filters ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_exports ENABLE ROW LEVEL SECURITY;
