-- Fictional network for local development and tests. Every name, handle and
-- phone number is made up; phones use the reserved 555-01xx range.
--
-- Avery (the main user) knows six people with ties of every strength. The
-- targets cover each path type: a mutual follow (Jess), a target who only
-- follows the friend back (Jess and Omar), a friend who only follows the target
-- (Noor and Jess), an earlier intro that connected (Theo and Kai), and a target
-- who is a StanOS user and can be asked directly (Lena). Intros exist in every
-- status, including open asks from other users that make Omar and Lena
-- unavailable.
--
-- Fixed ids, so tests and fixtures can refer to rows:
--   people   10000000-0000-4000-8000-0000000000NN
--   users    20000000-0000-4000-8000-0000000000NN
--   requests 30000000-0000-4000-8000-0000000000NN
--   intros   40000000-0000-4000-8000-0000000000NN
--   chats    50000000-0000-4000-8000-0000000000NN

insert into people (id, name, bio, city, org, role, refreshed_at) values
  ('10000000-0000-4000-8000-000000000001', 'Avery Lin',    'Content planners for creators', 'Toronto', null,     null,                  now()),
  ('10000000-0000-4000-8000-000000000002', 'Priya Shah',   'Beauty and skincare',           'Toronto', null,     null,                  now()),
  ('10000000-0000-4000-8000-000000000003', 'Sam Okafor',   'Founder, events',               'Toronto', null,     null,                  now()),
  ('10000000-0000-4000-8000-000000000004', 'Lena Ortiz',   'Developer relations',           'Toronto', 'Cohere', 'Developer relations', now()),
  ('10000000-0000-4000-8000-000000000005', 'Noor Haddad',  'Makeup artist',                 'Toronto', null,     null,                  now()),
  ('10000000-0000-4000-8000-000000000006', 'Theo Park',    'Photographer',                  'Toronto', null,     null,                  now()),
  ('10000000-0000-4000-8000-000000000007', 'Mia Russo',    null,                            'Toronto', null,     null,                  null),
  ('10000000-0000-4000-8000-000000000008', 'Omar Diallo',  'Fitness creator',               'Toronto', null,     null,                  now()),
  ('10000000-0000-4000-8000-000000000009', 'Jess Moreau',  'Makeup tutorials',              'Toronto', null,     null,                  now()),
  ('10000000-0000-4000-8000-000000000010', 'Kai Brennan',  'Streetwear',                    'Toronto', null,     null,                  now());

insert into handles (platform, handle, person_id, platform_user_id, followers) values
  ('instagram', 'avery_lin_demo',   '10000000-0000-4000-8000-000000000001', '900000001', 4200),
  ('instagram', 'priya_shah_demo',  '10000000-0000-4000-8000-000000000002', '900000002', 18500),
  ('instagram', 'sam_okafor_demo',  '10000000-0000-4000-8000-000000000003', '900000003', 2300),
  ('x',         'sam_okafor_demo',  '10000000-0000-4000-8000-000000000003', '800000003', 5100),
  ('x',         'lena_ortiz_demo',  '10000000-0000-4000-8000-000000000004', '800000004', 9800),
  ('instagram', 'noor_haddad_demo', '10000000-0000-4000-8000-000000000005', '900000005', 7600),
  ('instagram', 'theo_park_demo',   '10000000-0000-4000-8000-000000000006', null,        1200),
  ('instagram', 'omar_diallo_demo', '10000000-0000-4000-8000-000000000008', '900000008', 31000),
  ('instagram', 'jess_moreau_demo', '10000000-0000-4000-8000-000000000009', '900000009', 64000),
  ('instagram', 'kai_brennan_demo', '10000000-0000-4000-8000-000000000010', '900000010', 41000);

insert into follows (follower_id, followed_id, platform) values
  -- Avery's own follows, from the public scrape.
  ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'instagram'),
  ('10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'instagram'),
  ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'instagram'),
  ('10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'instagram'),
  ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', 'instagram'),
  ('10000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', 'instagram'),
  ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000008', 'instagram'),
  ('10000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000001', 'instagram'),
  -- Friend and target ties.
  ('10000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000002', 'instagram'), -- Jess follows Priya
  ('10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000009', 'instagram'), -- Priya follows Jess
  ('10000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000008', 'instagram'), -- Jess follows Omar
  ('10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000009', 'instagram'), -- Noor follows Jess
  ('10000000-0000-4000-8000-000000000010', '10000000-0000-4000-8000-000000000006', 'instagram'), -- Kai follows Theo
  ('10000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000010', 'instagram'), -- Theo follows Kai
  ('10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000003', 'x');         -- Lena follows Sam

insert into following_scrapes (person_id, platform, scraped_at, complete, row_count) values
  ('10000000-0000-4000-8000-000000000009', 'instagram', now() - interval '2 days', true,  2),
  ('10000000-0000-4000-8000-000000000010', 'instagram', now() - interval '2 days', true,  1),
  ('10000000-0000-4000-8000-000000000004', 'x',         now() - interval '1 day',  false, 1);

insert into users (id, person_id, phone, name, city) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '+14165550101', 'Avery Lin',  'Toronto'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', '+14165550102', 'Priya Shah', 'Toronto'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', '+14165550103', 'Sam Okafor', 'Toronto'),
  ('20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004', '+14165550104', 'Lena Ortiz', 'Toronto');

insert into accounts (user_id, provider, external_id) values
  ('20000000-0000-4000-8000-000000000001', 'x',    'seed-composio-connection-1'),
  ('20000000-0000-4000-8000-000000000001', 'stan', 'seed-stan-account-1'),
  ('20000000-0000-4000-8000-000000000001', 'gmail:seed-gmail-1', 'seed-gmail-1');

insert into cache_entries (namespace, key, value, expires_at) values
  ('optin', '+14165550101', 'true', null),
  ('feedback-notes', '20000000-0000-4000-8000-000000000001', '["shorter replies please"]', now() + interval '90 days');

insert into feedback (user_id, rating, reaction, reply, asked, comment) values
  ('20000000-0000-4000-8000-000000000001', 'bad', 'dislike', 'Want me to ask Priya to introduce you to Jess?', 'who knows jess', 'shorter replies please');

insert into connections (user_id, person_id, i_follow, follows_me, dm_count, last_dm_at, phone, sources) values
  -- Avery: one of each tie strength.
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', true,  true,  40, now() - interval '7 days',  null,           '{ig_scrape,ig_export}'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', true,  true,  0,  null,                      null,           '{ig_scrape}'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', true,  false, 0,  null,                      null,           '{ig_scrape}'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000006', false, true,  0,  null,                      null,           '{ig_scrape}'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000007', false, false, 0,  null,                      '+14165550107', '{contacts}'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000008', true,  true,  12, now() - interval '30 days', null,           '{ig_scrape,ig_export}'),
  -- Other users' networks, for their own requests below.
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', true,  true,  40, now() - interval '7 days',  null,           '{ig_scrape}'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000008', true,  true,  3,  now() - interval '60 days', null,           '{ig_scrape}'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', true,  true,  0,  null,                      null,           '{ig_scrape}'),
  ('20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000003', true,  true,  5,  now() - interval '20 days', null,           '{x_scrape}');

insert into requests (id, user_id, text, goal, status, created_at) values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   'I want to collab with a Toronto makeup creator, 20K to 100K followers',
   '{"criteria": {"niche": "makeup", "city": "Toronto", "followers_min": 20000, "followers_max": 100000}, "purpose": "collab"}',
   'open', now() - interval '2 hours'),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
   'Get me in front of Lena at Cohere',
   '{"targets": ["10000000-0000-4000-8000-000000000004"], "purpose": "sponsor"}',
   'open', now() - interval '1 hour'),
  ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001',
   'Intro to Kai for a streetwear shoot',
   '{"targets": ["10000000-0000-4000-8000-000000000010"], "purpose": "collab"}',
   'done', now() - interval '30 days'),
  ('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002',
   'Who can introduce me to Kai?',
   '{"targets": ["10000000-0000-4000-8000-000000000010"], "purpose": "collab"}',
   'open', now() - interval '2 days'),
  ('30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000003',
   'Collab with Lena on a dev event',
   '{"targets": ["10000000-0000-4000-8000-000000000004"], "purpose": "event"}',
   'open', now() - interval '4 hours'),
  ('30000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000004',
   'Intro to Priya for a beauty-tech panel',
   '{"targets": ["10000000-0000-4000-8000-000000000002"], "purpose": "event"}',
   'done', now() - interval '10 days');

insert into chats (id, linq_chat_id, kind, user_id) values
  ('50000000-0000-4000-8000-000000000001', 'seed-dm-avery', 'dm',    '20000000-0000-4000-8000-000000000001'),
  ('50000000-0000-4000-8000-000000000002', 'seed-dm-priya', 'dm',    '20000000-0000-4000-8000-000000000002'),
  ('50000000-0000-4000-8000-000000000003', 'seed-dm-sam',   'dm',    '20000000-0000-4000-8000-000000000003'),
  ('50000000-0000-4000-8000-000000000004', 'seed-dm-lena',  'dm',    '20000000-0000-4000-8000-000000000004'),
  ('50000000-0000-4000-8000-000000000005', 'seed-group-1',  'group', '20000000-0000-4000-8000-000000000004');

-- signals are the ranking factors behind each score; their product is the score.
-- The direct path to Lena has none, so the seed has a null too.
insert into intros (id, request_id, user_id, friend_id, target_id, score, reason, channel, status,
                    user_yes_at, friend_asked_at, friend_answer, target_asked_at, target_answer,
                    chat_id, link_code, link_clicks, created_at, signals) values
  -- Request 1 (Avery, makeup creator).
  ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000009', 1, 'Noor follows Jess.',
   null, 'proposed', null, null, null, null, null, null, null, 0, now() - interval '2 hours', '{"user_friend": 2, "friend_target": 1, "availability": 1, "yes_rate": 0.5}'),
  ('40000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000009', 9, 'Priya and Jess follow each other, and you DMed Priya last week.',
   'imessage', 'asking_friend', now() - interval '1 hour', now() - interval '1 hour', null, null, null, null, null, 0, now() - interval '2 hours', '{"user_friend": 4, "friend_target": 3, "availability": 1, "yes_rate": 0.75}'),
  -- Request 2 (Avery, Lena): a friend path and a direct path.
  ('40000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004', 4, 'Lena follows Sam on X.',
   'imessage', 'approved', now() - interval '10 minutes', null, null, null, null, null, null, 0, now() - interval '1 hour', '{"user_friend": 4, "friend_target": 2, "availability": 1, "yes_rate": 0.5}'),
  ('40000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
   null, '10000000-0000-4000-8000-000000000004', 1, 'Lena is on StanOS. No mutual friend, but StanOS can ask her directly.',
   null, 'proposed', null, null, null, null, null, null, null, 0, now() - interval '1 hour', null),
  -- Request 3 (Avery, Kai, finished): one of each closed status.
  ('40000000-0000-4000-8000-000000000006', '30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000010', 3, 'Theo and Kai follow each other.',
   'manual', 'connected', now() - interval '29 days', now() - interval '29 days', 'yes', null, null, null, 'seedk7qm2x', 3, now() - interval '30 days', '{"user_friend": 2, "friend_target": 3, "availability": 1, "yes_rate": 0.5}'),
  ('40000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000010', 0.5, 'You follow Noor.',
   null, 'skipped', null, null, null, null, null, null, null, 0, now() - interval '30 days', '{"user_friend": 1, "friend_target": 1, "availability": 1, "yes_rate": 0.5}'),
  ('40000000-0000-4000-8000-000000000007', '30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000010', 2, 'You and Sam follow each other.',
   'imessage', 'declined', now() - interval '30 days', now() - interval '30 days', 'no', null, null, null, null, 0, now() - interval '30 days', '{"user_friend": 3, "friend_target": 1, "availability": 1, "yes_rate": 0.67}'),
  ('40000000-0000-4000-8000-000000000008', '30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000010', 0.5, 'Mia is in your contacts.',
   'manual', 'expired', now() - interval '35 days', now() - interval '35 days', null, null, null, null, null, 0, now() - interval '35 days', '{"user_friend": 1, "friend_target": 1, "availability": 1, "yes_rate": 0.5}'),
  -- Request 4 (Priya, Kai): Omar has an open ask, so he is unavailable to Avery.
  ('40000000-0000-4000-8000-000000000009', '30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002',
   '10000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000010', 2, 'You and Omar follow each other.',
   'x_dm', 'asking_friend', now() - interval '2 days', now() - interval '2 days', null, null, null, null, null, 0, now() - interval '2 days', '{"user_friend": 2, "friend_target": 2, "availability": 1, "yes_rate": 0.5}'),
  -- Request 5 (Sam, Lena): Priya said yes and Lena has an open ask as target.
  ('40000000-0000-4000-8000-000000000010', '30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000003',
   '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004', 3, 'Priya is on StanOS.',
   'imessage', 'asking_target', now() - interval '4 hours', now() - interval '4 hours', 'yes', now() - interval '3 hours', null, null, null, 0, now() - interval '4 hours', '{"user_friend": 3, "friend_target": 2, "availability": 1, "yes_rate": 0.5}'),
  -- Request 6 (Lena, Priya): everyone is a user, so the intro opened a group.
  ('40000000-0000-4000-8000-000000000011', '30000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000004',
   '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 6, 'Sam and Priya follow each other, and you DM Sam.',
   'imessage', 'connected', now() - interval '10 days', now() - interval '10 days', 'yes', now() - interval '9 days', 'yes',
   '50000000-0000-4000-8000-000000000005', null, 0, now() - interval '10 days', '{"user_friend": 4, "friend_target": 3, "availability": 1, "yes_rate": 0.5}');

insert into messages (chat_id, sender_id, direction, body, intro_id, linq_message_id, created_at) values
  ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'in',
   'I want to collab with a Toronto makeup creator, 20K to 100K followers', null, 'seed-msg-1', now() - interval '2 hours'),
  ('50000000-0000-4000-8000-000000000001', null, 'out',
   'Priya knows @jess_moreau_demo, and they follow each other. Ask Priya?', '40000000-0000-4000-8000-000000000003', 'seed-msg-2', now() - interval '2 hours'),
  ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'in',
   'YES', null, 'seed-msg-3', now() - interval '1 hour'),
  ('50000000-0000-4000-8000-000000000002', null, 'out',
   'Avery is trying to reach Jess for a workshop collab. You two follow each other. Introduce them? Reply YES or NO.',
   '40000000-0000-4000-8000-000000000003', 'seed-msg-4', now() - interval '1 hour'),
  ('50000000-0000-4000-8000-000000000005', null, 'out',
   'Lena, meet Priya. Sam thought you two should talk about the beauty-tech panel.',
   '40000000-0000-4000-8000-000000000011', 'seed-msg-5', now() - interval '9 days');

insert into events (user_id, url, title, starts_at, attendee_ids, delete_after) values
  ('20000000-0000-4000-8000-000000000001', 'https://example.com/events/creator-night', 'Creator Night',
   now() + interval '1 day',
   '{10000000-0000-4000-8000-000000000003,10000000-0000-4000-8000-000000000004,10000000-0000-4000-8000-000000000005}',
   now() + interval '2 days');

insert into offerings (user_id, title, type, price_cents, currency, url, source) values
  ('20000000-0000-4000-8000-000000000001', 'Content planner workshop', 'course', 4900, 'USD',
   'https://example.com/store/content-planner', 'store_page');

insert into sales (user_id, intro_id, order_id, amount_cents, currency, sold_at) values
  ('20000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000006', 'seed-order-1', 4900, 'USD', now() - interval '20 days');

insert into tool_calls (user_id, request_id, tool, input) values
  ('20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'search_people',
   '{"query": "makeup creator", "filters": {"city": "Toronto", "followers_min": 20000, "followers_max": 100000}}');

insert into jobs (kind, user_id, run_at, payload, done_at) values
  ('scrape',   '20000000-0000-4000-8000-000000000001', now() - interval '3 days', '{"instagram": "avery_lin_demo", "x": null}', now() - interval '3 days'),
  ('reminder', '20000000-0000-4000-8000-000000000001', now() + interval '1 day',  '{"body": "Sam is at Creator Night and ready to introduce you to Lena."}', null);

insert into webhook_deliveries (delivery_id, received_at) values
  ('seed-delivery-1', now() - interval '2 hours');

-- One placeholder vector, so the access test reads every table. Real vectors come from
-- lib/embed (all-MiniLM-L6-v2, 384-d); this one just points along the first axis.
insert into person_embeddings (person_id, model, embedding, text_hash) values
  ('10000000-0000-4000-8000-000000000009', 'seed-placeholder',
   (array[1::float8] || array_fill(0::float8, array[383]))::extensions.vector,
   repeat('0', 64));

-- Sam replies to Lena's posts on X, and Lena quoted one of Sam's; both carry an affiliate badge
-- from the same organisation.
insert into engagements (from_person_id, to_person_id, platform, kind, count, first_at, last_at, source) values
  ('10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004', 'x', 'reply', 4, now() - interval '40 days', now() - interval '3 days', 'x_api'),
  ('10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000003', 'x', 'quote', 1, now() - interval '9 days', now() - interval '9 days', 'x_api');

insert into affiliations (person_id, kind, name, key, source) values
  ('10000000-0000-4000-8000-000000000003', 'organization', 'Toronto Tech Week', 'x:800000099', 'x_api'),
  ('10000000-0000-4000-8000-000000000004', 'organization', 'Toronto Tech Week', 'x:800000099', 'x_api');

-- Sam's X posts were read a week ago; Lena's never were.
insert into post_scrapes (person_id, platform, scraped_at, posts, source) values
  ('10000000-0000-4000-8000-000000000003', 'x', now() - interval '7 days', 20, 'x_api');

-- Two of Sam's own X posts, read from SocialCrawl.
insert into posts (platform, post_id, person_id, kind, text, published_at, source) values
  ('x', '1900000000000000001', '10000000-0000-4000-8000-000000000003', 'post', 'Doors open at 6 for the founders mixer', now() - interval '9 days', 'socialcrawl'),
  ('x', '1900000000000000002', '10000000-0000-4000-8000-000000000003', 'quote', 'Worth a read before Thursday', now() - interval '3 days', 'socialcrawl');
