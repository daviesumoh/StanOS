-- Two tie sources the live app writes: contacts shared by text (phone_contacts; "disconnect
-- contacts" removes ties by this name, so it stays distinct from imported contacts) and
-- people the user messages in iMessage (imessage).
alter table connections drop constraint connections_sources_check;
alter table connections add constraint connections_sources_check check (
  cardinality(sources) > 0
  and sources <@ array[
    'ig_scrape', 'x_scrape', 'ig_export', 'linkedin', 'contacts', 'manual',
    'fb_export', 'calendar', 'gmail', 'x_export', 'tiktok_export', 'snapchat_export',
    'telegram_export', 'whatsapp_export', 'discord_export', 'bluesky', 'github', 'mastodon',
    'event', 'screenshot', 'browser', 'phone_contacts', 'imessage'
  ]
);

-- A friend is in the user's contacts from either kind of contact, the same rule the
-- in-memory network uses. Same signature and columns, so the function is replaced in place
-- and keeps its grants.
create or replace function paths_to(p_user uuid, p_target uuid)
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
         c.sources && array['contacts', 'phone_contacts'],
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
