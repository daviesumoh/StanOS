-- Initial StanOS schema. See docs/2-data-model.md.
--
-- people, handles, follows and following_scrapes are a shared cache of public
-- facts. Everything else belongs to one user. Only the server (service role)
-- reads and writes; RLS is on everywhere with no policies, so anon and
-- authenticated clients see nothing.

-- Shared public cache ---------------------------------------------------------

create table people (
  id           uuid primary key default gen_random_uuid(),
  name         text,
  bio          text,
  city         text,
  org          text,
  role         text,
  refreshed_at timestamptz,
  created_at   timestamptz not null default now()
);

create table handles (
  platform         text not null check (platform in ('instagram', 'x', 'linkedin', 'tiktok')),
  handle           text not null check (handle = lower(handle) and handle <> ''),
  person_id        uuid not null references people (id) on delete cascade,
  -- Usernames change; the platform's own id doesn't. Exports only give
  -- usernames, so this is null until a scrape or API call fills it in.
  platform_user_id text,
  followers        int check (followers >= 0),
  url              text,
  updated_at       timestamptz not null default now(),
  primary key (platform, handle)
);

create unique index handles_platform_user_id_key
  on handles (platform, platform_user_id) where platform_user_id is not null;
create index handles_person_id_idx on handles (person_id);

create table follows (
  follower_id uuid not null references people (id) on delete cascade,
  followed_id uuid not null references people (id) on delete cascade,
  platform    text not null check (platform in ('instagram', 'x', 'linkedin', 'tiktok')),
  seen_at     timestamptz not null default now(),
  primary key (follower_id, followed_id, platform),
  check (follower_id <> followed_id)
);

create index follows_followed_id_idx on follows (followed_id);

-- A missing row in follows means "doesn't follow" only if the follower's list
-- was scraped completely; scrapers can stop at a page or rate limit.
create table following_scrapes (
  person_id   uuid not null references people (id) on delete cascade,
  platform    text not null check (platform in ('instagram', 'x', 'linkedin', 'tiktok')),
  scraped_at  timestamptz not null default now(),
  complete    boolean not null,
  row_count   int not null check (row_count >= 0),
  primary key (person_id, platform)
);

-- Per user --------------------------------------------------------------------

create table users (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null unique references people (id),
  phone      text not null unique check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  name       text,
  city       text,
  created_at timestamptz not null default now()
);

create table accounts (
  user_id      uuid not null references users (id) on delete cascade,
  provider     text not null check (provider in ('x', 'gmail', 'stan', 'kernel:luma', 'kernel:linkedin', 'kernel:instagram')),
  external_id  text not null,
  status       text not null default 'active' check (status in ('active', 'revoked')),
  connected_at timestamptz not null default now(),
  primary key (user_id, provider)
);

create table connections (
  user_id       uuid not null references users (id) on delete cascade,
  person_id     uuid not null references people (id),
  i_follow      boolean not null default false,
  follows_me    boolean not null default false,
  dm_count      int not null default 0 check (dm_count >= 0),
  last_dm_at    timestamptz,
  comment_count int not null default 0 check (comment_count >= 0),
  like_count    int not null default 0 check (like_count >= 0),
  phone         text check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  sources       text[] not null check (
    cardinality(sources) > 0
    and sources <@ array['ig_scrape', 'x_scrape', 'ig_export', 'linkedin', 'contacts', 'manual']
  ),
  updated_at    timestamptz not null default now(),
  primary key (user_id, person_id)
);

create index connections_person_id_idx on connections (person_id);

create table requests (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users (id) on delete cascade,
  text       text not null,
  goal       jsonb not null default '{}',
  status     text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create index requests_user_id_idx on requests (user_id, created_at desc);

create table chats (
  id           uuid primary key default gen_random_uuid(),
  linq_chat_id text not null unique,
  kind         text not null check (kind in ('dm', 'group')),
  -- The user in a private thread; for a group, the user whose request it was.
  user_id      uuid not null references users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  unique (id, user_id)
);

create unique index chats_one_dm_per_user on chats (user_id) where kind = 'dm';

create table intros (
  id              uuid primary key default gen_random_uuid(),
  request_id      uuid not null,
  user_id         uuid not null references users (id) on delete cascade,
  friend_id       uuid references people (id),
  target_id       uuid not null references people (id),
  score           real not null check (score >= 0),
  reason          text not null,
  channel         text check (channel in ('imessage', 'x_dm', 'manual')),
  status          text not null default 'proposed' check (status in (
    'proposed', 'approved', 'asking_friend', 'asking_target',
    'connected', 'declined', 'expired', 'skipped'
  )),
  user_yes_at     timestamptz,
  friend_asked_at timestamptz,
  friend_answer   text check (friend_answer in ('yes', 'no')),
  target_asked_at timestamptz,
  target_answer   text check (target_answer in ('yes', 'no')),
  chat_id         uuid,
  link_code       text unique,
  link_clicks     int not null default 0 check (link_clicks >= 0),
  -- The person this intro is waiting on, if any. Unique below, so a person has
  -- one open ask across both roles and a reply from them maps to one intro.
  awaiting_id     uuid generated always as (
    case status
      when 'asking_friend' then friend_id
      when 'asking_target' then target_id
    end
  ) stored,
  created_at      timestamptz not null default now(),
  check (friend_id is null or friend_id <> target_id),
  check (friend_id is not null or friend_asked_at is null),
  unique (id, user_id),
  -- Composite keys keep an intro's request and group chat owned by the same
  -- user, so deleting one user can't cascade into another's rows.
  foreign key (request_id, user_id) references requests (id, user_id) on delete cascade,
  foreign key (chat_id, user_id) references chats (id, user_id) on delete set null (chat_id)
);

create unique index intros_one_open_ask_per_person on intros (awaiting_id) where awaiting_id is not null;
create index intros_request_id_idx on intros (request_id);
create index intros_user_status_idx on intros (user_id, status);
create index intros_friend_id_idx on intros (friend_id) where friend_id is not null;
create index intros_target_id_idx on intros (target_id);

create table messages (
  id              uuid primary key default gen_random_uuid(),
  chat_id         uuid not null references chats (id) on delete cascade,
  sender_id       uuid references people (id),
  direction       text not null check (direction in ('in', 'out')),
  body            text not null default '',
  attachments     jsonb not null default '[]',
  intro_id        uuid references intros (id) on delete set null,
  linq_message_id text not null unique,
  created_at      timestamptz not null default now(),
  check ((direction = 'out') = (sender_id is null))
);

create index messages_chat_created_idx on messages (chat_id, created_at desc);

create table events (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users (id) on delete cascade,
  url          text not null,
  title        text,
  starts_at    timestamptz,
  attendee_ids uuid[] not null default '{}',
  delete_after timestamptz not null
);

create index events_user_id_idx on events (user_id);
create index events_delete_after_idx on events (delete_after);

create table offerings (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users (id) on delete cascade,
  title       text not null,
  type        text,
  price_cents int check (price_cents >= 0),
  currency    text check (currency ~ '^[A-Z]{3}$'),
  url         text not null,
  source      text not null check (source in ('stan', 'store_page')),
  updated_at  timestamptz not null default now()
);

create index offerings_user_id_idx on offerings (user_id);

-- One row per store order, so a retried sale webhook can't thank a friend twice.
create table sales (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users (id) on delete cascade,
  intro_id     uuid,
  order_id     text not null,
  amount_cents int not null check (amount_cents >= 0),
  currency     text not null check (currency ~ '^[A-Z]{3}$'),
  sold_at      timestamptz not null,
  unique (user_id, order_id),
  foreign key (intro_id, user_id) references intros (id, user_id) on delete set null (intro_id)
);

create index sales_intro_id_idx on sales (intro_id) where intro_id is not null;

create table tool_calls (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users (id) on delete cascade,
  request_id uuid,
  tool       text not null,
  input      jsonb not null default '{}',
  site       text,
  created_at timestamptz not null default now(),
  foreign key (request_id, user_id) references requests (id, user_id) on delete set null (request_id)
);

create index tool_calls_user_created_idx on tool_calls (user_id, created_at desc);

-- Access ----------------------------------------------------------------------

alter table people            enable row level security;
alter table handles           enable row level security;
alter table follows           enable row level security;
alter table following_scrapes enable row level security;
alter table users             enable row level security;
alter table accounts          enable row level security;
alter table connections       enable row level security;
alter table requests          enable row level security;
alter table chats             enable row level security;
alter table intros            enable row level security;
alter table messages          enable row level security;
alter table events            enable row level security;
alter table offerings         enable row level security;
alter table sales             enable row level security;
alter table tool_calls        enable row level security;
