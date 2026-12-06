-- The app state that lives in files on the server today: the cache (cache.json) and tapback
-- feedback (feedback.jsonl); and the account names the app now writes, one row per connected
-- Gmail, calendar or Outlook account.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(25);

insert into people (id, name) values ('eeeeeeee-0000-4000-8000-000000000301', 'Maya');
insert into users (id, person_id, phone) values
  ('ffffffff-0000-4000-8000-000000000301', 'eeeeeeee-0000-4000-8000-000000000301', '+14165550323');

-- cache_entries
select lives_ok(
  $$insert into cache_entries (namespace, key, value, expires_at) values ('via', 'intro-1', '{"friend":"a"}', now() + interval '1 day')$$,
  'a cache entry stores a json value with an expiry');
select lives_ok(
  $$insert into cache_entries (namespace, key, value) values ('optin', '+14165550323', 'true')$$,
  'an entry may never expire');
select throws_ok(
  $$insert into cache_entries (namespace, key, value) values ('via', 'intro-1', '1')$$,
  '23505', null, 'one value per namespace and key');
select throws_ok(
  $$insert into cache_entries (namespace, key, value) values ('via', 'intro-2', null)$$,
  '23502', null, 'a cleared entry is deleted, not stored as null');
select throws_ok(
  $$insert into cache_entries (namespace, key, value) values ('Via Cache', 'k', '1')$$,
  '23514', null, 'a namespace is a lowercase name');
select lives_ok(
  $$insert into cache_entries (namespace, key, value) values ('apify:following', 'instagram:maya:500', '{"following":[]}')$$,
  'a namespace may have a part after a colon, as apify:following and gmail:headers do');
select throws_ok(
  $$insert into cache_entries (namespace, key, value) values ('apify:', 'k', '1')$$,
  '23514', null, 'a namespace does not end in a colon');

-- feedback
select lives_ok(
  $$insert into feedback (user_id, rating, reaction, reply, asked, comment)
    values ('ffffffff-0000-4000-8000-000000000301', 'bad', 'dislike', 'Ask Priya?', 'who knows Jess', 'too long')$$,
  'a tapback with its reply, the text it answered and the reason is stored');
select lives_ok(
  $$insert into feedback (user_id, reaction) values ('ffffffff-0000-4000-8000-000000000301', 'sparkles')$$,
  'a reaction with no rating of its own is kept');
select throws_ok(
  $$insert into feedback (user_id, rating) values ('ffffffff-0000-4000-8000-000000000301', 'great')$$,
  '23514', null, 'a rating is good, bad, unclear or funny');
select throws_ok(
  $$insert into feedback (user_id, comment) values ('ffffffff-0000-4000-8000-000000000301', repeat('x', 501))$$,
  '23514', null, 'a comment is at most 500 characters, as the app cuts it');
select throws_ok(
  $$insert into feedback (rating) values ('good')$$,
  '23502', null, 'feedback always belongs to a user');
delete from users where id = 'ffffffff-0000-4000-8000-000000000301';
select is((select count(*)::int from feedback where user_id = 'ffffffff-0000-4000-8000-000000000301'), 0,
  'a user''s feedback, which quotes their messages, is deleted with them');

-- accounts.provider
insert into people (id, name) values ('eeeeeeee-0000-4000-8000-000000000302', 'Noah');
insert into users (id, person_id, phone) values
  ('ffffffff-0000-4000-8000-000000000302', 'eeeeeeee-0000-4000-8000-000000000302', '+14165550324');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values
    ('ffffffff-0000-4000-8000-000000000302', 'gmail:ca_8f2kQ1', 'ca_8f2kQ1'),
    ('ffffffff-0000-4000-8000-000000000302', 'gmail:ca_93nPz0', 'ca_93nPz0')$$,
  'a user can connect two Gmail accounts, one row each');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values
    ('ffffffff-0000-4000-8000-000000000302', 'google_calendar:noah@example.com', 'noah@example.com')$$,
  'a Google Calendar is named by its id');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values
    ('ffffffff-0000-4000-8000-000000000302', 'outlook:ca_77Hq2', 'ca_77Hq2')$$,
  'an Outlook account is named by its id');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values
    ('ffffffff-0000-4000-8000-000000000302', 'ics:0a1b2c3d4e', 'https://p01-caldav.icloud.com/published/2/abc')$$,
  'an Apple Calendar link is named by a hash of the link');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values
    ('ffffffff-0000-4000-8000-000000000302', 'import:whatsapp', '12')$$,
  'an uploaded export is named by its kind');
select throws_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000302', 'gmail:', 'x')$$,
  '23514', null, 'an account name needs an id after the colon');
select throws_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000302', 'gmail:a b', 'x')$$,
  '23514', null, 'an account id has no spaces');
select throws_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000302', 'myspace:1', 'x')$$,
  '23514', null, 'only Gmail, Google Calendar and Outlook take an account id');
select throws_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000302', 'import:myspace', 'x')$$,
  '23514', null, 'an import is one of the export kinds StanOS reads');
select throws_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000302', 'ics:not-a-hash', 'x')$$,
  '23514', null, 'a calendar link is named by a 10-character hash');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000302', 'eventbrite', 'acct-1')$$,
  'the providers allowed before are still allowed');
select lives_ok(
  $$insert into accounts (user_id, provider, external_id) values
    ('ffffffff-0000-4000-8000-000000000302', 'outlook', 'o-1'),
    ('ffffffff-0000-4000-8000-000000000302', 'contacts', 'c-1')$$,
  'bare outlook and contacts rows, as the Postgres store writes them, are still allowed');

select * from finish();
rollback;
