-- What the Postgres store behind getStore() needs.
--
-- The gateway stores web sign-ups as web:<token>, X users as x:<id>, and iMessage
-- senders as an email when that is the handle. users.phone was E.164 only.
-- users.email already exists (signup fields). A web login keeps the password beside it.
-- Card intros use ids like card-<code>-<user>, which are not uuids: app_id is that id.

alter table users drop constraint users_phone_check;
alter table users add constraint users_phone_check check (
  phone ~ '^\+[1-9][0-9]{6,14}$'
  or phone ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  or phone ~ '^web:[A-Za-z0-9_-]+$'
  or phone ~ '^x:[0-9]+$'
);

alter table users
  add column password_salt text,
  add column password_hash text,
  add column socials_skipped boolean not null default false;

alter table users add constraint users_password_pair check (
  (password_salt is null and password_hash is null)
  or (char_length(password_salt) > 0 and char_length(password_hash) > 0)
);

alter table intros add column app_id text;
create unique index intros_app_id_key on intros (app_id) where app_id is not null;

-- Held while one instance is texting about an intro, so a second cron skips it.
alter table intros add column send_lease timestamptz;

-- The cron that leased a job. completeJob matches this, so a later lease is not closed early.
alter table jobs add column lease_id uuid;

-- Connect writes one row per account id (gmail:<id>, import:<kind>), not only the bare provider.
alter table accounts drop constraint accounts_provider_check;
alter table accounts add constraint accounts_provider_check check (
  provider in (
    'x', 'instagram', 'linkedin', 'gmail', 'stan', 'kernel:luma', 'kernel:linkedin', 'kernel:instagram',
    'google_calendar', 'luma_host', 'eventbrite', 'browser:luma', 'outlook', 'contacts'
  )
  or provider ~ '^(gmail|google_calendar|outlook|ics|import):[^[:space:]]+$'
);
