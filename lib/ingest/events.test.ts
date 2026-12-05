import assert from "node:assert/strict"
import { test } from "node:test"
import { parseEventbritePage } from "./eventbrite.ts"
import { loadEvent, siteOf } from "./load-event.ts"
import { lumaCalendarFeedUrl, lumaHandles, parseIcsFeed, parseLumaPage } from "./luma.ts"
import { parseMeetupPage } from "./meetup.ts"
import { parsePartifulPage } from "./partiful.ts"

// Synthetic pages with the same structure as the real ones. All names are made up.

const lumaUser = (first: string, last: string, extra: Record<string, unknown> = {}) => ({
  api_id: `usr-${first}`, avatar_url: "", bio_short: "", first_name: first, last_name: last, name: `${first} ${last}`,
  instagram_handle: null, is_verified: false, linkedin_handle: null, tiktok_handle: null, timezone: "America/Toronto",
  twitter_handle: null, username: null, website: null, youtube_handle: null, ...extra,
})

const lumaHtml = (data: unknown) =>
  `<html><head><title>x</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { initialData: { data } } },
  })}</script></body></html>`

const LUMA = lumaHtml({
  event: {
    api_id: "evt-test1", name: "Test Sketch Night", start_at: "2026-12-05T16:00:00.000Z", end_at: "2026-12-05T18:00:00.000Z",
    url: "abc12345", timezone: "America/Toronto", show_guest_list: true, geo_address_info: { city_state: "Toronto, Ontario" },
  },
  hosts: [lumaUser("Hana", "Host", { instagram_handle: "hana.hosts", website: "https://www.tiktok.com/@hanaclips" })],
  featured_guests: [
    lumaUser("Gus", "Guest", { instagram_handle: "@Gus.Draws", linkedin_handle: "/in/gusguest", twitter_handle: "gusg" }),
    lumaUser("Ivy", "Invitee", { username: "ivy", youtube_handle: "ivymakes" }),
    lumaUser("Hana", "Host"),
  ],
  guest_count: 12,
  ticket_count: 12,
})

test("luma: event, hosts and featured guests with handles", () => {
  const ev = parseLumaPage(LUMA)!
  assert.equal(ev.title, "Test Sketch Night")
  assert.equal(ev.id, "evt-test1")
  assert.equal(ev.url, "https://luma.com/abc12345")
  assert.equal(ev.start_at, "2026-12-05T16:00:00.000Z")
  assert.equal(ev.place, "Toronto, Ontario")
  assert.equal(ev.guest_count, 12)
  assert.equal(ev.show_guest_list, true)
  assert.deepEqual(ev.hosts.map((h) => h.name), ["Hana Host"])
  assert.deepEqual(ev.hosts[0].handles, [{ platform: "instagram", handle: "hana.hosts" }, { platform: "tiktok", handle: "hanaclips" }])
  // The host repeated in featured guests is dropped.
  assert.deepEqual(ev.guests.map((g) => g.name), ["Gus Guest", "Ivy Invitee"])
  assert.deepEqual(ev.guests[0].handles, [
    { platform: "instagram", handle: "gus.draws" },
    { platform: "x", handle: "gusg" },
    { platform: "linkedin", handle: "gusguest" },
  ])
  assert.deepEqual(ev.guests[1].handles, [{ platform: "youtube", handle: "ivymakes" }, { platform: "luma", handle: "ivy" }])
  assert.equal(ev.guests[0].source, "event")
})

test("luma: handles from full URLs, and pages that aren't events", () => {
  assert.deepEqual(lumaHandles({ linkedin_handle: "https://www.linkedin.com/in/someone/", instagram_handle: "instagram.com/abc" }), [
    { platform: "instagram", handle: "abc" },
    { platform: "linkedin", handle: "someone" },
  ])
  assert.equal(parseLumaPage("<html>no data</html>"), null)
  assert.equal(parseLumaPage(lumaHtml({ calendar: {} })), null)
})

test("luma: iCal feed", () => {
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0",
    "BEGIN:VEVENT", "UID:evt-a@lu.ma", "SUMMARY:Creator Breakfast\\, Vol 2", "DTSTART:20261210T140000Z", "DTEND:20261210T160000Z",
    "LOCATION:Somewhere\\, Toronto", "DESCRIPTION:Get up-to-date information at: https://luma.com/abc1",
    " 2345\\n\\nHosted by Test", "END:VEVENT",
    "BEGIN:VEVENT", "UID:evt-b", "SUMMARY:All day", "DTSTART;VALUE=DATE:20261212", "URL:https://lu.ma/xyz", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n")
  const evs = parseIcsFeed(ics)
  assert.equal(evs.length, 2)
  assert.equal(evs[0].summary, "Creator Breakfast, Vol 2")
  assert.equal(evs[0].start_at, "2026-12-10T14:00:00.000Z")
  assert.equal(evs[0].location, "Somewhere, Toronto")
  assert.equal(evs[0].url, "https://luma.com/abc12345") // folded line rejoined
  assert.equal(evs[1].start_at, "2026-12-12T00:00:00.000Z")
  assert.equal(evs[1].url, "https://lu.ma/xyz")
  assert.match(lumaCalendarFeedUrl("cal-123"), /entity=calendar&id=cal-123$/)
})

const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`

test("eventbrite: JSON-LD event and organizer, no guests", () => {
  const html = `<html><head><meta property="og:title" content="OG title"/>${ld({ "@type": "WebPage", name: "page" })}${ld({
    "@context": "https://schema.org", "@type": "SocialEvent", name: "Test Mixer &amp; Social",
    url: "https://www.eventbrite.ca/e/test-mixer-tickets-1234567890", startDate: "2026-12-05T22:00:00-05:00",
    endDate: "2026-12-06T02:00:00-05:00", location: { "@type": "Place", name: "Test Bar", address: { streetAddress: "1 Test St", addressLocality: "Toronto" } },
    organizer: { "@type": "Organization", name: "Test Promotions", url: "https://www.eventbrite.ca/o/test-1" },
  })}</head></html>`
  const ev = parseEventbritePage(html)!
  assert.equal(ev.title, "Test Mixer &amp; Social")
  assert.equal(ev.id, "1234567890")
  assert.equal(ev.start_at, "2026-12-06T03:00:00.000Z")
  assert.equal(ev.place, "Test Bar, 1 Test St, Toronto")
  assert.deepEqual(ev.hosts.map((h) => h.name), ["Test Promotions"])
  assert.deepEqual(ev.guests, [])
  assert.equal(ev.show_guest_list, false)
})

test("meetup: Apollo hosts and RSVP count, JSON-LD fallback", () => {
  const apollo = {
    "Event:42": {
      __typename: "Event", id: "42", title: "Test Coffee Meetup", dateTime: "2026-12-06T10:00:00-05:00",
      endTime: "2026-12-06T12:00:00-05:00", eventUrl: "https://www.meetup.com/test-group/events/42/",
      eventHosts: [{ __ref: "EventHost:1" }], venue: { __ref: "Venue:9" },
      'rsvps({"filter":{"rsvpStatus":["YES"]}})': { __typename: "RsvpConnection", totalCount: 17 },
      'rsvps({"filter":{"rsvpStatus":["WAITLIST"]}})': { __typename: "RsvpConnection", totalCount: 3 },
    },
    "EventHost:1": { __typename: "EventHost", id: "1", name: "Mo Organizer", member: { __ref: "Member:1" } },
    "Venue:9": { __typename: "Venue", name: "Test Cafe", address: "2 Test Ave", city: "Toronto" },
  }
  const html = `<html>${ld({ "@type": "BusinessEvent", name: "LD name", startDate: "2026-12-06T10:00:00-05:00", organizer: { name: "Test Group" } })}
<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { __APOLLO_STATE__: apollo } } })}</script></html>`
  const ev = parseMeetupPage(html)!
  assert.equal(ev.title, "Test Coffee Meetup")
  assert.equal(ev.id, "42")
  assert.equal(ev.guest_count, 17)
  assert.equal(ev.place, "Test Cafe, 2 Test Ave, Toronto")
  assert.deepEqual(ev.hosts.map((h) => h.name), ["Mo Organizer"])

  const ldOnly = parseMeetupPage(`<html>${ld({ "@type": "BusinessEvent", name: "Only LD", url: "https://www.meetup.com/g/events/77", startDate: "2026-12-06T10:00:00Z", organizer: { name: "Test Group" } })}</html>`)!
  assert.equal(ldOnly.id, "77")
  assert.deepEqual(ldOnly.hosts.map((h) => h.name), ["Test Group"])
  assert.equal(ldOnly.guest_count, null)
})

test("partiful: og tags and hosts in page data", () => {
  const html = `<html><head><meta property="og:title" content="Test&#39;s Birthday"/><meta property="og:url" content="https://partiful.com/e/AbC123"/></head>
<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { event: { hosts: [{ name: "Pat Party" }, { name: "Quinn Co" }] } } } })}</script></html>`
  const ev = parsePartifulPage(html)!
  assert.equal(ev.title, "Test's Birthday")
  assert.equal(ev.id, "AbC123")
  assert.deepEqual(ev.hosts.map((h) => h.name), ["Pat Party", "Quinn Co"])
  assert.equal(parsePartifulPage("<html></html>"), null)
})

test("load_event: dispatches by site and flags when a screenshot would show more", async () => {
  assert.equal(siteOf("https://lu.ma/abc"), "luma")
  assert.equal(siteOf("https://luma.com/abc"), "luma")
  assert.equal(siteOf("https://www.eventbrite.co.uk/e/x-1"), "eventbrite")
  assert.equal(siteOf("https://partiful.com/e/x"), "partiful")
  assert.equal(siteOf("https://www.meetup.com/g/events/1"), "meetup")
  assert.equal(siteOf("https://example.com"), null)

  const fetched: string[] = []
  const fake = async (url: string) => { fetched.push(url); return { ok: true, status: 200, text: async () => LUMA } }
  const ev = await loadEvent("https://luma.com/abc12345", fake)
  assert.equal(ev.title, "Test Sketch Night")
  assert.equal(ev.guests.length, 2)
  assert.equal(ev.guest_count, 12)
  assert.equal(ev.needs_screenshot, true) // 12 registered, 2 shown
  assert.deepEqual(fetched, ["https://luma.com/abc12345"])

  const unsupported = await loadEvent("https://example.com/party", fake)
  assert.equal(unsupported.needs_screenshot, true)
  assert.match(unsupported.error!, /screenshot/)

  const down = await loadEvent("https://lu.ma/x", async () => ({ ok: false, status: 404, text: async () => "" }))
  assert.equal(down.error, "page returned 404")
  const thrown = await loadEvent("https://lu.ma/x", async () => { throw new Error("offline") })
  assert.match(thrown.error!, /offline/)
})
