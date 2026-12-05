-- StanOS intro funnel. Each query takes :since (timestamptz) and counts intros created after it.
-- Run against the real database once intros exist; tested in eval/funnel/funnel.test.ts.

-- name: funnel
-- One row: how many intros reach each step, and the rate between steps.
with i as (select * from intros where created_at >= :since),
s as (
  select
    count(*)                                                     as proposed,
    count(*) filter (where status <> 'skipped')                  as shown,
    count(user_yes_at)                                           as user_yes,
    count(friend_asked_at)                                       as friend_asked,
    count(friend_answer)                                         as friend_answered,
    count(*) filter (where friend_answer = 'yes')                as friend_yes,
    count(target_asked_at)                                       as target_asked,
    count(target_answer)                                         as target_answered,
    count(*) filter (where target_answer = 'yes')                as target_yes,
    count(*) filter (where status = 'connected')                 as connected,
    count(*) filter (where status = 'declined')                  as declined,
    count(*) filter (where status = 'expired')                   as expired,
    count(*) filter (where friend_id is null and target_asked_at is not null) as direct_asked
  from i
)
select *,
  round(user_yes::numeric        / nullif(proposed, 0), 3)        as accept_rate,
  round(friend_answered::numeric / nullif(friend_asked, 0), 3)    as friend_reply_rate,
  round(friend_yes::numeric      / nullif(friend_answered, 0), 3) as friend_yes_rate,
  round(target_answered::numeric / nullif(target_asked, 0), 3)    as target_reply_rate,
  round(target_yes::numeric      / nullif(target_answered, 0), 3) as target_yes_rate,
  round(connected::numeric       / nullif(user_yes, 0), 3)        as connect_rate,
  round(expired::numeric         / nullif(friend_asked + direct_asked, 0), 3) as expire_rate
from s;

-- name: time_to_connect
-- Hours from request to group chat, for intros that connected.
select
  count(*)                                                                          as connected,
  round((percentile_cont(0.5) within group (order by extract(epoch from c.created_at - r.created_at) / 3600))::numeric, 1) as median_hours,
  round((percentile_cont(0.9) within group (order by extract(epoch from c.created_at - r.created_at) / 3600))::numeric, 1) as p90_hours
from intros i
join requests r on r.id = i.request_id
join chats c on c.intro_id = i.id and c.kind = 'group'
where i.status = 'connected' and i.created_at >= :since;

-- name: by_tier
-- Outcome by friend→target tie, from the stored signals: does a stronger tie connect more?
select
  (signals->>'friend_target')::int                                   as friend_target_points,
  count(*) filter (where status in ('connected', 'declined', 'expired')) as resolved,
  count(*) filter (where status = 'connected')                       as connected,
  round(count(*) filter (where status = 'connected')::numeric
        / nullif(count(*) filter (where status in ('connected', 'declined', 'expired')), 0), 3) as connect_rate
from intros
where created_at >= :since and friend_id is not null and signals is not null
group by 1
order by 1 desc;

-- name: outcomes
-- Training rows for fit.ts: the factors ranking saw, and whether the intro connected.
select
  id,
  (signals->>'user_friend')::real   as user_friend,
  (signals->>'friend_target')::real as friend_target,
  (signals->>'availability')::real  as availability,
  (signals->>'yes_rate')::real      as yes_rate,
  (status = 'connected')::int       as connected
from intros
where created_at >= :since
  and friend_id is not null
  and signals is not null
  and status in ('connected', 'declined', 'expired');
