-- interaction_reads: one record per read, so each paid read runs at most once in 30 days.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(5);

\set sam '''10000000-0000-4000-8000-000000000003'''
\set lena '''10000000-0000-4000-8000-000000000004'''

select lives_ok(
  format($$insert into engagements values (%L, %L, 'x', 'like', 2, now(), now(), 'composio:x')$$, :sam, :lena),
  'a like on the friend''s own post is engagement');
select lives_ok(
  format($$insert into interaction_reads (person_id, kind) values (%L, 'own_posts')$$, :lena),
  'a friend''s own posts are read with no other person');
select throws_ok(
  format($$insert into interaction_reads (person_id, kind) values (%L, 'own_posts')$$, :lena),
  '23505', null, 'one own-posts read per person, though other_id is null');
select throws_ok(
  format($$insert into interaction_reads (person_id, kind) values (%L, 'pair_search')$$, :sam),
  '23514', null, 'a pair search names the other person');
select throws_ok(
  format($$insert into interaction_reads (person_id, other_id, kind) values (%L, %L, 'own_posts')$$, :lena, :sam),
  '23514', null, 'an own-posts read names nobody else');

select * from finish();
rollback;
