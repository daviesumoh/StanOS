import assert from "node:assert/strict"
import { test } from "node:test"
import { calendarContacts, parseIcs, upcomingEventLinks } from "./calendar.ts"
import { parseDiscord, parseSnapchat, parseTelegram, parseTikTok, parseWhatsAppChat, parseXArchive } from "./chat-exports.ts"
import { parseVcf } from "./contacts.ts"
import { detect, parseAll } from "./detect.ts"
import { parseLinkedIn } from "./linkedin.ts"
import { addresses, parseMbox } from "./mbox.ts"
import { mergeContacts, personId } from "./merge.ts"
import { parseFacebook, parseInstagram } from "./meta.ts"
import { toNetwork } from "./network.ts"
import { contact, memoryFiles } from "./types.ts"
import { csvObjects, e164, handleFromUrl, metaText } from "./util.ts"

const NOW = new Date("2026-12-05T12:00:00Z")
const ms = (iso: string) => Date.parse(iso)
const s = (iso: string) => Math.floor(Date.parse(iso) / 1000)

// ---------- helpers ----------

test("csv handles quotes, commas, newlines and a preamble", () => {
  const rows = csvObjects('Notes:\n"Some, note"\n\nFirst Name,Last Name,Company\nPriya,Shah,"Glow, Inc"\nSam,"Lee ""SL""","multi\nline"\n', "First Name")
  assert.deepEqual(rows[0], { "First Name": "Priya", "Last Name": "Shah", Company: "Glow, Inc" })
  assert.equal(rows[1]["Last Name"], 'Lee "SL"')
  assert.equal(rows[1].Company, "multi\nline")
})

test("e164 and profile URLs", () => {
  assert.equal(e164("(416) 555-0101"), "+14165550101")
  assert.equal(e164("+44 20 7946 0958"), "+442079460958")
  assert.equal(e164("555-0101"), null)
  assert.deepEqual(handleFromUrl("https://www.linkedin.com/in/priya-shah-123/"), { platform: "linkedin", handle: "priya-shah-123" })
  assert.deepEqual(handleFromUrl("https://instagram.com/_u/Priya.Glow"), { platform: "instagram", handle: "priya.glow" })
  assert.equal(handleFromUrl("https://instagram.com/p/abc123"), null)
})

test("Meta mojibake is repaired", () => {
  assert.equal(metaText("RenÃ©e"), "Renée")
  assert.equal(metaText("plain"), "plain")
})

// ---------- Instagram ----------

const igFiles = memoryFiles({
  "connections/followers_and_following/followers_1.json": JSON.stringify([
    { title: "", media_list_data: [], string_list_data: [{ href: "https://www.instagram.com/priya.glow", value: "priya.glow", timestamp: s("2025-01-01") }] },
    { title: "", string_list_data: [{ href: "https://www.instagram.com/randomfan", value: "randomfan", timestamp: s("2025-02-01") }] },
  ]),
  "connections/followers_and_following/following.json": JSON.stringify({ relationships_following: [
    { title: "priya.glow", string_list_data: [{ href: "https://www.instagram.com/_u/priya.glow", timestamp: s("2025-01-02") }] },
    { title: "bigbrand", string_list_data: [{ href: "https://www.instagram.com/_u/bigbrand", timestamp: s("2024-01-01") }] },
  ] }),
  "your_instagram_activity/messages/inbox/priyaglow_123456/message_1.json": JSON.stringify({
    participants: [{ name: "Priya Shah" }, { name: "Luke B" }],
    messages: [{ sender_name: "Priya Shah", timestamp_ms: ms("2026-11-20") }, { sender_name: "Luke B", timestamp_ms: ms("2026-11-21") }],
  }),
  "your_instagram_activity/messages/inbox/priyaglow_123456/message_2.json": JSON.stringify({
    participants: [{ name: "Priya Shah" }, { name: "Luke B" }], messages: [{ sender_name: "Luke B", timestamp_ms: ms("2026-10-01") }],
  }),
  "your_instagram_activity/messages/inbox/samlee_99/message_1.json": JSON.stringify({
    participants: [{ name: "Sam Lee" }, { name: "Luke B" }], messages: [{ sender_name: "Sam Lee", timestamp_ms: ms("2026-06-01") }],
  }),
  "your_instagram_activity/messages/inbox/groupchat_1/message_1.json": JSON.stringify({
    participants: [{ name: "Sam Lee" }, { name: "Luke B" }, { name: "Noor" }], messages: [{ sender_name: "Noor", timestamp_ms: ms("2026-11-01") }],
  }),
  "your_instagram_activity/likes/liked_posts.json": JSON.stringify({ likes_media_likes: [{ title: "priya.glow", string_list_data: [{ timestamp: s("2026-11-01") }] }] }),
  "your_instagram_activity/comments/post_comments_1.json": JSON.stringify([{ string_map_data: { Comment: { value: "love" }, "Media Owner": { value: "priya.glow" }, Time: { timestamp: s("2026-11-02") } } }]),
})

test("Instagram export: follows, 1:1 DMs across message files, likes, comments", () => {
  const rows = parseInstagram(igFiles)
  const [priya] = mergeContacts(rows).filter((m) => m.handles.some((h) => h.handle === "priya.glow"))
  assert.equal(priya.name, "Priya Shah") // DM thread joined to the handle via the folder name
  assert.ok(priya.i_follow && priya.follows_me)
  assert.equal(priya.dm_count, 3)
  assert.equal(priya.last_dm_at, new Date("2026-11-21").toISOString())
  assert.equal(priya.like_count, 1)
  assert.equal(priya.comment_count, 1)
  // samlee isn't a follow, so the folder name isn't trusted as a handle; group chat skipped.
  const sam = rows.filter((r) => r.name === "Sam Lee")
  assert.equal(sam.length, 1)
  assert.deepEqual(sam[0].handles, [])
  assert.equal(rows.some((r) => r.name === "Noor"), false)
  assert.deepEqual(detect(igFiles), ["instagram"])
})

test("Instagram: a single DM thread needs the owner's name to tell the sides apart", () => {
  const thread = { participants: [{ name: "Priya Shah" }, { name: "Luke B" }], messages: [{ timestamp_ms: ms("2026-11-20") }] }
  const base = { "connections/followers_and_following/following.json": JSON.stringify({ relationships_following: [{ title: "priya.glow" }] }), "your_instagram_activity/messages/inbox/priyaglow_1/message_1.json": JSON.stringify(thread) }
  // No way to know who the user is: the thread is skipped rather than guessed.
  assert.equal(parseInstagram(memoryFiles(base)).some((c) => c.dm_count), false)
  // The export's own profile file names the owner.
  const withOwner = { ...base, "personal_information/personal_information/personal_information.json": JSON.stringify({ profile_user: [{ string_map_data: { Name: { value: "Luke B" }, Username: { value: "lukeb" } } }] }) }
  const dm = parseInstagram(memoryFiles(withOwner)).find((c) => c.dm_count)!
  assert.equal(dm.name, "Priya Shah")
  assert.deepEqual(dm.handles, [{ platform: "instagram", handle: "priya.glow" }])
  // Or the caller passes it.
  assert.equal(parseInstagram(memoryFiles(base), "Luke B").find((c) => c.dm_count)!.name, "Priya Shah")
})

test("Facebook export: friends and Messenger", () => {
  const files = memoryFiles({
    "connections/friends/your_friends.json": JSON.stringify({ friends_v2: [{ name: "RenÃ©e Park", timestamp: s("2015-05-01") }] }),
    "connections/friends/removed_friends.json": JSON.stringify({ deleted_friends_v2: [{ name: "Old Pal", timestamp: 1 }] }),
    "your_facebook_activity/messages/inbox/reneepark_1/message_1.json": JSON.stringify({ participants: [{ name: "RenÃ©e Park" }, { name: "Luke B" }], messages: [{ timestamp_ms: ms("2026-09-01") }] }),
    "your_facebook_activity/messages/inbox/other_2/message_1.json": JSON.stringify({ participants: [{ name: "Jo Doe" }, { name: "Luke B" }], messages: [{ timestamp_ms: ms("2026-01-01") }] }),
  })
  const m = mergeContacts(parseFacebook(files))
  const renee = m.find((x) => x.name === "Renée Park")!
  assert.equal(renee.dm_count, 1)
  assert.equal(renee.connected_on, new Date("2015-05-01").toISOString())
  assert.equal(m.some((x) => x.name === "Old Pal"), false)
  assert.deepEqual(detect(files), ["facebook"])
})

// ---------- LinkedIn ----------

test("LinkedIn: connections and 1:1 messages", () => {
  const files = memoryFiles({
    "Connections.csv": "Notes:\n\"When exporting...\"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nPriya,Shah,https://www.linkedin.com/in/priyashah,priya@glow.co,Glow,Founder,05 Nov 2026\nDev,Rao,https://www.linkedin.com/in/devrao,,Vercel,Creator Partnerships,01 Jan 2024\n",
    "messages.csv": "CONVERSATION ID,CONVERSATION TITLE,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,SUBJECT,CONTENT,FOLDER\n" +
      "c1,,Luke B,https://www.linkedin.com/in/lukeb,Dev Rao,https://www.linkedin.com/in/devrao,2026-11-01 10:00:00 UTC,,hi,INBOX\n" +
      "c1,,Dev Rao,https://www.linkedin.com/in/devrao,Luke B,https://www.linkedin.com/in/lukeb,2026-11-02 10:00:00 UTC,,hey,INBOX\n" +
      "c2,,Luke B,https://www.linkedin.com/in/lukeb,Priya Shah,https://www.linkedin.com/in/priyashah,2026-10-01 10:00:00 UTC,,yo,INBOX\n",
  })
  const m = mergeContacts(parseLinkedIn(files))
  const dev = m.find((x) => x.name === "Dev Rao")!
  assert.equal(dev.org, "Vercel")
  assert.equal(dev.role, "Creator Partnerships")
  assert.equal(dev.dm_count, 2)
  assert.equal(dev.last_dm_at, "2026-11-02T10:00:00.000Z")
  assert.deepEqual(m.find((x) => x.name === "Priya Shah")!.emails, ["priya@glow.co"])
  assert.equal(m.some((x) => x.handles.some((h) => h.handle === "lukeb")), false) // the user themself
})

// ---------- Contacts ----------

test("vCard: folded lines, N fallback, phones, emails, social profiles", () => {
  const vcf = [
    "BEGIN:VCARD", "VERSION:3.0", "N:Shah;Priya;;;", "TEL;type=CELL:(416) 555-0101", "EMAIL;type=INTERNET:Priya@Glow.co",
    "item1.URL:https://instagram.com/priya.glow", "X-SOCIALPROFILE;type=linkedin:https://linkedin.com/in/priyashah", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "FN:Noor Al-Amin", "ORG:Studio N;", "TITLE:Producer", "TEL:+44 20 7946 0958", "NOTE:long note that", " continues here", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "END:VCARD",
  ].join("\r\n")
  const c = parseVcf(vcf)
  assert.equal(c.length, 2)
  assert.equal(c[0].name, "Priya Shah")
  assert.deepEqual(c[0].phones, ["+14165550101"])
  assert.deepEqual(c[0].emails, ["priya@glow.co"])
  assert.deepEqual(c[0].handles.map((h) => h.platform).sort(), ["instagram", "linkedin"])
  assert.equal(c[1].org, "Studio N")
})

// ---------- Calendar ----------

const ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT", "UID:a", "DTSTART:20261120T150000Z", "SUMMARY:Coffee", "ORGANIZER;CN=Luke B:mailto:luke@x.com",
  'ATTENDEE;CN="Shah, Priya";PARTSTAT=ACCEPTED:mailto:priya@glow.co', "ATTENDEE;PARTSTAT=ACCEPTED;CN=Luke B:mailto:luke@x.com",
  "BEGIN:VALARM", "ATTENDEE:mailto:alarm@x.com", "END:VALARM", "END:VEVENT",
  "BEGIN:VEVENT", "UID:b", "DTSTART;TZID=America/Toronto:20261001T100000", "SUMMARY:Catch up", "ATTENDEE;CN=Priya Shah:mailto:priya@glow.co",
  "ATTENDEE;CN=Room 4:mailto:c_123@resource.calendar.google.com", "ATTENDEE;CN=Luke B:mailto:luke@x.com", "END:VEVENT",
  "BEGIN:VEVENT", "UID:c", "DTSTART:20261110T150000Z", "ATTENDEE;CN=Dev Rao:mailto:dev@v.com", "ATTENDEE;PARTSTAT=DECLINED:mailto:luke@x.com", "END:VEVENT",
  "BEGIN:VEVENT", "UID:d", "DTSTART:20261108T150000Z", "SUMMARY:All hands", ...Array.from({ length: 12 }, (_, i) => `ATTENDEE:mailto:p${i}@co.com`), "END:VEVENT",
  "BEGIN:VEVENT", "UID:e", "DTSTART:20261209T230000Z", "SUMMARY:Creator mixer", "LOCATION:https://lu.ma/abc123", "DESCRIPTION:Details at https://partiful.com/e/xyz.", "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n")

test("calendar: past small meetings count; declined, big, rooms, alarms and future don't", () => {
  const evs = parseIcs(ICS)
  assert.equal(evs.length, 5)
  assert.equal(evs[0].attendees.length, 2) // VALARM attendee ignored
  assert.equal(evs[0].attendees[0].name, "Shah, Priya")
  const met = calendarContacts(evs, { self: ["luke@x.com"], now: NOW })
  assert.deepEqual(met.map((c) => [c.emails[0], c.met_count]), [["priya@glow.co", 2]])
  assert.equal(met[0].last_met_at, "2026-11-20T15:00:00.000Z")
})

test("calendar: upcoming event links for 'want me to see who's going?'", () => {
  const up = upcomingEventLinks(parseIcs(ICS), NOW)
  assert.deepEqual(up.map((u) => u.url), ["https://lu.ma/abc123", "https://partiful.com/e/xyz"])
})

// ---------- Email ----------

test("mbox: only people the user wrote to; bulk senders and big threads dropped", () => {
  const mbox = [
    "From 1@xxx Mon Nov 30 2026", "From: Luke B <luke@x.com>", "To: Priya Shah <priya@glow.co>", "Date: Mon, 30 Nov 2026 10:00:00 +0000", "Subject: hi", "", "body",
    "From 2@xxx", "From: \"Shah, Priya\" <priya@glow.co>", "To: luke@x.com", "Date: Tue, 1 Dec 2026 10:00:00 +0000", "", "reply",
    "From 3@xxx", "From: News <news@brand.com>", "To: luke@x.com", "Date: Tue, 1 Dec 2026 10:00:00 +0000", "", "deal",
    "From 4@xxx", "From: Stranger <s@x.org>", "To: luke@x.com", "", "cold",
    "From 5@xxx", "From: =?UTF-8?B?UmVuw6llIFBhcms=?= <renee@p.com>", "To: luke@x.com", "", "x",
    "From 6@xxx", "From: luke@x.com", "To: renee@p.com,", " a@a.com, b@b.com, c@c.com, d@d.com, e@e.com", "", "too many",
  ]
  const c = parseMbox(mbox, ["luke@x.com"])
  assert.deepEqual(c.map((x) => [x.emails[0], x.email_count]), [["priya@glow.co", 2]])
  assert.equal(c[0].name, "Priya Shah")
  assert.equal(addresses("=?UTF-8?B?UmVuw6llIFBhcms=?= <renee@p.com>")[0].name, "Renée Park")
})

// ---------- Chat exports ----------

test("X archive: ids, mutuals and 1:1 DMs", () => {
  const files = memoryFiles({
    "data/account.js": 'window.YTD.account.part0 = [{"account":{"accountId":"1","username":"me"}}]',
    "data/following.js": 'window.YTD.following.part0 = [{"following":{"accountId":"2"}},{"following":{"accountId":"3"}}]',
    "data/follower.js": 'window.YTD.follower.part0 = [{"follower":{"accountId":"2"}}]',
    "data/direct-messages.js": 'window.YTD.direct_messages.part0 = [{"dmConversation":{"conversationId":"1-2","messages":[{"messageCreate":{"senderId":"2","recipientId":"1","createdAt":"2026-11-01T00:00:00.000Z"}},{"messageCreate":{"senderId":"1","recipientId":"2","createdAt":"2026-11-03T00:00:00.000Z"}}]}}]',
  })
  assert.deepEqual(detect(files), ["x"])
  const m = mergeContacts(parseXArchive(files))
  const two = m.find((x) => x.handles[0].handle === "id:2")!
  assert.ok(two.i_follow && two.follows_me)
  assert.equal(two.dm_count, 2)
})

test("TikTok: following, fans and chats by key name", () => {
  const files = memoryFiles({ "user_data_tiktok.json": JSON.stringify({
    "Your Activity": { Following: { Following: [{ Date: "2026-01-01 10:00:00", UserName: "bakerbee" }] }, Follower: { FansList: [{ Date: "2026-01-02 10:00:00", UserName: "BakerBee" }] } },
    "Direct Message": { "Direct Messages": { ChatHistory: { "Chat History with bakerbee:": [{ Date: "2026-11-01 10:00:00", From: "bakerbee", Content: "hi" }] } } },
  }) })
  const [b] = mergeContacts(parseTikTok(files))
  assert.ok(b.i_follow && b.follows_me)
  assert.equal(b.dm_count, 1)
})

test("Snapchat, Telegram, WhatsApp, Discord", () => {
  const snap = parseSnapchat(memoryFiles({
    "json/friends.json": JSON.stringify({ Friends: [{ Username: "jess.k", "Display Name": "Jess K", "Creation Timestamp": "2024-01-01 00:00:00 UTC" }] }),
    "json/chat_history.json": JSON.stringify({ "jess.k": [{ From: "jess.k", Created: "2026-11-01 00:00:00 UTC" }] }),
  }))
  assert.equal(mergeContacts(snap)[0].dm_count, 1)

  const tg = parseTelegram(memoryFiles({ "result.json": JSON.stringify({
    contacts: { list: [{ first_name: "Omar", last_name: "F", phone_number: "+1 416 555 0199" }] },
    chats: { list: [{ name: "Omar F", type: "personal_chat", messages: [{ type: "message", date: "2026-11-01T10:00:00" }, { type: "service" }] }, { name: "Group", type: "private_group", messages: [{ type: "message" }] }] },
  }) }))
  const [omar] = mergeContacts(tg)
  assert.deepEqual(omar.phones, ["+14165550199"])
  assert.equal(omar.dm_count, 1)

  const wa = parseWhatsAppChat("[11/20/26, 3:04:05 PM] Priya Shah: hi\n[11/21/26, 9:00:00 AM] Luke B: yo\nmultiline continuation\n", "WhatsApp Chat with Priya Shah.txt", "Luke B")
  assert.equal(wa[0].dm_count, 2)
  assert.equal(wa[0].last_dm_at, "2026-11-21T09:00:00.000Z")
  const wa2 = parseWhatsAppChat("20/11/2026, 15:04 - +1 416 555 0101: hi\n", "WhatsApp Chat with +1 416 555 0101.txt")
  assert.deepEqual(wa2[0].phones, ["+14165550101"])
  assert.equal(wa2[0].last_dm_at, "2026-11-20T15:04:00.000Z")

  const dc = parseDiscord(memoryFiles({
    "messages/index.json": JSON.stringify({ "11": "Direct Message with sam#0", "12": "general in Server" }),
    "messages/c11/channel.json": JSON.stringify({ id: "11", type: 1 }),
    "messages/c11/messages.json": JSON.stringify([{ Timestamp: "2026-11-01 10:00:00" }, { Timestamp: "2026-11-02 10:00:00" }]),
    "messages/c12/channel.json": JSON.stringify({ id: "12", type: 0 }),
  }))
  assert.deepEqual(dc.map((c) => [c.name, c.dm_count]), [["sam", 2]])
})

// ---------- Merge ----------

test("merge joins across sources by handle, email, phone, then full name", () => {
  const rows = [
    contact("ig_export", { name: "Priya Shah", handles: [{ platform: "instagram", handle: "priya.glow" }], dm_count: 3, last_dm_at: "2026-11-21T00:00:00.000Z", i_follow: true }),
    contact("contacts", { name: "Priya Shah", phones: ["+14165550101"], emails: ["priya@glow.co"], handles: [{ platform: "instagram", handle: "Priya.Glow" }] }),
    contact("calendar", { name: "Shah, Priya", emails: ["priya@glow.co"], met_count: 2, last_met_at: "2026-11-20T15:00:00.000Z" }),
    contact("linkedin", { name: "Priya Shah", handles: [{ platform: "linkedin", handle: "priyashah" }], org: "Glow" }),
  ]
  const m = mergeContacts(rows)
  assert.equal(m.length, 1)
  assert.deepEqual(m[0].sources, ["calendar", "contacts", "ig_export", "linkedin"])
  assert.equal(m[0].dm_count, 3)
  assert.equal(m[0].met_count, 2)
  assert.deepEqual(m[0].phones, ["+14165550101"])
  assert.equal(m[0].org, "Glow")
  assert.equal(m[0].merged_by_name, true) // LinkedIn joined on name only
})

test("merge keeps namesakes with different handles apart, and never merges one-word names", () => {
  const m = mergeContacts([
    contact("ig_export", { name: "Sam Lee", handles: [{ platform: "instagram", handle: "samlee" }] }),
    contact("ig_export", { name: "Sam Lee", handles: [{ platform: "instagram", handle: "sam.lee.art" }] }),
    contact("fb_export", { name: "Sam" }),
    contact("discord_export", { name: "Sam" }),
  ])
  assert.equal(m.length, 4)
})

test("merge drops the user themself", () => {
  const m = mergeContacts([contact("contacts", { name: "Me", emails: ["luke@x.com"] }), contact("contacts", { name: "Them", emails: ["t@x.com"] })], { emails: ["LUKE@x.com"] })
  assert.deepEqual(m.map((x) => x.name), ["Them"])
})

test("toNetwork writes the seed network's shape with stable ids", () => {
  const files = memoryFiles({ ...Object.fromEntries(igFiles.list().map((p) => [p, igFiles.read(p)])), "contacts.vcf": "BEGIN:VCARD\nFN:Priya Shah\nTEL:4165550101\nitem1.URL:instagram.com/priya.glow\nEND:VCARD\n" })
  const { kinds, contacts } = parseAll(files)
  assert.deepEqual(kinds, ["instagram", "contacts"])
  const net = toNetwork(mergeContacts(contacts), { id: "u1", name: "Luke" }, NOW)
  const priya = net.people.find((p) => p.name === "Priya Shah")!
  const conn = net.connections.find((c) => c.person_id === priya.id)!
  assert.equal(conn.phone, "+14165550101")
  assert.deepEqual(conn.sources, ["contacts", "ig_export"])
  assert.equal(priya.id, toNetwork(mergeContacts(contacts), { id: "u1" }, NOW).people.find((p) => p.name === "Priya Shah")!.id)
  assert.match(personId("x"), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.ok(net.handles.some((h) => h.url === "https://instagram.com/priya.glow"))
})
