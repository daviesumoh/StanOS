-- Semantic people search (lib/embed). One 384-d vector per person per model, computed from the
-- person's text (name, role, org, city, bio, recent posts, handles). text_hash says which text
-- the vector came from, so a job re-embeds only people whose text changed.

create extension if not exists vector with schema extensions;

create table person_embeddings (
  person_id  uuid not null references people (id) on delete cascade,
  model      text not null check (model <> ''),
  embedding  extensions.vector(384) not null,
  text_hash  text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now(),
  primary key (person_id, model)
);

create index person_embeddings_hnsw_idx on person_embeddings
  using hnsw (embedding extensions.vector_cosine_ops);

alter table person_embeddings enable row level security;

-- The k people closest to a query vector, with the search_people filters. similarity is cosine
-- similarity (1 = same direction). followers is the largest follower count across handles.
create function match_people(
  p_query         extensions.vector(384),
  p_model         text,
  p_k             int default 10,
  p_city          text default null,
  p_followers_min int default null,
  p_followers_max int default null,
  p_platform      text default null
)
returns table (person_id uuid, similarity double precision)
language sql
stable
set search_path = public, extensions
as $$
  select e.person_id, 1 - (e.embedding <=> p_query) as similarity
  from person_embeddings e
  join people p on p.id = e.person_id
  where e.model = p_model
    and (p_city is null or lower(p.city) = lower(p_city))
    and (p_platform is null or exists (
          select 1 from handles h where h.person_id = p.id and h.platform = p_platform))
    and (p_followers_min is null and p_followers_max is null or (
          select coalesce(max(h.followers), 0) from handles h where h.person_id = p.id)
          between coalesce(p_followers_min, 0) and coalesce(p_followers_max, 2147483647))
  order by e.embedding <=> p_query
  limit least(greatest(p_k, 1), 200);
$$;

-- Server only, like the tables it reads.
revoke execute on function match_people(extensions.vector, text, int, text, int, int, text) from public, anon, authenticated;
