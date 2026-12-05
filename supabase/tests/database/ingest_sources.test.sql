-- Columns and values added for imports (20261205130000_ingest_sources.sql).
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(12);

insert into people (id, name) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'User'),
  ('eeeeeeee-0000-4000-8000-000000000002', 'Friend');
insert into users (id, person_id, phone) values
  ('ffffffff-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000001', '+14165550191');

select has_column('connections', 'met_count', 'connections.met_count exists');
select has_column('connections', 'last_email_at', 'connections.last_email_at exists');
select col_default_is('connections', 'met_count', '0', 'met_count defaults to 0');

select lives_ok($$
  insert into connections (user_id, person_id, met_count, last_met_at, email_count, last_email_at, connected_on, sources)
  values ('ffffffff-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000002', 2, now(), 3, now(), now(),
          array['calendar', 'gmail', 'contacts'])
$$, 'a connection from calendar, email and contacts imports');

select throws_ok($$
  update connections set met_count = -1 where person_id = 'eeeeeeee-0000-4000-8000-000000000002'
$$, '23514', null, 'met_count cannot be negative');

select throws_ok($$
  update connections set email_count = -1 where person_id = 'eeeeeeee-0000-4000-8000-000000000002'
$$, '23514', null, 'email_count cannot be negative');

select throws_ok($$
  update connections set sources = array['myspace'] where person_id = 'eeeeeeee-0000-4000-8000-000000000002'
$$, '23514', null, 'unknown sources are rejected');

select lives_ok($$
  update connections set sources = array['ig_scrape', 'x_scrape', 'ig_export', 'linkedin', 'contacts', 'manual'] where person_id = 'eeeeeeee-0000-4000-8000-000000000002'
$$, 'the original sources are still allowed');

select lives_ok($$
  insert into handles (platform, handle, person_id) values ('bluesky', 'friend.bsky.social', 'eeeeeeee-0000-4000-8000-000000000002')
$$, 'a Bluesky handle');

select throws_ok($$
  insert into handles (platform, handle, person_id) values ('myspace', 'friend', 'eeeeeeee-0000-4000-8000-000000000002')
$$, '23514', null, 'unknown platforms are rejected');

select lives_ok($$
  insert into follows (follower_id, followed_id, platform) values ('eeeeeeee-0000-4000-8000-000000000002', 'eeeeeeee-0000-4000-8000-000000000001', 'github')
$$, 'a GitHub follow');

select lives_ok($$
  insert into accounts (user_id, provider, external_id) values ('ffffffff-0000-4000-8000-000000000001', 'google_calendar', 'me@example.com')
$$, 'a Google Calendar connection');

select * from finish();
rollback;
