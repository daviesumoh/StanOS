-- Saving an import matches people by phone number, across every user's contacts,
-- the way the in-memory network merges them (lib/tools/network-data.ts).
create index connections_phone_idx on connections (phone) where phone is not null;
