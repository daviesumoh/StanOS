-- paths_to on the seed network (see the fixed ids in supabase/seed.sql).
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(8);

-- Avery -> Jess. Jess's Instagram following list was scraped completely.
select results_eq(
  $$select friend_id, target_follows_friend, friend_follows_target
      from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000009')
     order by friend_id$$,
  $$values
    ('10000000-0000-4000-8000-000000000002'::uuid, true,  true),
    ('10000000-0000-4000-8000-000000000005'::uuid, false, true),
    ('10000000-0000-4000-8000-000000000008'::uuid, true,  null::boolean)$$,
  'Jess: Priya is mutual; Jess provably does not follow Noor back; Omar''s own list was never scraped'
);

-- Real-world ties default to none.
select results_eq(
  $$select met_count, last_met_at, email_count, last_email_at, in_contacts
      from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000009')
     where friend_id = '10000000-0000-4000-8000-000000000005'$$,
  $$values (0, null::timestamptz, 0, null::timestamptz, false)$$,
  'a friend with no meetings, emails or contact entry'
);

-- Avery met Noor twice, emailed five times, and has Noor in their contacts.
update connections
   set met_count = 2, last_met_at = '2026-11-20 18:00+00', email_count = 5,
       last_email_at = '2026-11-28 09:00+00', sources = '{ig_scrape,contacts}'
 where user_id = '20000000-0000-4000-8000-000000000001'
   and person_id = '10000000-0000-4000-8000-000000000005';

select results_eq(
  $$select met_count, last_met_at, email_count, last_email_at, in_contacts
      from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000009')
     where friend_id = '10000000-0000-4000-8000-000000000005'$$,
  $$values (2, '2026-11-20 18:00+00'::timestamptz, 5, '2026-11-28 09:00+00'::timestamptz, true)$$,
  'meetings, emails and a contacts source come through for ranking'
);

-- Contacts shared by text are stored as phone_contacts; they count as contacts too.
update connections set sources = '{ig_scrape,phone_contacts}'
 where user_id = '20000000-0000-4000-8000-000000000001'
   and person_id = '10000000-0000-4000-8000-000000000005';

select is(
  (select in_contacts from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000009')
    where friend_id = '10000000-0000-4000-8000-000000000005'),
  true,
  'a friend from contacts shared by text is in the user''s contacts'
);

-- Avery -> Lena. Lena's X following list stopped early.
select results_eq(
  $$select friend_id, target_follows_friend
      from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004')$$,
  $$values ('10000000-0000-4000-8000-000000000003'::uuid, true)$$,
  'Lena: Sam is found through the partial list'
);

-- Noor follows Lena. Lena's list is partial, so whether she follows Noor back is unknown.
insert into follows (follower_id, followed_id, platform)
  values ('10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000004', 'x');

select results_eq(
  $$select target_follows_friend
      from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004')
     where friend_id = '10000000-0000-4000-8000-000000000005'$$,
  $$values (null::boolean)$$,
  'a partial scrape reports unknown, not false, for a follow it did not see'
);

-- A stray connection from Avery to their own person, with a tie to Jess.
insert into connections (user_id, person_id, sources)
  values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '{manual}');
insert into follows (follower_id, followed_id, platform)
  values ('10000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001', 'instagram');

select is_empty(
  $$select * from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000009')
     where friend_id = '10000000-0000-4000-8000-000000000001'$$,
  'a user is never returned as their own friend'
);

set local role anon;
select throws_ok(
  $$select * from paths_to('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000009')$$,
  '42501', null, 'client roles cannot call paths_to'
);
reset role;

select * from finish();
rollback;
