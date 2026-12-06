-- How StanOS reaches a user: a phone number, an Apple ID email (iMessage), their X account (DMs
-- to @stanos__), or only a web page (a card scanned on the web). Each is its own column, and
-- every user has at least one.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(12);

insert into people (id, name) values
  ('eeeeeeee-0000-4000-8000-000000000501', 'Xavi'),
  ('eeeeeeee-0000-4000-8000-000000000502', 'Wren'),
  ('eeeeeeee-0000-4000-8000-000000000503', 'Iris'),
  ('eeeeeeee-0000-4000-8000-000000000504', 'Nobody'),
  ('eeeeeeee-0000-4000-8000-000000000505', 'Twin');

select lives_ok(
  $$insert into users (id, person_id, x_user_id) values ('ffffffff-0000-4000-8000-000000000501', 'eeeeeeee-0000-4000-8000-000000000501', '1234567890')$$,
  'a user who only DMs on X has an X user id and no phone');
select lives_ok(
  $$insert into users (id, person_id, web_token) values ('ffffffff-0000-4000-8000-000000000502', 'eeeeeeee-0000-4000-8000-000000000502', '0123456789abcdef0123456789abcdef')$$,
  'a web card sign-up has a web token and no phone');
select lives_ok(
  $$insert into users (id, person_id, imessage_email) values ('ffffffff-0000-4000-8000-000000000503', 'eeeeeeee-0000-4000-8000-000000000503', 'iris@icloud.com')$$,
  'an iMessage sender with an Apple ID email has no phone');
select throws_ok(
  $$insert into users (id, person_id) values ('ffffffff-0000-4000-8000-000000000504', 'eeeeeeee-0000-4000-8000-000000000504')$$,
  '23514', null, 'a user StanOS has no way to reach is refused');
select throws_ok(
  $$insert into users (id, person_id, x_user_id) values ('ffffffff-0000-4000-8000-000000000505', 'eeeeeeee-0000-4000-8000-000000000505', '1234567890')$$,
  '23505', null, 'one user per X account');
select throws_ok(
  $$insert into users (id, person_id, x_user_id) values ('ffffffff-0000-4000-8000-000000000505', 'eeeeeeee-0000-4000-8000-000000000505', 'x:99')$$,
  '23514', null, 'an X user id is digits only');
select throws_ok(
  $$insert into users (id, person_id, web_token) values ('ffffffff-0000-4000-8000-000000000505', 'eeeeeeee-0000-4000-8000-000000000505', 'web:abc')$$,
  '23514', null, 'a web token is 32 hex characters');
select throws_ok(
  $$insert into users (id, person_id, imessage_email) values ('ffffffff-0000-4000-8000-000000000505', 'eeeeeeee-0000-4000-8000-000000000505', 'Twin@iCloud.com')$$,
  '23514', null, 'an Apple ID email is stored lowercased');
select throws_ok(
  $$insert into users (id, person_id, phone) values ('ffffffff-0000-4000-8000-000000000505', 'eeeeeeee-0000-4000-8000-000000000505', 'x:99')$$,
  '23514', null, 'phone still holds only E.164 numbers');
select throws_ok(
  $$insert into users (id, person_id, phone) values ('ffffffff-0000-4000-8000-000000000505', 'eeeeeeee-0000-4000-8000-000000000505', 'twin@icloud.com')$$,
  '23514', null, 'an Apple ID email goes in imessage_email, not phone');
select lives_ok(
  $$update users set phone = '+14165550555' where id = 'ffffffff-0000-4000-8000-000000000501'$$,
  'an X user can add a phone later');
select is(
  (select count(*)::int from users where phone is not null),
  (select count(*)::int from users where phone ~ '^\+[1-9][0-9]{6,14}$'),
  'every phone that is set is E.164');

select * from finish();
rollback;
