-- What the review step, the one-hop relay and outcome fitting need (Luke's #14, #16, #12).

-- reviewing: the user said YES to a path and is reading or editing the exact ask. Nothing has
-- been sent, so awaiting_id stays null (no reply can belong to it).
alter table intros drop constraint intros_status_check;
alter table intros add constraint intros_status_check check (status in (
  'proposed', 'reviewing', 'approved', 'asking_friend', 'waiting_target', 'asking_target',
  'connected', 'declined', 'expired', 'skipped'
));

-- One hop: after the target declines or goes quiet, the friend decides whether the requester
-- hears about it. queued = prompt to the friend not delivered yet (the job runner retries),
-- pending = friend asked, told = friend said TELL, kept = friend said not to.
alter table intros add column relay text check (relay in ('queued', 'pending', 'told', 'kept'));
alter table intros add column relay_reason text check (relay_reason in ('declined', 'expired', 'never_sent'));
alter table intros add constraint intros_relay_needs_friend check (relay is null or friend_id is not null);
alter table intros add constraint intros_relay_needs_reason check (relay is null or relay_reason is not null);

-- When a waiting_target intro started waiting; its 3-day expiry counts from here.
alter table intros add column waiting_since timestamptz;

-- The four ranking factors at proposal time, so point values can be fitted to outcomes.
alter table intros add column signals jsonb check (
  signals is null or (
    jsonb_typeof(signals) = 'object'
    and signals ?& array['user_friend', 'friend_target', 'availability', 'yes_rate']
  )
);

-- A friend's pending relay decisions, found on every text from them.
create index intros_relay_pending_idx on intros (friend_id) where relay = 'pending';
