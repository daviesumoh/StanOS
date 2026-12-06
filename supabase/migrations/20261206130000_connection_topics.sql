-- A tie's private topics (what the user talks about with this person, tags only, never message
-- text) and relationship label ("college roommate"). They live on connections because each row
-- already belongs to one user; paths_to returns neither, so no other user sees them.
alter table connections
  add column topics text[] not null default '{}' check (cardinality(topics) <= 6),
  add column label  text check (label = btrim(label) and char_length(label) between 1 and 30);
