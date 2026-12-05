-- Imports beyond Instagram and X (issue #1 tasks 3, 4, 8; lib/ingest, docs/4-ingestion.md).
--
-- connections: real-world ties from calendar and email imports, which ranking now scores
-- (docs/3-agent-and-ranking.md), and the new import sources.
-- handles, follows, following_scrapes: the platforms imports and public graphs can name.
-- accounts: providers a user can connect for live sync (Google Calendar, Luma host key, Apify).

alter table connections
  add column met_count     int not null default 0 check (met_count >= 0),
  add column last_met_at   timestamptz,
  add column email_count   int not null default 0 check (email_count >= 0),
  add column last_email_at timestamptz,
  add column connected_on  timestamptz;

comment on column connections.met_count is 'Past calendar meetings of 8 people or fewer with this person';
comment on column connections.email_count is 'Emails both ways; only people the user has written to';
comment on column connections.connected_on is 'When the platform says they connected (LinkedIn, Facebook, Snapchat)';

alter table connections drop constraint connections_sources_check;
alter table connections add constraint connections_sources_check check (
  cardinality(sources) > 0
  and sources <@ array[
    'ig_scrape', 'x_scrape', 'ig_export', 'linkedin', 'contacts', 'manual',
    'fb_export', 'calendar', 'gmail', 'x_export', 'tiktok_export', 'snapchat_export',
    'telegram_export', 'whatsapp_export', 'discord_export', 'bluesky', 'github', 'mastodon',
    'event', 'screenshot', 'browser'
  ]
);

-- One list of platforms for every table that names one.
alter table handles drop constraint handles_platform_check;
alter table handles add constraint handles_platform_check check (platform in (
  'instagram', 'x', 'linkedin', 'tiktok', 'facebook', 'snapchat', 'telegram', 'whatsapp',
  'discord', 'bluesky', 'github', 'mastodon', 'youtube', 'threads', 'luma'
));
alter table follows drop constraint follows_platform_check;
alter table follows add constraint follows_platform_check check (platform in (
  'instagram', 'x', 'linkedin', 'tiktok', 'bluesky', 'github', 'mastodon', 'threads'
));
alter table following_scrapes drop constraint following_scrapes_platform_check;
alter table following_scrapes add constraint following_scrapes_platform_check check (platform in (
  'instagram', 'x', 'linkedin', 'tiktok', 'bluesky', 'github', 'mastodon', 'threads'
));

alter table accounts drop constraint accounts_provider_check;
alter table accounts add constraint accounts_provider_check check (provider in (
  'x', 'gmail', 'stan', 'kernel:luma', 'kernel:linkedin', 'kernel:instagram',
  'google_calendar', 'luma_host', 'eventbrite', 'apify', 'browser:luma', 'browser:linkedin', 'browser:instagram'
));
