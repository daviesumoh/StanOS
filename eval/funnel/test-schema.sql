-- The subset of docs/2-data-model.md the funnel queries read, for testing them in PGlite.
-- Davies's migration (#1 task 1) is the real schema; keep these columns in step with it.
-- `signals` is new: proposed in this PR so outcomes can be fitted to what ranking saw.

create table people (id text primary key, name text);
create table users (id text primary key, person_id text references people (id), created_at timestamptz);
create table requests (
  id text primary key,
  user_id text references users (id),
  text text,
  goal jsonb,
  status text,
  created_at timestamptz not null
);
create table intros (
  id text primary key,
  request_id text references requests (id),
  user_id text references users (id),
  friend_id text references people (id),
  target_id text references people (id),
  score real,
  reason text,
  channel text,
  status text not null,
  user_yes_at timestamptz,
  friend_asked_at timestamptz,
  friend_answer text,
  target_asked_at timestamptz,
  target_answer text,
  chat_id text,
  link_code text unique,
  signals jsonb,
  created_at timestamptz not null
);
create table chats (id text primary key, kind text, user_id text, intro_id text references intros (id), created_at timestamptz not null);
