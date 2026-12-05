-- Client keys (anon, authenticated) must not read or write any table: only
-- the server's service role touches the database. Runs against the seed,
-- which puts rows in every table so each read probe has something to find.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(8);

create function pg_temp.tables_with_visible_rows() returns setof text
language plpgsql as $$
declare
  t text;
  n bigint;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('select count(*) from public.%I', t) into n;
    if n > 0 then
      return next t;
    end if;
  end loop;
end
$$;

select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0,
  'every public table has row level security enabled'
);

select is(
  (select count(*)::int from pg_policies where schemaname = 'public'),
  0,
  'no table has a policy, so no client role is granted access'
);

select set_eq(
  'select * from pg_temp.tables_with_visible_rows()',
  $$select tablename::text from pg_tables where schemaname = 'public'$$,
  'the seed has rows in every table, so the read probes below cover each one'
);

create temp table people_before as select count(*) as n from people;

set local role anon;
select is_empty('select * from pg_temp.tables_with_visible_rows()', 'anon can read no rows in any table');
select throws_ok($$insert into people (name) values ('written by anon')$$, '42501', null, 'anon cannot insert');
delete from people;
reset role;

set local role authenticated;
select is_empty('select * from pg_temp.tables_with_visible_rows()', 'authenticated can read no rows in any table');
select throws_ok($$insert into people (name) values ('written by authenticated')$$, '42501', null, 'authenticated cannot insert');
delete from people;
reset role;

select is(
  (select count(*) from people),
  (select n from people_before),
  'deletes by anon and authenticated remove nothing'
);

select * from finish();
rollback;
