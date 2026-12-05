-- paths_to on the seed network (see the fixed ids in supabase/seed.sql).
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(5);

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
