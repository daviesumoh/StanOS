-- Rules the database enforces, so no caller can write rows that break them.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(47);

insert into people (id, name) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'User'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'Friend'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'Target'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'Other user');
insert into users (id, person_id, phone) values
  ('cccccccc-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', '+14165550181'),
  ('cccccccc-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000004', '+14165550184');
insert into requests (id, user_id, text) values
  ('dddddddd-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001', 'first'),
  ('dddddddd-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000004', 'second');

-- Handles

insert into handles (platform, handle, person_id, platform_user_id)
  values ('instagram', 'friend_demo', 'bbbbbbbb-0000-4000-8000-000000000002', '700000002');

select throws_ok(
  $$insert into handles (platform, handle, person_id) values ('instagram', 'Friend_Demo', 'bbbbbbbb-0000-4000-8000-000000000003')$$,
  '23514', null, 'handles must be lowercase');

select throws_ok(
  $$insert into handles (platform, handle, person_id) values ('instagram', 'friend_demo', 'bbbbbbbb-0000-4000-8000-000000000003')$$,
  '23505', null, 'a handle belongs to one person per platform');

select throws_ok(
  $$insert into handles (platform, handle, person_id, platform_user_id) values ('instagram', 'renamed_demo', 'bbbbbbbb-0000-4000-8000-000000000003', '700000002')$$,
  '23505', null, 'a platform user id belongs to one handle row');

select lives_ok(
  $$insert into handles (platform, handle, person_id, platform_user_id) values ('x', 'friend_demo', 'bbbbbbbb-0000-4000-8000-000000000002', '700000002')$$,
  'the same handle and id may exist on another platform');

select throws_ok(
  $$insert into handles (platform, handle, person_id) values ('myspace', 'friend_demo', 'bbbbbbbb-0000-4000-8000-000000000002')$$,
  '23514', null, 'unknown platforms are rejected');

-- Users and connections

select throws_ok(
  $$insert into users (person_id, phone) values ('bbbbbbbb-0000-4000-8000-000000000002', '416-555-0182')$$,
  '23514', null, 'user phones must be E.164');

select throws_ok(
  $$insert into connections (user_id, person_id, sources) values ('cccccccc-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000002', '{}')$$,
  '23514', null, 'a connection needs at least one source');

select throws_ok(
  $$insert into connections (user_id, person_id, sources) values ('cccccccc-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000002', '{gossip}')$$,
  '23514', null, 'connection sources come from a fixed list');

select throws_ok(
  $$insert into follows (follower_id, followed_id, platform) values ('bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000002', 'instagram')$$,
  '23514', null, 'a person cannot follow themselves');

-- Intros

select throws_ok(
  $$insert into intros (request_id, user_id, friend_id, target_id, score, reason)
    values ('dddddddd-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001',
            'bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000003', 1, 'x')$$,
  '23514', null, 'the friend cannot be the target');

select throws_ok(
  $$insert into intros (request_id, user_id, target_id, score, reason, status)
    values ('dddddddd-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001',
            'bbbbbbbb-0000-4000-8000-000000000003', 1, 'x', 'pending')$$,
  '23514', null, 'unknown intro statuses are rejected');

insert into intros (request_id, user_id, friend_id, target_id, score, reason, status, friend_asked_at)
  values ('dddddddd-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001',
          'bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000003', 3, 'x', 'asking_friend', now());

select throws_ok(
  $$insert into intros (request_id, user_id, friend_id, target_id, score, reason, status, friend_asked_at)
    values ('dddddddd-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000004',
            'bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000001', 2, 'x', 'asking_friend', now())$$,
  '23505', null, 'a friend has at most one open ask, even across users');

select lives_ok(
  $$insert into intros (request_id, user_id, friend_id, target_id, score, reason, status)
    values ('dddddddd-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000004',
            'bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000001', 2, 'x', 'proposed')$$,
  'a friend with an open ask can still appear in proposed intros');

select throws_ok(
  $$insert into intros (request_id, user_id, target_id, score, reason, status, target_asked_at)
    values ('dddddddd-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000004',
            'bbbbbbbb-0000-4000-8000-000000000002', 1, 'x', 'asking_target', now())$$,
  '23505', null, 'a person open as a friend cannot also be asked as a target');

insert into intros (request_id, user_id, target_id, score, reason, status)
  values ('dddddddd-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000004',
          'bbbbbbbb-0000-4000-8000-000000000002', 1, 'x', 'proposed');

select throws_ok(
  $$update intros set status = 'asking_target', target_asked_at = now()
    where user_id = 'cccccccc-0000-4000-8000-000000000004' and status = 'proposed'
      and target_id = 'bbbbbbbb-0000-4000-8000-000000000002'$$,
  '23505', null, 'moving an intro to asking_target fails if its target already has an open ask');

-- Ownership: a user's rows can only point at that user's request, chat or intro.

select throws_ok(
  $$insert into intros (request_id, user_id, target_id, score, reason)
    values ('dddddddd-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000001',
            'bbbbbbbb-0000-4000-8000-000000000003', 1, 'x')$$,
  '23503', null, 'an intro cannot hang off another user''s request');

select throws_ok(
  $$insert into tool_calls (user_id, request_id, tool)
    values ('cccccccc-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-000000000004', 'search_people')$$,
  '23503', null, 'a tool call cannot be logged against another user''s request');

select throws_ok(
  $$insert into sales (user_id, intro_id, order_id, amount_cents, currency, sold_at)
    select 'cccccccc-0000-4000-8000-000000000001', id, 'order-x', 100, 'USD', now()
      from intros where user_id = 'cccccccc-0000-4000-8000-000000000004' limit 1$$,
  '23503', null, 'a sale cannot be credited to another seller''s intro');

insert into chats (id, linq_chat_id, kind, user_id)
  values ('eeeeeeee-0000-4000-8000-000000000004', 'test-dm-other', 'dm', 'cccccccc-0000-4000-8000-000000000004');

select throws_ok(
  $$update intros set chat_id = 'eeeeeeee-0000-4000-8000-000000000004'
    where user_id = 'cccccccc-0000-4000-8000-000000000001'$$,
  '23503', null, 'an intro cannot point at another user''s chat');

-- Ranking signals

create function pg_temp.propose_with_signals(signals text) returns void language sql as $f$
  insert into intros (request_id, user_id, target_id, score, reason, signals)
  values ('dddddddd-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001',
          'bbbbbbbb-0000-4000-8000-000000000003', 1, 'x', signals::jsonb)
$f$;

select lives_ok($$select pg_temp.propose_with_signals('{"user_friend": 3, "friend_target": 3, "availability": 1, "yes_rate": 0.5}')$$,
  'an intro stores the four ranking factors it was proposed with');
select lives_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 1, "availability": 0, "yes_rate": 0.01}')$$,
  'the lowest values ranking stores are accepted, including availability 0 for a friend with an open ask');
select lives_ok($$select pg_temp.propose_with_signals('{"user_friend": 4, "friend_target": 4, "availability": 1, "yes_rate": 1}')$$,
  'the highest values ranking stores are accepted');
select lives_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 1, "availability": 1, "yes_rate": 0}')$$,
  'a yes rate that rounds to 0 is accepted: 0 yes out of 1999 answers stores 0');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 1, "availability": 1, "yes_rate": -0.1}')$$,
  '23514', null, 'a negative yes rate is rejected');

select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 1, "availability": 1}')$$,
  '23514', null, 'signals missing a factor are rejected');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": null, "friend_target": 1, "availability": 1, "yes_rate": 0.5}')$$,
  '23514', null, 'a factor that is JSON null is rejected');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": "3", "friend_target": 1, "availability": 1, "yes_rate": 0.5}')$$,
  '23514', null, 'a factor stored as text is rejected');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": true, "friend_target": 1, "availability": 1, "yes_rate": 0.5}')$$,
  '23514', null, 'a factor stored as a boolean is rejected');
select throws_ok($$select pg_temp.propose_with_signals('[3, 3, 1, 0.5]')$$,
  '23514', null, 'signals that are not an object are rejected');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 3.5, "availability": 1, "yes_rate": 0.5}')$$,
  '23514', null, 'a fractional point is rejected');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 4.0, "availability": 1, "yes_rate": 0.5}')$$,
  '23514', null, 'a point written as 4.0 is rejected, because the funnel casts it to int');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 0, "friend_target": 1, "availability": 1, "yes_rate": 0.5}')$$,
  '23514', null, 'a point of 0 is rejected: those paths are never stored');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 5, "friend_target": 1, "availability": 1, "yes_rate": 0.5}')$$,
  '23514', null, 'a point above 4 is rejected');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 1, "availability": -0.5, "yes_rate": 0.5}')$$,
  '23514', null, 'a negative availability is rejected');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 1, "availability": 1e40, "yes_rate": 0.5}')$$,
  '23514', null, 'an availability too large for real is rejected by the check, not by a cast');
select throws_ok($$select pg_temp.propose_with_signals('{"user_friend": 1, "friend_target": 1, "availability": 1, "yes_rate": 1.5}')$$,
  '23514', null, 'a yes rate above 1 is rejected');

-- Queued asks and jobs

insert into intros (request_id, user_id, friend_id, target_id, score, reason, status, friend_answer, draft)
  values ('dddddddd-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000004',
          'bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000003', 2, 'x',
          'waiting_target', 'yes', 'Want to meet?');

select is(
  (select awaiting_id from intros where status = 'waiting_target' and user_id = 'cccccccc-0000-4000-8000-000000000004'),
  null,
  'a queued ask to the target is not waiting on anyone yet'
);

select lives_ok(
  $$insert into intros (request_id, user_id, target_id, score, reason, status, target_asked_at)
    values ('dddddddd-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001',
            'bbbbbbbb-0000-4000-8000-000000000003', 1, 'x', 'asking_target', now())$$,
  'a person can be asked while another intro waits to ask them');

select throws_ok(
  $$insert into jobs (kind, user_id, run_at) values ('email', 'cccccccc-0000-4000-8000-000000000001', now())$$,
  '23514', null, 'unknown job kinds are rejected');

insert into jobs (kind, user_id, run_at) values ('reminder', 'cccccccc-0000-4000-8000-000000000001', now());

insert into webhook_deliveries (delivery_id) values ('delivery-1');

select throws_ok(
  $$insert into webhook_deliveries (delivery_id) values ('delivery-1')$$,
  '23505', null, 'a Linq delivery can be claimed once');

-- Messages, chats and sales

insert into chats (id, linq_chat_id, kind, user_id)
  values ('eeeeeeee-0000-4000-8000-000000000001', 'test-dm', 'dm', 'cccccccc-0000-4000-8000-000000000001');
insert into messages (chat_id, sender_id, direction, body, linq_message_id)
  values ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', 'in', 'hi', 'test-msg-1');

select throws_ok(
  $$insert into messages (chat_id, sender_id, direction, body, linq_message_id)
    values ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', 'in', 'hi', 'test-msg-1')$$,
  '23505', null, 'a retried Linq webhook cannot store the same message twice');

select throws_ok(
  $$insert into chats (linq_chat_id, kind, user_id) values ('test-dm-2', 'dm', 'cccccccc-0000-4000-8000-000000000001')$$,
  '23505', null, 'a user has one private thread');

insert into chats (id, linq_chat_id, kind, user_id)
  values ('eeeeeeee-0000-4000-8000-000000000002', 'test-group', 'group', 'cccccccc-0000-4000-8000-000000000001');
insert into messages (chat_id, direction, body, linq_message_id)
  values ('eeeeeeee-0000-4000-8000-000000000002', 'out', 'intro', 'test-msg-2');

insert into sales (user_id, order_id, amount_cents, currency, sold_at)
  values ('cccccccc-0000-4000-8000-000000000001', 'order-1', 4900, 'USD', now());

select throws_ok(
  $$insert into sales (user_id, order_id, amount_cents, currency, sold_at)
    values ('cccccccc-0000-4000-8000-000000000001', 'order-1', 4900, 'USD', now())$$,
  '23505', null, 'a retried sale webhook cannot record the same order twice');

-- Deleting a user removes their private data but not the shared cache.

delete from users where id = 'cccccccc-0000-4000-8000-000000000001';

select ok(
  not exists (select 1 from requests where user_id = 'cccccccc-0000-4000-8000-000000000001')
  and not exists (select 1 from intros where user_id = 'cccccccc-0000-4000-8000-000000000001')
  and not exists (select 1 from messages where chat_id = 'eeeeeeee-0000-4000-8000-000000000001')
  and exists (select 1 from people where id = 'bbbbbbbb-0000-4000-8000-000000000001'),
  'deleting a user removes their requests, intros and messages and keeps their person row'
);

select ok(
  not exists (select 1 from jobs where user_id = 'cccccccc-0000-4000-8000-000000000001'),
  'deleting a user removes their jobs'
);

select ok(
  exists (select 1 from intros where user_id = 'cccccccc-0000-4000-8000-000000000004')
  and exists (select 1 from requests where id = 'dddddddd-0000-4000-8000-000000000004'),
  'deleting a user leaves other users'' requests and intros alone'
);

select ok(
  not exists (select 1 from chats where id = 'eeeeeeee-0000-4000-8000-000000000002')
  and not exists (select 1 from messages where chat_id = 'eeeeeeee-0000-4000-8000-000000000002'),
  'deleting a user removes the group chats from their intros and those messages'
);

select * from finish();
rollback;
