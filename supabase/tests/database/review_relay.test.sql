-- The review step, the one-hop relay and stored ranking factors.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(9);

insert into people (id, name) values
  ('bbbbbbbb-0000-4000-8000-000000000101', 'User'),
  ('bbbbbbbb-0000-4000-8000-000000000102', 'Friend'),
  ('bbbbbbbb-0000-4000-8000-000000000103', 'Target');
insert into users (id, person_id, phone) values
  ('cccccccc-0000-4000-8000-000000000101', 'bbbbbbbb-0000-4000-8000-000000000101', '+14165550191');
insert into requests (id, user_id, text) values
  ('dddddddd-0000-4000-8000-000000000101', 'cccccccc-0000-4000-8000-000000000101', 'collab');

select lives_ok(
  $$insert into intros (request_id, user_id, friend_id, target_id, score, reason, status, draft, signals)
    values ('dddddddd-0000-4000-8000-000000000101', 'cccccccc-0000-4000-8000-000000000101',
            'bbbbbbbb-0000-4000-8000-000000000102', 'bbbbbbbb-0000-4000-8000-000000000103', 6, 'x', 'reviewing',
            'Hey Friend, up for an intro? YES or NO.',
            '{"user_friend": 4, "friend_target": 3, "availability": 1, "yes_rate": 0.5}')$$,
  'an intro can be in review with a draft and its ranking factors');

select is(
  (select awaiting_id from intros where status = 'reviewing'),
  null,
  'an intro in review is not waiting on anyone'
);

select throws_ok(
  $$update intros set signals = '{"user_friend": 4}' where status = 'reviewing'$$,
  '23514', null, 'signals must carry all four factors');

select throws_ok(
  $$update intros set relay = 'maybe', relay_reason = 'declined' where status = 'reviewing'$$,
  '23514', null, 'unknown relay states are rejected');

select throws_ok(
  $$update intros set relay = 'pending' where status = 'reviewing'$$,
  '23514', null, 'a relay needs its reason');

select lives_ok(
  $$update intros set status = 'declined', target_answer = 'no', relay = 'pending', relay_reason = 'declined'
    where status = 'reviewing'$$,
  'a declined intro can wait on the friend''s relay choice');

select throws_ok(
  $$insert into intros (request_id, user_id, target_id, score, reason, status, relay, relay_reason)
    values ('dddddddd-0000-4000-8000-000000000101', 'cccccccc-0000-4000-8000-000000000101',
            'bbbbbbbb-0000-4000-8000-000000000103', 1, 'x', 'declined', 'pending', 'declined')$$,
  '23514', null, 'a direct intro (no friend) has no relay');

select lives_ok(
  $$insert into intros (request_id, user_id, friend_id, target_id, score, reason, status, friend_answer, waiting_since)
    values ('dddddddd-0000-4000-8000-000000000101', 'cccccccc-0000-4000-8000-000000000101',
            'bbbbbbbb-0000-4000-8000-000000000102', 'bbbbbbbb-0000-4000-8000-000000000103', 2, 'x',
            'waiting_target', 'yes', now())$$,
  'a waiting intro records when it started waiting');

select is(
  (select count(*)::int from intros where friend_id = 'bbbbbbbb-0000-4000-8000-000000000102' and relay = 'pending'),
  1,
  'pending relays are found by friend'
);

select * from finish();
rollback;
