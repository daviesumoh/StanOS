-- Sign-up. The web form collects an email, what the user wants StanOS for (intents) and a
-- note; iMessage sign-up has none of them, so all are optional. Handles a user connects
-- through a sign-in (X, Instagram Business or Creator) are proven theirs; handles they type,
-- such as a personal Instagram the sign-in won't accept, are claims. verified_at tells them
-- apart, and needs the platform's own id the sign-in returned. A sign-in the provider stops
-- honouring (LinkedIn after 60 days, Google in testing after 7) is marked expired, so StanOS
-- stops using it and can ask the user to reconnect.

alter table users
  add column email     text unique check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column intents   text[] not null default '{}' check (intents <@ array['intros', 'collabs', 'sales', 'events']),
  add column note      text check (char_length(note) <= 1000),
  add column onboarded boolean not null default false;

alter table handles
  add column verified_at timestamptz,
  add constraint handles_verified_has_id check (verified_at is null or platform_user_id is not null);

alter table accounts drop constraint accounts_provider_check;
alter table accounts add constraint accounts_provider_check check (provider in (
  'x', 'instagram', 'linkedin', 'gmail', 'stan', 'kernel:luma', 'kernel:linkedin', 'kernel:instagram',
  'google_calendar', 'luma_host', 'eventbrite', 'browser:luma'
));

alter table accounts drop constraint accounts_status_check;
alter table accounts add constraint accounts_status_check check (status in ('active', 'expired', 'revoked'));
