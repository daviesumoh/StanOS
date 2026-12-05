-- Client keys (anon, authenticated) must not read or write any table: only
-- the server's service role touches the database.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(5);

select is(
  (select count(*)::int from pg_tables
    where schemaname = 'public' and not rowsecurity),
  0,
  'every public table has row level security enabled'
);

insert into people (id, name) values ('aaaaaaaa-0000-4000-8000-000000000001', 'Access Test');
insert into users (id, person_id, phone)
  values ('aaaaaaaa-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', '+14165550199');

set local role anon;

select is(
  (select count(*)::int from people where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  0,
  'anon cannot read people'
);

select is(
  (select count(*)::int from users where id = 'aaaaaaaa-0000-4000-8000-000000000002'),
  0,
  'anon cannot read users'
);

select throws_ok(
  $$insert into people (name) values ('written by anon')$$,
  '42501', null,
  'anon cannot insert'
);

reset role;
set local role authenticated;

select is(
  (select count(*)::int from users where id = 'aaaaaaaa-0000-4000-8000-000000000002'),
  0,
  'authenticated cannot read users'
);

reset role;
select * from finish();
rollback;
