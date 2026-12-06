-- Likes join the engagement kinds. They come only from reading a friend's own posts as that friend:
-- X shows who liked a post to its author alone.
alter table engagements drop constraint engagements_kind_check;
alter table engagements add constraint engagements_kind_check
  check (kind in ('reply', 'comment', 'mention', 'quote', 'repost', 'like'));

-- When each paid read for interactions last ran, so it runs at most once in 30 days, including the
-- reads that found nothing (those leave no engagements row to date them).
--   own_posts:   person_id's own last posts, read as them (other_id is null).
--   pair_search: a search of person_id's posts that name other_id.
create table interaction_reads (
  person_id uuid not null references people (id) on delete cascade,
  other_id  uuid references people (id) on delete cascade,
  kind      text not null check (kind in ('own_posts', 'pair_search')),
  read_at   timestamptz not null default now(),
  check ((kind = 'own_posts') = (other_id is null)),
  unique nulls not distinct (person_id, other_id, kind)
);

create index interaction_reads_other_idx on interaction_reads (other_id);
alter table interaction_reads enable row level security;
