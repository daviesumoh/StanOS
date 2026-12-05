-- Narrow intros.signals to the values ranking produces. The funnel queries cast
-- the points to int and the factors to real, so a fractional point, an
-- out-of-range number or a non-number in one row would fail the whole query.
--
-- user_friend and friend_target are whole points from 1 to 4 (paths with 0 are
-- dropped before they're stored). They're compared as text because jsonb keeps
-- 4.0 as written, and '4.0'::int fails. availability is 0, 0.5 or 1; yes_rate
-- is (yes + 1) / (answered + 2) rounded to three places, so 0 to 1: 0 yes out
-- of 1999 answers rounds to 0.
--
-- Each cast sits behind a case: Postgres doesn't promise to evaluate the type
-- check before the cast when they're joined with and. A missing key or a JSON
-- null makes jsonb_typeof return null or 'null', so the case yields false.
alter table intros drop constraint intros_signals_check;

alter table intros add constraint intros_signals_shape check (
  signals is null or (
    jsonb_typeof(signals) = 'object'
    and case when jsonb_typeof(signals -> 'user_friend') = 'number'
             then signals ->> 'user_friend' in ('1', '2', '3', '4') else false end
    and case when jsonb_typeof(signals -> 'friend_target') = 'number'
             then signals ->> 'friend_target' in ('1', '2', '3', '4') else false end
    and case when jsonb_typeof(signals -> 'availability') = 'number'
             then (signals ->> 'availability')::numeric between 0 and 1 else false end
    and case when jsonb_typeof(signals -> 'yes_rate') = 'number'
             then (signals ->> 'yes_rate')::numeric between 0 and 1 else false end
  )
);
