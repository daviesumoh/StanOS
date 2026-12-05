-- What the gateway, intro flow and job runner need to run on Postgres instead
-- of the in-memory store.

-- waiting_target: the friend said yes but the target already has an open ask,
-- so the ask to the target waits. awaiting_id stays null in this state: no one
-- has been asked yet, so no reply can belong to it.
alter table intros drop constraint intros_status_check;
alter table intros add constraint intros_status_check check (status in (
  'proposed', 'approved', 'asking_friend', 'waiting_target', 'asking_target',
  'connected', 'declined', 'expired', 'skipped'
));

-- The message last sent (or queued) for this intro's current ask, so a queued
-- ask goes out with the wording the user approved.
alter table intros add column draft text;

create table jobs (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('scrape', 'slow_tool', 'reminder')),
  user_id    uuid not null references users (id) on delete cascade,
  run_at     timestamptz not null,
  payload    jsonb not null default '{}',
  done_at    timestamptz,
  created_at timestamptz not null default now()
);

create index jobs_due_idx on jobs (run_at) where done_at is null;
create index jobs_user_id_idx on jobs (user_id);

-- Linq delivery ids already handled. Inserting the id claims the delivery, so
-- a retried webhook is processed once even across server instances.
create table webhook_deliveries (
  delivery_id text primary key,
  received_at timestamptz not null default now()
);

create index webhook_deliveries_received_at_idx on webhook_deliveries (received_at);

alter table jobs               enable row level security;
alter table webhook_deliveries enable row level security;
