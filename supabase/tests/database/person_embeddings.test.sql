-- person_embeddings and match_people. Vectors are 384-d with one or two non-zero entries, so
-- the expected order is easy to read: e1 = [1,0,...], e2 = [0,1,...].
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(9);

create function pg_temp.v(a float8, b float8) returns extensions.vector language sql as $$
  select (array[a, b] || array_fill(0::float8, array[382]))::extensions.vector
$$;

insert into people (id, name, city) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'Jess',  'Toronto'),
  ('eeeeeeee-0000-4000-8000-000000000002', 'Eve',   'New York'),
  ('eeeeeeee-0000-4000-8000-000000000003', 'Omar',  'Toronto'),
  ('eeeeeeee-0000-4000-8000-000000000004', 'Nobody', 'Toronto');
insert into handles (platform, handle, person_id, followers) values
  ('instagram', 'emb_jess', 'eeeeeeee-0000-4000-8000-000000000001', 45000),
  ('instagram', 'emb_eve',  'eeeeeeee-0000-4000-8000-000000000002', 90000),
  ('tiktok',    'emb_omar', 'eeeeeeee-0000-4000-8000-000000000003', 60000);
insert into person_embeddings (person_id, model, embedding, text_hash) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'm', pg_temp.v(1, 0),    repeat('a', 64)),
  ('eeeeeeee-0000-4000-8000-000000000002', 'm', pg_temp.v(0.9, 0.1), repeat('b', 64)),
  ('eeeeeeee-0000-4000-8000-000000000003', 'm', pg_temp.v(0, 1),    repeat('c', 64)),
  ('eeeeeeee-0000-4000-8000-000000000001', 'other', pg_temp.v(0, 1), repeat('d', 64));

select results_eq(
  $$select person_id from match_people(pg_temp.v(1, 0), 'm', 3)$$,
  $$values ('eeeeeeee-0000-4000-8000-000000000001'::uuid), ('eeeeeeee-0000-4000-8000-000000000002'::uuid), ('eeeeeeee-0000-4000-8000-000000000003'::uuid)$$,
  'nearest first; people without a vector are not returned'
);

select is(
  (select round(similarity::numeric, 3) from match_people(pg_temp.v(1, 0), 'm', 1)),
  1.000,
  'similarity is cosine similarity'
);

select results_eq(
  $$select person_id from match_people(pg_temp.v(1, 0), 'm', 5, p_city => 'toronto')$$,
  $$values ('eeeeeeee-0000-4000-8000-000000000001'::uuid), ('eeeeeeee-0000-4000-8000-000000000003'::uuid)$$,
  'city filter ignores case'
);

select results_eq(
  $$select person_id from match_people(pg_temp.v(1, 0), 'm', 5, p_platform => 'tiktok')$$,
  $$values ('eeeeeeee-0000-4000-8000-000000000003'::uuid)$$,
  'platform filter'
);

select results_eq(
  $$select person_id from match_people(pg_temp.v(1, 0), 'm', 5, p_followers_min => 50000, p_followers_max => 80000)$$,
  $$values ('eeeeeeee-0000-4000-8000-000000000003'::uuid)$$,
  'follower range uses the largest handle'
);

select results_eq(
  $$select person_id from match_people(pg_temp.v(1, 0), 'other', 5)$$,
  $$values ('eeeeeeee-0000-4000-8000-000000000001'::uuid)$$,
  'only vectors from the asked model'
);

select throws_ok(
  $$insert into person_embeddings (person_id, model, embedding, text_hash)
    values ('eeeeeeee-0000-4000-8000-000000000004', 'm', '[1,2,3]', repeat('e', 64))$$,
  '22000',
  null,
  'vectors must be 384-d'
);

select throws_ok(
  $$insert into person_embeddings (person_id, model, embedding, text_hash)
    values ('eeeeeeee-0000-4000-8000-000000000004', 'm', pg_temp.v(1, 0), 'nothex')$$,
  '23514',
  null,
  'text_hash must be a sha256 hex digest'
);

select ok(
  not has_function_privilege('anon', 'match_people(extensions.vector, text, int, text, int, int, text)', 'execute'),
  'anon cannot call match_people'
);

select * from finish();
rollback;
