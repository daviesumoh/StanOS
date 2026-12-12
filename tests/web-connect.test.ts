// Connecting Gmail, Google Calendar, Outlook and Apple Calendar from the web app.
import assert from "node:assert/strict"
import { describe, it } from "node:test"
process.env.STANOS_PAID_INGEST = "on" // these tests cover the paid connectors themselves

process.env.COMPOSIO_API_KEY = "test"
delete process.env.STANOS_NETWORK
const realFetch = globalThis.fetch
globalThis.fetch = (async (url: string, init?: { body?: string }) => {
  const u = String(url)
  if (!u.includes("composio.dev")) return realFetch(url as never, init as never)
  const body = init?.body ? JSON.parse(init.body) as { toolkit?: string; callback_url?: string } : {}
  const json = u.endsWith("/tool_router/session") ? { session_id: "s" }
    : u.endsWith("/link") ? { redirect_url: `https://connect.example/${body.toolkit}?cb=${encodeURIComponent(body.callback_url ?? "")}`, connected_account_id: `ca_${body.toolkit}_${Math.random().toString(36).slice(2, 6)}` }
    : u.includes("/connected_accounts/") ? { status: "ACTIVE" } : {}
  return { ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) }
}) as typeof fetch

describe("web connect", () => {
  it("start → Composio with a callback on our site → complete: account saved, sync queued; two Gmails are two accounts", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { startComposioConnect, completeComposioConnect, connectedCounts } = await import("@/lib/account/composio-connect")
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550901" })
    for (let i = 0; i < 2; i++) {
      const s = await startComposioConnect(user.id, "gmail", "https://stanos.example")
      assert.match(decodeURIComponent(s.url), /cb=https:\/\/stanos\.example\/api\/accounts\/composio\/complete\?state=.+&toolkit=gmail/)
      assert.equal(await completeComposioConnect(store, s.state, "wrong-browser", new Date()), null, "another browser can't finish it")
      assert.equal(await completeComposioConnect(store, s.state, s.state, new Date()), "gmail")
    }
    const o = await startComposioConnect(user.id, "outlook", "https://stanos.example")
    assert.equal(await completeComposioConnect(store, o.state, o.state, new Date()), "outlook")
    assert.deepEqual(connectedCounts(store.listAccounts(user.id)), { gmail: 2, googlecalendar: 0, outlook: 1 })
    const jobs = store.listDueJobs(new Date(Date.now() + 60_000).toISOString()).map((j) => Object.keys(j.payload as object)[0])
    assert.deepEqual(jobs.sort(), ["google", "google", "outlook"])
  })

  it("Apple Calendar links: only known calendar hosts, over https", async () => {
    const { calendarLink } = await import("@/lib/account/ics-connect")
    assert.equal(calendarLink("webcal://p01-caldav.icloud.com/published/2/abc")?.toString(), "https://p01-caldav.icloud.com/published/2/abc")
    assert.ok(calendarLink("https://calendar.google.com/calendar/ical/x/basic.ics"))
    for (const bad of ["http://p01-caldav.icloud.com/x", "https://evil.com/cal.ics", "https://169.254.169.254/", "https://icloud.com.evil.com/x", "file:///etc/passwd"]) assert.equal(calendarLink(bad), null, bad)
  })

  it("Connections lists calendars and email, with Add another once connected", async () => {
    const { connectionRows } = await import("@/lib/account/connections")
    const user = { profile: { phone: "+14165550901", socials: { x: "", instagram: "", linkedin: "", tiktok: "" } } } as never
    const rows = connectionRows(user, [{ user_id: "u", provider: "gmail:ca_1", external_id: "ca_1", status: "active", connected_at: "" }] as never)
    const gmail = rows.find((r) => r.name === "Gmail")!
    assert.equal(gmail.group, "Calendars")
    assert.deepEqual(gmail.action, { kind: "post", label: "Add another", action: "/api/accounts/composio/connect", fields: { toolkit: "gmail" } })
    assert.deepEqual(rows.filter((r) => r.group === "Calendars").map((r) => r.name), ["Gmail", "Google Calendar", "Outlook", "Apple Calendar"])
  })
})

describe("web connect review fixes", () => {
  it("one Gmail stays one account after its first sync; an old disconnect is lifted; disconnect removes it", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { startComposioConnect, completeComposioConnect, connectedCounts } = await import("@/lib/account/composio-connect")
    const { cacheSet, cacheGet } = await import("@/lib/cache")
    const { disconnect } = await import("@/lib/onboarding/optin")
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550902" })
    cacheSet("sync-off", `${user.id}:google`, true, 60_000) // texted "disconnect google" before
    const s = await startComposioConnect(user.id, "gmail", "https://stanos.example")
    await completeComposioConnect(store, s.state, s.state, new Date())
    assert.equal(cacheGet("sync-off", `${user.id}:google`), undefined)
    const account = store.listAccounts(user.id)[0].external_id
    store.upsertAccount({ userId: user.id, provider: `gmail:${account}`, externalId: account }) // what runGoogleJob writes
    assert.equal(connectedCounts(store.listAccounts(user.id)).gmail, 1)
    assert.match(await disconnect(store, user, "disconnect google"), /Google is disconnected/)
    assert.equal(cacheGet("sync-off", `${user.id}:google`), true)
  })

  it("an Apple calendar's owner isn't their own contact", async () => {
    const { syncCalendarLink } = await import("@/lib/account/ics-connect")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { network } = await import("@/lib/tools/network-data")
    const ev = (i: number, who: string) => `BEGIN:VEVENT\nUID:${i}\nDTSTART:2026110${i}T150000Z\nSUMMARY:Coffee\nORGANIZER;CN=Me:mailto:me@icloud.com\nATTENDEE;CN=${who}:mailto:${who.toLowerCase()}@example.com\nATTENDEE;CN=Me:mailto:me@icloud.com\nEND:VEVENT`
    const ics = `BEGIN:VCALENDAR\n${[ev(1, "Ann"), ev(2, "Bo"), ev(3, "Cy")].join("\n")}\nEND:VCALENDAR`
    const store = createMemoryStore()
    const r = await syncCalendarLink(store, "u-ics", new URL("https://p01-caldav.icloud.com/published/2/x"), new Date("2026-12-06"), (async () => ({ ok: true, status: 200, text: async () => ics })) as unknown as typeof fetch)
    assert.equal(r.met, 3)
    const names = network.connections.filter((c) => c.user_id === "u-ics").map((c) => network.people.find((p) => p.id === c.person_id)?.name)
    assert.ok(!names.includes("Me"), `owner excluded: ${names}`)
  })
})

describe("Apple owner detection, boss case", () => {
  it("a boss who organizes all your 1:1s isn't hidden", async () => {
    const { syncCalendarLink } = await import("@/lib/account/ics-connect")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { network } = await import("@/lib/tools/network-data")
    const ev = (i: number) => `BEGIN:VEVENT\nUID:b${i}\nDTSTART:2026110${i}T150000Z\nSUMMARY:1:1\nORGANIZER;CN=Boss:mailto:boss@acme.com\nATTENDEE;CN=Boss:mailto:boss@acme.com\nATTENDEE;CN=Me:mailto:me@acme.com\nEND:VEVENT`
    const ics = `BEGIN:VCALENDAR\n${[1, 2, 3].map(ev).join("\n")}\nEND:VCALENDAR`
    await syncCalendarLink(createMemoryStore(), "u-boss", new URL("https://p01-caldav.icloud.com/published/2/b"), new Date("2026-12-06"), (async () => ({ ok: true, status: 200, text: async () => ics })) as unknown as typeof fetch, ["me@acme.com"])
    const names = network.connections.filter((c) => c.user_id === "u-boss").map((c) => network.people.find((p) => p.id === c.person_id)?.name)
    assert.ok(names.includes("Boss"), `boss kept: ${names}`)
    assert.ok(!names.includes("Me"))
  })
})
