-- Follows also come from export uploads (Facebook, Snapchat, Telegram, WhatsApp, Discord,
-- YouTube, or a contacts file with no app) and from cards (manual). Ranking reads a follow on any
-- platform, so the table keeps these too; following_scrapes keeps only the scraped platforms.
-- FOLLOW_EDGE_PLATFORMS in lib/network/save-import.ts lists the same values.
alter table follows drop constraint follows_platform_check;
alter table follows add constraint follows_platform_check check (platform in (
  'instagram', 'x', 'linkedin', 'tiktok', 'bluesky', 'github', 'mastodon', 'threads',
  'facebook', 'snapchat', 'telegram', 'whatsapp', 'discord', 'youtube', 'contacts', 'manual'
));
