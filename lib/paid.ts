// Paid ingest (Composio for Gmail/Calendar/Outlook, SocialCrawl, Apify) spends the team's credits.
// The hackathon's over, so all of it is off unless STANOS_PAID_INGEST=on: the keys alone don't turn it on.
// Contacts, Instagram/LinkedIn export uploads and Apple Calendar links cost nothing and keep working.
export const paidIngestOn = () => process.env.STANOS_PAID_INGEST?.trim() === "on"
export const paidKey = (name: "COMPOSIO_API_KEY" | "SOCIALCRAWL_API_KEY" | "APIFY_TOKEN") => (paidIngestOn() ? process.env[name] : undefined)
export const HACKATHON_OVER = "The hackathon's over, so this is turned off to save credits."
