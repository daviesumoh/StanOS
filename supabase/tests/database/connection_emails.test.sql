-- A contact's email addresses, private to the user whose contacts or mail they came from. They
-- sit on that user's connection, like its phone, and paths_to never returns them.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(10);

insert into people (id, name) values
  ('eeeeeeee-0000-4000-8000-000000000401', 'Maya'),
  ('eeeeeeee-0000-4000-8000-000000000402', 'Noah');
insert into users (id, person_id, phone) values
  ('ffffffff-0000-4000-8000-000000000401', 'eeeeeeee-0000-4000-8000-000000000401', '+14165550423');
insert into connections (user_id, person_id, sources) values
  ('ffffffff-0000-4000-8000-000000000401', 'eeeeeeee-0000-4000-8000-000000000402', '{gmail}');

select is((select emails from connections where user_id = 'ffffffff-0000-4000-8000-000000000401'), '{}'::text[],
  'a tie starts with no emails');
select lives_ok(
  $$update connections set emails = '{noah@example.com,noah.k@work.example}' where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  'a tie keeps the contact''s addresses');
select throws_ok(
  $$update connections set emails = '{Noah@Example.com}' where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  '23514', null, 'addresses are stored lowercased, so one address matches once');
select throws_ok(
  $$update connections set emails = '{not-an-address}' where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  '23514', null, 'each entry must look like an address');
select throws_ok(
  $$update connections set emails = array['a@x.co', null] where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  '23514', null, 'no entry is null');
select throws_ok(
  $$update connections set emails = array(select 'n' || i || '@x.co' from generate_series(1, 11) i) where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  '23514', null, 'a tie keeps at most 10 addresses');
select throws_ok(
  $$update connections set emails = array['a@b.co c@d.co'] where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  '23514', null, 'one element holds one address, not two separated by a space');
select throws_ok(
  $$update connections set emails = array[E'a@b.co\tc@d.co'] where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  '23514', null, 'nor two separated by a tab');
select throws_ok(
  $$update connections set emails = null where user_id = 'ffffffff-0000-4000-8000-000000000401'$$,
  '23502', null, 'emails is never null, only empty');
select ok(
  pg_get_function_result('paths_to(uuid, uuid)'::regprocedure) !~ '\memails\M',
  'paths_to never returns a tie''s emails');

select * from finish();
rollback;
