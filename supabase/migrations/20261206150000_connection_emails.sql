-- A contact's email addresses, from the user's contacts, Gmail or an upload. They are private to
-- that user, so they live on the user's connection like its phone, never in the shared handles
-- table. Email intros read the target's address here; syncs match a contact by address among the
-- user's own ties only.
alter table connections add column emails text[] not null default '{}' check (
  cardinality(emails) <= 10
  and array_position(emails, null) is null
  and array_to_string(emails, ' ') = lower(array_to_string(emails, ' '))
  and (cardinality(emails) = 0 or array_to_string(emails, ' ') || ' ' ~ '^([^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+ )+$')
);
