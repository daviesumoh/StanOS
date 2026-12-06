// Connecting Gmail, Google Calendar, Outlook and Apple Calendar from the web app.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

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
    assert.equal(gmail.action, "Add another")
    assert.deepEqual(gmail.post, { action: "/api/accounts/composio/connect", fields: { toolkit: "gmail" } })
    assert.deepEqual(rows.filter((r) => r.group === "Calendars").map((r) => r.name), ["Gmail", "Google Calendar", "Outlook", "Apple Calendar"])
  })
})
