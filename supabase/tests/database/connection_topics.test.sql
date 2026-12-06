-- A tie's private topics and relationship label: bounded, never null, and never in paths_to,
-- which shows one user's friends to another.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(8);

insert into people (id, name) values
  ('eeeeeeee-0000-4000-8000-000000000201', 'Maya'),
  ('eeeeeeee-0000-4000-8000-000000000202', 'Noah');
insert into users (id, person_id, phone) values
  ('ffffffff-0000-4000-8000-000000000201', 'eeeeeeee-0000-4000-8000-000000000201', '+14165550223');
insert into connections (user_id, person_id, sources) values
  ('ffffffff-0000-4000-8000-000000000201', 'eeeeeeee-0000-4000-8000-000000000202', '{imessage}');

select is((select topics from connections where user_id = 'ffffffff-0000-4000-8000-000000000201'), '{}'::text[],
  'a tie starts with no topics');
select lives_ok(
  $$update connections set topics = '{hockey,fundraising,climbing,rent,music,travel}', label = 'college roommate'
    where user_id = 'ffffffff-0000-4000-8000-000000000201'$$,
  'six topics and a label are stored');
select throws_ok(
  $$update connections set topics = '{a,b,c,d,e,f,g}' where user_id = 'ffffffff-0000-4000-8000-000000000201'$$,
  '23514', null, 'a tie holds at most six topics');
select throws_ok(
  $$update connections set topics = null where user_id = 'ffffffff-0000-4000-8000-000000000201'$$,
  '23502', null, 'topics is never null, only empty');
select throws_ok(
  $$update connections set label = repeat('x', 31) where user_id = 'ffffffff-0000-4000-8000-000000000201'$$,
  '23514', null, 'a label is at most 30 characters');
select throws_ok(
  $$update connections set label = ' ' where user_id = 'ffffffff-0000-4000-8000-000000000201'$$,
  '23514', null, 'a blank label is stored as null, not as blank text');
select throws_ok(
  $$update connections set label = ' ' || repeat('x', 30) || ' ' where user_id = 'ffffffff-0000-4000-8000-000000000201'$$,
  '23514', null, 'a label is stored trimmed, so spaces cannot carry it past 30 characters');
select ok(
  pg_get_function_result('paths_to(uuid, uuid)'::regprocedure) !~ '\m(topics|label)\M',
  'paths_to never returns a tie''s topics or label');

select * from finish();
rollback;
