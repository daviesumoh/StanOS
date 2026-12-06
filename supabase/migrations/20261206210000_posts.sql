-- A person's own recent public posts, kept as text so search can embed what they actually talk
-- about, not only their one-line bio. Only their own words: a repost is the original author's
-- text, so it is not kept. Each read replaces the person's earlier posts from that source, so the
-- table holds at most one page per person and source.

create table posts (
  platform     text not null check (platform in ('x', 'instagram')),
  post_id      text not null check (post_id ~ '^[0-9A-Za-z_-]{1,64}$'),
  person_id    uuid not null references people (id) on delete cascade,
  kind         text not null check (kind in ('post', 'quote')),
  text         text not null check (text <> '' and length(text) <= 4000),
  published_at timestamptz not null,
  source       text not null check (source in ('x_api', 'socialcrawl', 'apify')),
  fetched_at   timestamptz not null default now(),
  primary key (platform, post_id)
);

create index posts_person_idx on posts (person_id, published_at desc);

alter table posts enable row level security;
