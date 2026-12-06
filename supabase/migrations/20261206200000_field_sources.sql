-- Where each profile field came from: {"bio": {"source": "socialcrawl", "at": "<timestamptz>"}}.
-- A writer that fills a field records it in the same update. Fields written before this column
-- existed have no entry: their source is unknown.
alter table people add column field_sources jsonb not null default '{}'
  check (jsonb_typeof(field_sources) = 'object');

-- engagements and post_scrapes may also come from Apify's post scrapers.
alter table engagements drop constraint engagements_source_check;
alter table engagements add constraint engagements_source_check
  check (source in ('x_api', 'socialcrawl', 'apify', 'composio:x', 'composio:instagram'));
