-- posts: a person's own public posts, kept as text for search.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(5);

\set sam '''10000000-0000-4000-8000-000000000003'''

select throws_ok(
  format($$insert into posts (platform, post_id, person_id, kind, text, published_at, source) values ('x', '1900000000000000001', %L, 'post', 'again', now(), 'socialcrawl')$$, :sam),
  '23505', null, 'a post is saved once per platform');
select throws_ok(
  format($$insert into posts (platform, post_id, person_id, kind, text, published_at, source) values ('x', '9', %L, 'repost', 'RT someone', now(), 'socialcrawl')$$, :sam),
  '23514', null, 'a repost is not their own words');
select throws_ok(
  format($$insert into posts (platform, post_id, person_id, kind, text, published_at, source) values ('x', '9', %L, 'post', '', now(), 'socialcrawl')$$, :sam),
  '23514', null, 'a post has text');
select throws_ok(
  format($$insert into posts (platform, post_id, person_id, kind, text, published_at, source) values ('x', '9;drop', %L, 'post', 'hi', now(), 'socialcrawl')$$, :sam),
  '23514', null, 'a post id is a plain id');
select is(
  (select confdeltype::text from pg_constraint where conname = 'posts_person_id_fkey'),
  'c', 'deleting a person deletes their posts');

select * from finish();
