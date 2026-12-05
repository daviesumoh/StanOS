// Regression tests for the Codex review of the ingestion PRs (#20, #21, #22).
import assert from "node:assert/strict"
import { test } from "node:test"
import { parseIcs } from "./calendar.ts"
import { parseDiscord, parseWhatsApp } from "./chat-exports.ts"
import { parseLinkedIn } from "./linkedin.ts"
import { siteOf, loadEvent } from "./load-event.ts"
import { parseIcsFeed, parseLumaPage } from "./luma.ts"
import { bluesky } from "./bluesky.ts"
import { mastodon, publicHost } from "./mastodon.ts"
import { mergeContacts } from "./merge.ts"
import { toNetwork } from "./network.ts"
import type { Fetch } from "./public-graph.ts"
import { guestsFromOcr, type OcrLine } from "./screenshot.ts"
import { contact, memoryFiles } from "./types.ts"

test("two separate people with only the same name get different ids", () => {
  const merged = mergeContacts([contact("manual", { name: "Sam" }), contact("manual", { name: "Sam" })], {})
  assert.equal(merged.length, 2)
  const net = toNetwork(merged, { id: "u1" })
  assert.equal(new Set(net.people.map((p) => p.id)).size, net.people.length)
  // ...and a name-only person in another user's file isn't the same person.
  const other = toNetwork(mergeContacts([contact("manual", { name: "Sam" })], {}), { id: "u2" })
  assert.ok(!other.people.some((p) => p.name === "Sam" && net.people.some((q) => q.id === p.id)))
})

const LI_HEAD = "CONVERSATION ID,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,CONTENT\n"
const li = (rows: string[]) => parseLinkedIn(memoryFiles({ "messages.csv": LI_HEAD + rows.join("\n") }))
const U = (h: string) => `https://www.linkedin.com/in/${h}`

test("linkedin: one conversation is settled by Connections.csv, else skipped (Codex on #31)", () => {
  const msgs = [
    `c1,Alice,${U("alice")},Me,${U("me")},2026-12-01 10:00:00 UTC,hi`,
    `c1,Me,${U("me")},Alice,${U("alice")},2026-12-01 10:01:00 UTC,hey`,
    `c1,Me,${U("me")},Alice,${U("alice")},2026-12-01 10:02:00 UTC,how are you`,
  ].join("\n")
  const withConnections = parseLinkedIn(memoryFiles({
    "Connections.csv": `First Name,Last Name,URL,Email Address,Company,Position,Connected On\nAlice,A,${U("alice")},,,,01 Dec 2026\n`,
    "messages.csv": LI_HEAD + msgs,
  }))
  assert.equal(withConnections.find((c) => c.dm_count)?.handles[0].handle, "alice")
  assert.equal(withConnections.find((c) => c.dm_count)?.dm_count, 3)
  assert.equal(li([msgs]).length, 0) // tied and no connections: don't guess
  assert.equal(parseLinkedIn(memoryFiles({ "messages.csv": LI_HEAD + msgs }), U("me"))[0].handles[0].handle, "alice")
})

test("linkedin: a chatty contact isn't taken for the account owner", () => {
  const rows = li([
    `c1,Alice,${U("alice")},Me,${U("me")},2026-12-01 10:00:00 UTC,hi`,
    `c1,Alice,${U("alice")},Me,${U("me")},2026-12-01 10:01:00 UTC,hi again`,
    `c1,Me,${U("me")},Alice,${U("alice")},2026-12-01 10:02:00 UTC,hey`,
    `c2,Me,${U("me")},Bob,${U("bob")},2026-12-02 10:00:00 UTC,yo`,
  ])
  const by = Object.fromEntries(rows.map((c) => [c.handles[0].handle, c.dm_count]))
  assert.deepEqual(by, { alice: 3, bob: 1 })
})

test("linkedin: an incoming group message isn't a 1:1 DM", () => {
  const rows = li([
    `c1,Alice,${U("alice")},"Me, Bob","${U("me")},${U("bob")}",2026-12-01 10:00:00 UTC,hi all`,
    `c2,Me,${U("me")},Carl,${U("carl")},2026-12-02 10:00:00 UTC,yo`,
    `c3,Me,${U("me")},Dana,${U("dana")},2026-12-02 10:00:00 UTC,yo`,
  ])
  assert.ok(!rows.some((c) => c.handles[0].handle === "alice"))
})

test("whatsapp: _chat.txt takes its name from the folder, or the other sender", () => {
  const chat = "[12/1/26, 10:00:00 AM] Alice Smith: hi\n[12/1/26, 10:01:00 AM] Luke: hey\n"
  const inFolder = parseWhatsApp(memoryFiles({ "WhatsApp Chat - Alice Smith/_chat.txt": chat }), "Luke")
  assert.equal(inFolder[0]?.name, "Alice Smith")
  const bare = parseWhatsApp(memoryFiles({ "_chat.txt": chat }), "Luke")
  assert.equal(bare[0]?.name, "Alice Smith")
  assert.deepEqual(parseWhatsApp(memoryFiles({ "_chat.txt": chat })), []) // can't tell who's who
})

test("discord: messages.csv counts too", () => {
  const files = memoryFiles({
    "messages/index.json": JSON.stringify({ "111": "Direct Message with sam#0" }),
    "messages/c111/channel.json": JSON.stringify({ id: "111", type: 1 }),
    "messages/c111/messages.csv": "ID,Timestamp,Contents,Attachments\n1,2026-12-01 10:00:00.000000+00:00,hi,\n2,2026-12-03 10:00:00.000000+00:00,yo,\n",
  })
  const [sam] = parseDiscord(files)
  assert.equal(sam.dm_count, 2)
  assert.match(sam.last_dm_at ?? "", /^2026-12-03/)
})

test("calendar and Luma feeds honour TZID", () => {
  const ics = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTART;TZID=America/Toronto:20261205T100000\nDTEND;TZID=\"America/Toronto\":20261205T110000\nSUMMARY:Coffee\nEND:VEVENT\nEND:VCALENDAR\n"
  const [ev] = parseIcs(ics)
  assert.equal(ev.start, "2026-12-05T15:00:00.000Z")
  assert.equal(ev.end, "2026-12-05T16:00:00.000Z")
  const [feed] = parseIcsFeed(ics)
  assert.equal(feed.start_at, "2026-12-05T15:00:00.000Z")
  // Summer time: Toronto is UTC-4 in July.
  assert.equal(parseIcs(ics.replace("20261205T100000", "20260701T100000"))[0].start, "2026-07-01T14:00:00.000Z")
})

test("luma: a guest who shares a host's name but not their id is kept", () => {
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialData: { data: {
    event: { api_id: "evt", name: "Night" },
    hosts: [{ api_id: "usr-a", name: "Sam Lee", instagram_handle: "sam.host" }],
    featured_guests: [{ api_id: "usr-a", name: "Sam Lee", instagram_handle: "sam.host" }, { api_id: "usr-b", name: "Sam Lee", instagram_handle: "sam.guest" }],
  } } } } })}</script>`
  const ev = parseLumaPage(html)!
  assert.deepEqual(ev.guests.map((g) => g.handles[0]?.handle), ["sam.guest"])
})

const line = (text: string, y: number): OcrLine => ({ text, x: 0.1, y, w: 0.5, h: 0.02 })
test("ocr: a repeated name doesn't steal the next handle", () => {
  const out = guestsFromOcr([line("Alice Smith", 0.1), line("Bob Jones", 0.2), line("Alice Smith", 0.3), line("@alice.smith", 0.32)])
  const bob = out.find((c) => c.name === "Bob Jones")!
  assert.deepEqual(bob.handles, [])
})

test("load_event: only real event hosts, https, and redirects that stay on event sites", async () => {
  assert.equal(siteOf("https://eventbrite.attacker.com/e/1"), null)
  assert.equal(siteOf("https://www.eventbrite.ca/e/1"), "eventbrite")
  assert.equal(siteOf("http://lu.ma/x"), null)
  assert.equal(siteOf("https://lu.ma:8080/x"), null)
  const calls: string[] = []
  const f = async (url: string) => {
    calls.push(url)
    return { ok: false, status: 302, text: async () => "", headers: { get: () => "http://127.0.0.1:8080/admin" } }
  }
  const ev = await loadEvent("https://lu.ma/x", f)
  assert.match(ev.error ?? "", /redirects off/)
  assert.deepEqual(calls, ["https://lu.ma/x"])
})

test("mastodon: private hosts and off-host next links are refused", async () => {
  assert.equal(publicHost("127.0.0.1:8443"), false)
  assert.equal(publicHost("10.0.0.5"), false)
  assert.equal(publicHost("printer.local"), false)
  assert.equal(publicHost("mastodon.social"), true)
  assert.equal(publicHost("127.1"), false) // normalised to 127.0.0.1
  assert.equal(publicHost("2130706433"), false)
  assert.equal(publicHost("localhost."), false)
  assert.equal(publicHost("localhost.:8443/admin?"), false)
  assert.equal(publicHost("user:pw@mastodon.social"), false)
  await assert.rejects(mastodon({ gapMs: 0, fetch: (async () => { throw new Error("should not fetch") }) as Fetch }).following("me@127.0.0.1:8443"))
  const calls: string[] = []
  const f: Fetch = async (url) => {
    calls.push(url)
    const body = url.includes("lookup") ? { id: "1", acct: "me", following_count: 1, followers_count: 0, url: "u" } : [{ acct: "a", url: "ua", display_name: "" }]
    return { ok: true, status: 200, json: async () => body, headers: { get: () => (url.includes("following") ? '<http://127.0.0.1/admin>; rel="next"' : null) } } as Awaited<ReturnType<Fetch>>
  }
  const list = await mastodon({ gapMs: 0, fetch: f }).following("me@mastodon.social")
  assert.ok(calls.every((u) => u.startsWith("https://mastodon.social/")))
  assert.equal(list.complete, false) // the refused link means more may exist
  // A redirect is refused, not followed.
  const r: Fetch = async () => ({ ok: false, status: 302, json: async () => ({}), headers: { get: () => "http://127.0.0.1/" } }) as Awaited<ReturnType<Fetch>>
  await assert.rejects(mastodon({ gapMs: 0, fetch: r }).following("me@mastodon.social"))
})

test("bluesky: a last page cut by the limit is incomplete", async () => {
  const f: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ follows: [{ did: "1", handle: "a.bsky.social" }, { did: "2", handle: "b.bsky.social" }] }), headers: { get: () => null } }) as Awaited<ReturnType<Fetch>>
  const list = await bluesky({ fetch: f, gapMs: 0, limit: 1 }).following("me.bsky.social")
  assert.equal(list.following.length, 1)
  assert.equal(list.complete, false)
})

test("luma: company pages aren't people's LinkedIn handles (seen on live pages)", () => {
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialData: { data: {
    event: { api_id: "evt", name: "Night" },
    hosts: [{ api_id: "usr-a", name: "Rootly", linkedin_handle: "/company/rootlyhq", twitter_handle: "rootlyhq" }, { api_id: "usr-b", name: "Mike Bird", linkedin_handle: "/in/mikebirdtech" }],
  } } } } })}</script>`
  const ev = parseLumaPage(html)!
  assert.deepEqual(ev.hosts.map((h) => h.handles.map((x) => `${x.platform}:${x.handle}`)), [["x:rootlyhq"], ["linkedin:mikebirdtech"]])
})
