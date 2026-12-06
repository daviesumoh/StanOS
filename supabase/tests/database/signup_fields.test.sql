-- What sign-up stores: the web form's email, intents, note and onboarded flag on users;
-- whether a handle came from a sign-in (verified) or was typed; Instagram and LinkedIn sign-ins,
-- and sign-ins that expired.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(18);

insert into people (id, name) values
  ('eeeeeeee-0000-4000-8000-000000000101', 'Maya'),
  ('eeeeeeee-0000-4000-8000-000000000102', 'Noah');
insert into users (id, person_id, phone) values
  ('ffffffff-0000-4000-8000-000000000101', 'eeeeeeee-0000-4000-8000-000000000101', '+14165550123');

-- users
select is((select onboarded from users where phone = '+14165550123'), false, 'a new user is not onboarded');
select is((select intents from users where phone = '+14165550123'), '{}'::text[], 'a new user has no intents');
select is((select email from users where phone = '+14165550123'), null, 'email is optional: iMessage sign-up has none');

select lives_ok(
  $$update users set email = 'maya@example.com', intents = '{collabs,sales}', note = 'Brand deals in beauty', onboarded = true
    where phone = '+14165550123'$$,
  'a web sign-up stores email, intents, note and onboarded');
select throws_ok(
  $$update users set email = 'Maya@Example.com' where phone = '+14165550123'$$,
  '23514', null, 'email is stored lowercased, so one address is one user');
select throws_ok(
  $$update users set email = 'not-an-email' where phone = '+14165550123'$$,
  '23514', null, 'email must look like an address');
select throws_ok(
  $$insert into users (person_id, phone, email) values ('eeeeeeee-0000-4000-8000-000000000102', '+14165550124', 'maya@example.com')$$,
  '23505', null, 'two users cannot share an email');
select throws_ok(
  $$update users set intents = '{collabs,spam}' where phone = '+14165550123'$$,
  '23514', null, 'intents come from the fixed list');
select throws_ok(
  $$update users set intents = null where phone = '+14165550123'$$,
  '23502', null, 'intents is never null, only empty');
select throws_ok(
  $$update users set note = repeat('x', 1001) where phone = '+14165550123'$$,
  '23514', null, 'the note is capped at 1000 characters');

-- handles
insert into handles (platform, handle, person_id) values ('instagram', 'maya.makes', 'eeeeeeee-0000-4000-8000-000000000101');
select is((select verified_at from handles where handle = 'maya.makes'), null, 'a typed handle is unverified');
select lives_ok(
  $$insert into handles (platform, handle, person_id, platform_user_id, verified_at)
    values ('x', 'mayabuilds', 'eeeeeeee-0000-4000-8000-000000000101', '1764537130083115008', now())$$,
  'a handle from a sign-in is stored as verified, with the platform id');
select throws_ok(
  $$insert into handles (platform, handle, person_id, verified_at)
    values ('tiktok', 'maya_tt', 'eeeeeeee-0000-4000-8000-000000000101', now())$$,
  '23514', null, 'a verified handle needs the platform id the sign-in returned');

-- accounts
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000101', 'instagram', 'ca_ig')$$,
  'an Instagram sign-in is an account');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000101', 'linkedin', 'ca_li')$$,
  'a LinkedIn sign-in is an account');
select throws_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000101', 'myspace', 'ca_x')$$,
  '23514', null, 'unknown providers are still rejected');
select lives_ok(
  $$update accounts set status = 'expired' where provider = 'linkedin'$$,
  'a sign-in the provider stopped honouring is marked expired');
select throws_ok(
  $$update accounts set status = 'paused' where provider = 'linkedin'$$,
  '23514', null, 'account status is active, expired or revoked');

select * from finish();
rollback;
