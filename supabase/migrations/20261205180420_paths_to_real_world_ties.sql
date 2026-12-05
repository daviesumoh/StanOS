-- paths_to also returns the real-world ties ranking scores on the user -> friend
-- side: meetings, emails, and whether the friend is in the user's contacts.
-- A function's result columns can't be changed in place, so it is recreated.
-- in_contacts comes from the connection's sources, the same rule the in-memory
-- network uses.
drop function paths_to(uuid, uuid);

create function paths_to(p_user uuid, p_target uuid)
returns table (
  friend_id             uuid,
  i_follow              boolean,
  follows_me            boolean,
  dm_count              int,
  last_dm_at            timestamptz,
  met_count             int,
  last_met_at           timestamptz,
  email_count           int,
  last_email_at         timestamptz,
  in_contacts           boolean,
  target_follows_friend boolean,
  friend_follows_target boolean
)
language sql
stable
set search_path = public
as $$
  select c.person_id,
         c.i_follow,
         c.follows_me,
         c.dm_count,
         c.last_dm_at,
         c.met_count,
         c.last_met_at,
         c.email_count,
         c.last_email_at,
         'contacts' = any(c.sources),
         case
           when exists (select 1 from follows f
                        where f.follower_id = p_target and f.followed_id = c.person_id) then true
           when (select bool_and(s.complete) from following_scrapes s
                 where s.person_id = p_target) then false
         end,
         case
           when exists (select 1 from follows f
                        where f.follower_id = c.person_id and f.followed_id = p_target) then true
           when (select bool_and(s.complete) from following_scrapes s
                 where s.person_id = c.person_id) then false
         end
  from connections c
  where c.user_id = p_user
    and c.person_id <> p_target
    and c.person_id <> (select u.person_id from users u where u.id = p_user)
    and exists (select 1 from follows f
                where (f.follower_id = p_target and f.followed_id = c.person_id)
                   or (f.follower_id = c.person_id and f.followed_id = p_target));
$$;

-- Server only, like the tables it reads. Recreating the function resets its grants.
revoke execute on function paths_to(uuid, uuid) from public, anon, authenticated;
