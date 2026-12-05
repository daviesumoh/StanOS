-- Paths from a user to a target through the people the user knows.
--
-- A follow flag is true when a follows row exists, false only when the
-- follower's following list was scraped completely on every platform scraped,
-- and null (unknown) otherwise: a scrape that stopped early proves nothing
-- about the rows it didn't reach. Friends with no known tie to the target, and
-- the user's own person, are not returned.
create function paths_to(p_user uuid, p_target uuid)
returns table (
  friend_id             uuid,
  i_follow              boolean,
  follows_me            boolean,
  dm_count              int,
  last_dm_at            timestamptz,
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

-- Server only, like the tables it reads.
revoke execute on function paths_to(uuid, uuid) from public, anon, authenticated;
