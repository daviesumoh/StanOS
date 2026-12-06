-- engagements and affiliations: the checks that keep a row meaningful.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(8);

\set sam '''10000000-0000-4000-8000-000000000003'''
\set lena '''10000000-0000-4000-8000-000000000004'''

select throws_ok(
  format($$insert into engagements values (%L, %L, 'x', 'reply', 1, now(), now(), 'x_api')$$, :sam, :sam),
  '23514', null, 'nobody engages with themselves');
select throws_ok(
  format($$insert into engagements values (%L, %L, 'x', 'like', 1, now(), now(), 'x_api')$$, :sam, :lena),
  '23514', null, 'likes are not engagement: they are private on X');
select throws_ok(
  format($$insert into engagements values (%L, %L, 'x', 'mention', 0, now(), now(), 'x_api')$$, :sam, :lena),
  '23514', null, 'a row counts at least one post');
select throws_ok(
  format($$insert into engagements values (%L, %L, 'x', 'mention', 1, now(), now() - interval '1 day', 'x_api')$$, :sam, :lena),
  '23514', null, 'the first post is not after the last');
select throws_ok(
  format($$insert into engagements values (%L, %L, 'x', 'reply', 2, now(), now(), 'x_api')$$, :sam, :lena),
  '23505', null, 'one row per pair, platform and kind');

select throws_ok(
  format($$insert into affiliations (person_id, kind, name, key, source) values (%L, 'organization', 'Toronto Tech Week', 'x:800000099', 'x_api')$$, :sam),
  '23505', null, 'a public affiliation is saved once per person, key and source');
select lives_ok(
  format($$insert into affiliations (person_id, kind, name, key, source, user_id) values (%L, 'organization', 'Toronto Tech Week', 'x:800000099', 'x_api', '20000000-0000-4000-8000-000000000001')$$, :sam),
  'a private copy from one user is separate from the public row');

select results_eq(
  $$select b.person_id from affiliations a join affiliations b on b.kind = a.kind and b.key = a.key and b.person_id <> a.person_id
    where a.person_id = '10000000-0000-4000-8000-000000000003' and a.user_id is null and b.user_id is null$$,
  $$values ('10000000-0000-4000-8000-000000000004'::uuid)$$,
  'two people at one organisation match on its key');

select * from finish();
rollback;
