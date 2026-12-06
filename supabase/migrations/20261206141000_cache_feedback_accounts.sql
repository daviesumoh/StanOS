-- App state that lives in files on the server today (issue #1, "run the live app on Postgres").

-- lib/cache.ts: namespaced keys with an optional expiry. Besides real caches it holds state that
-- must survive a restart: cards, intro hand-offs, opt-ins, sign-in attempts. A cleared key is
-- deleted, so value is never null.
create table cache_entries (
  namespace  text not null check (namespace ~ '^[a-z0-9_-]+(:[a-z0-9_-]+)?$'),
  key        text not null,
  value      jsonb not null,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (namespace, key)
);
create index cache_entries_expires_idx on cache_entries (expires_at) where expires_at is not null;

-- lib/feedback.ts: a tapback or "feedback: ..." on a StanOS reply. It quotes the reply and the
-- user's message before it, so it is private to the user and goes with them.
create table feedback (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references users (id) on delete cascade,
  at       timestamptz not null default now(),
  rating   text check (rating in ('good', 'bad', 'unclear', 'funny')),
  reaction text,
  reply    text,
  asked    text,
  comment  text check (char_length(comment) <= 500)
);
create index feedback_user_idx on feedback (user_id, at desc);
create index feedback_at_idx on feedback (at desc);

alter table cache_entries enable row level security;
alter table feedback      enable row level security;

-- A user can connect several Gmail, Google Calendar and Outlook accounts: each is its own row,
-- named by the account's id (lib/account/composio-connect.ts, lib/sync/flow.ts). An Apple
-- Calendar link is named by a hash of the link (lib/account/ics-connect.ts), and an uploaded
-- export by its kind (lib/ingest/detect.ts). Bare 'outlook' and 'contacts' are the rows the
-- Postgres store's connect flow writes (20261206140000_messaging_store.sql); this check replaces
-- that one and keeps them.
alter table accounts drop constraint accounts_provider_check;
alter table accounts add constraint accounts_provider_check check (
  provider in (
    'x', 'instagram', 'linkedin', 'gmail', 'stan', 'kernel:luma', 'kernel:linkedin', 'kernel:instagram',
    'google_calendar', 'luma_host', 'eventbrite', 'browser:luma', 'outlook', 'contacts'
  )
  or provider ~ '^(gmail|google_calendar|outlook):[^[:space:]:]+$'
  or provider ~ '^ics:[0-9a-f]{10}$'
  or provider ~ '^import:(instagram|facebook|linkedin|contacts|calendar|mbox|x|tiktok|snapchat|telegram|whatsapp|discord)$'
);
