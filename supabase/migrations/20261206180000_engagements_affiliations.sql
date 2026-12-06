-- Public engagement between people, and the organisations they belong to (docs/6).
--
-- engagements: who replies to, quotes, reposts or mentions whom. Shared, like follows: every row
-- is visible on the platform to anyone. One row per pair, platform and kind; count is how many of
-- the posts read in the last fetch did it, so a refetch replaces it rather than adding to it.
create table engagements (
  from_person_id uuid not null references people (id) on delete cascade,
  to_person_id   uuid not null references people (id) on delete cascade,
  platform       text not null check (platform in ('x', 'instagram')),
  kind           text not null check (kind in ('reply', 'comment', 'mention', 'quote', 'repost')),
  count          int not null check (count > 0),
  first_at       timestamptz not null,
  last_at        timestamptz not null,
  source         text not null check (source in ('x_api', 'socialcrawl', 'composio:x', 'composio:instagram')),
  fetched_at     timestamptz not null default now(),
  primary key (from_person_id, to_person_id, platform, kind),
  check (from_person_id <> to_person_id),
  check (first_at <= last_at)
);

create index engagements_to_person_idx on engagements (to_person_id);
alter table engagements enable row level security;

-- affiliations: companies, schools and other organisations. key is what two people's rows match
-- on: the organisation's platform id where there is one ('x:<user id>' for an X affiliate badge),
-- else a normalised name. user_id is null for a public fact; set when only that user's private
-- data revealed it, and then used only for that user.
create table affiliations (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references people (id) on delete cascade,
  kind       text not null check (kind in ('company', 'school', 'community', 'organization')),
  name       text not null check (name <> ''),
  key        text not null check (key <> ''),
  role       text,
  starts_on  date,
  ends_on    date,
  user_id    uuid references users (id) on delete cascade,
  source     text not null check (source <> ''),
  updated_at timestamptz not null default now(),
  check (starts_on is null or ends_on is null or starts_on <= ends_on)
);

create index affiliations_kind_key_idx on affiliations (kind, key);
create unique index affiliations_public_key on affiliations (person_id, kind, key, source) where user_id is null;
create unique index affiliations_private_key on affiliations (user_id, person_id, kind, key, source) where user_id is not null;
alter table affiliations enable row level security;
