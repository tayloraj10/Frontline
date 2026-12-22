-- Contact preferences, markets and newsletters.
-- Only the backend reads or writes these tables: RLS is on with no client policies.

create table if not exists markets (
    id uuid primary key default gen_random_uuid(),
    slug text not null unique,
    name text not null,
    active boolean not null default true,
    created_at timestamptz not null default now()
);

insert into markets (slug, name) values
    ('nyc', 'New York City'),
    ('philadelphia', 'Philadelphia'),
    ('chicago', 'Chicago'),
    ('los-angeles', 'Los Angeles')
on conflict (slug) do nothing;

-- Private: profiles is publicly readable, so phone and email consent live here.
create table if not exists user_contact_prefs (
    user_id uuid primary key references profiles(id) on delete cascade,
    marketing_emails boolean not null default false,
    -- null = never asked about marketing email
    marketing_emails_changed_at timestamptz,
    marketing_source text check (marketing_source in ('popup', 'signup', 'settings', 'unsubscribe', 'complaint')),
    phone text,
    contact_prompted_at timestamptz,
    resend_email text,
    resend_synced_at timestamptz,
    updated_at timestamptz not null default now()
);

create table if not exists user_markets (
    user_id uuid not null references profiles(id) on delete cascade,
    market_id uuid not null references markets(id) on delete cascade,
    primary key (user_id, market_id)
);

-- 'general' or a market slug -> Resend segment
create table if not exists newsletter_segments (
    key text primary key,
    resend_segment_id text not null
);

create table if not exists newsletters (
    id uuid primary key default gen_random_uuid(),
    created_by uuid references profiles(id) on delete set null,
    sent_by uuid references profiles(id) on delete set null,
    subject text not null,
    body text not null default '',
    image_url text,
    pdf_url text,
    market_id uuid references markets(id),
    status text not null default 'draft' check (status in ('draft', 'sending', 'sent', 'failed')),
    recipient_count int,
    sent_at timestamptz,
    resend_broadcast_id text,
    error text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table markets enable row level security;
alter table user_contact_prefs enable row level security;
alter table user_markets enable row level security;
alter table newsletter_segments enable row level security;
alter table newsletters enable row level security;
