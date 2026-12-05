-- The ranking factors an intro was proposed with. Fitting the point values to
-- outcomes needs what ranking saw at the time; the network changes afterwards.
-- Null for intros not proposed by ranking.
alter table intros add column signals jsonb;

-- The fitting queries cast each factor to a number, so one malformed row would
-- fail the whole query rather than just that row. The keys are required
-- explicitly: a missing one makes jsonb_typeof null, and a null check passes.
alter table intros add constraint intros_signals_shape check (
  signals is null or (
    jsonb_typeof(signals) = 'object'
    and signals ?& array['user_friend', 'friend_target', 'availability', 'yes_rate']
    and jsonb_typeof(signals -> 'user_friend') = 'number'
    and jsonb_typeof(signals -> 'friend_target') = 'number'
    and jsonb_typeof(signals -> 'availability') = 'number'
    and jsonb_typeof(signals -> 'yes_rate') = 'number'
  )
);
