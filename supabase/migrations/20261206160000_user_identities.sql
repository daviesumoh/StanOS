-- How StanOS reaches a user. Besides a phone number, the app signs people up by an Apple ID
-- email (an iMessage sender without a number), by their X account (DMs to @stanos__), and from
-- a web page (a card scanned on the web: StanOS never texts them, and a random token stands in
-- for a number). Each has its own column; every user has at least one. The app names a user by
-- one string ("+1…", "a@icloud.com", "x:<id>", "web:<token>"): lib/db/user-address.ts maps it.
-- 20261206140000_messaging_store.sql let users.phone hold all four kinds; with a column each,
-- phone is a number again.
alter table users alter column phone drop not null;
alter table users drop constraint users_phone_check;
alter table users add constraint users_phone_check check (phone ~ '^\+[1-9][0-9]{6,14}$');

alter table users
  add column imessage_email text unique check (imessage_email = lower(imessage_email) and imessage_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column x_user_id      text unique check (x_user_id ~ '^[0-9]{1,25}$'),
  add column web_token      text unique check (web_token ~ '^[0-9a-f]{32}$'),
  add constraint users_reachable check (num_nonnulls(phone, imessage_email, x_user_id, web_token) >= 1);
