-- When each X account's profile and posts were last read, so a refresh skips what is still fresh
-- instead of paying X for it again.
alter table handles add column profile_read_at timestamptz;

-- One row per person and platform whose posts were read for engagements, even when they showed
-- none: "read, nothing found" is different from "never read".
create table post_scrapes (
  person_id  uuid not null references people (id) on delete cascade,
  platform   text not null check (platform in ('x', 'instagram')),
  scraped_at timestamptz not null default now(),
  posts      int not null check (posts >= 0),
  source     text not null check (source in ('x_api', 'socialcrawl', 'apify')),
  primary key (person_id, platform)
);

alter table post_scrapes enable row level security;
