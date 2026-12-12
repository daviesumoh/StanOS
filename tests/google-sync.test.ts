// Live Google sync with fake Composio and Google responses: "connect google" → links → sign-in →
// sync into the network → a proactive "who's going" text for an event on the calendar.
import assert from "node:assert/strict"
import { beforeEach, describe, it } from "node:test"
import { clearCache } from "@/lib/cache"
import seed from "@/fixtures/network.json"
import { createMemoryStore } from "@/lib/db/memory"
import { CONNECT_GOOGLE, runGoogleJob, startGoogleConnect, type GoogleJob } from "@/lib/sync/flow"
import { network } from "@/lib/tools/network-data"
process.env.STANOS_PAID_INGEST = "on" // these tests cover the paid connectors themselves

const now = new Date("2026-12-05T15:00:00Z")
const day = 86_400_000
const iso = (ms: number) => new Date(now.getTime() + ms).toISOString()

function fakeComposio(status = "ACTIVE") {
  const calls: string[] = []
  const reply = (data: unknown, code = 200) => ({ ok: code < 400, status: code, json: async () => data, text: async () => JSON.stringify(data) })
  const fetch = async (url: string, init?: { body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : {}
    calls.push(`${url.replace("https://backend.composio.dev/api/v3.1", "")} ${body.endpoint ?? body.toolkit ?? ""}`)
    if (url.endsWith("/tool_router/session")) return reply({ session_id: "s1" })
    if (url.includes("/link")) return reply({ redirect_url: `https://connect.example/${body.toolkit}`, connected_account_id: `ca_${body.toolkit}` })
    if (url.includes("/connected_accounts/")) return reply({ status })
    const q = Object.fromEntries((body.parameters ?? []).map((p: { name: string; value: string }) => [p.name, p.value]))
    const ep: string = body.endpoint
    const ok = (data: unknown) => reply({ status: 200, data })
    if (ep.endsWith("/profile")) return ok({ emailAddress: "Luke@Example.com" })
    if (ep.endsWith("/messages")) { assert.equal(q.q, "in:sent newer_than:1y"); return ok({ messages: [{ id: "m1" }, { id: "m2" }] }) }
    if (ep.endsWith("/messages/m1")) return ok({ payload: { headers: [{ name: "From", value: "Luke <luke@example.com>" }, { name: "To", value: "Priya Shah <priya@shah.example>" }, { name: "Date", value: "Tue, 1 Dec 2026 10:00:00 +0000" }, { name: "Subject", value: "never read" }] } })
    if (ep.endsWith("/messages/m2")) return ok({ payload: { headers: [{ name: "From", value: "luke@example.com" }, { name: "To", value: "a@x.co, b@x.co, c@x.co, d@x.co, e@x.co, f@x.co" }, { name: "Date", value: "Tue, 1 Dec 2026 11:00:00 +0000" }] } })
    if (ep.includes("people/me/connections")) return ok({ connections: [{ names: [{ displayName: "Sam Lee" }], emailAddresses: [{ value: "sam@lee.example" }], phoneNumbers: [{ value: "(416) 555-0199" }] }] })
    if (ep.includes("/calendars/primary/events")) return ok({ items: [
      { id: "e1", status: "confirmed", summary: "Coffee", start: { dateTime: iso(-3 * day) }, attendees: [{ email: "luke@example.com", self: true, responseStatus: "accepted" }, { email: "noor@x.example", displayName: "Noor Ali", responseStatus: "accepted" }] },
      { id: "e2", status: "confirmed", summary: "Glam Night", start: { dateTime: iso(day) }, description: "Tickets: https://lu.ma/glam", attendees: [] },
    ] })
    return reply({ error: "unexpected" }, 404)
  }
  return { calls, o: { apiKey: "test", fetch: fetch as never } }
}

const lumaPage = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialData: { data: {
  event: { api_id: "evt-g", name: "Glam Night" }, hosts: [], featured_guests: [{ api_id: "usr-j", name: "Jess Glam", instagram_handle: "glambyjess" }], guest_count: 30,
} } } } })}</script>`

describe("live Google sync", () => {
  beforeEach(() => clearCache())

  it("only plain commands trigger it", () => {
    for (const t of ["connect google", "sync my calendar", "please link my gmail", "Connect Google"]) assert.ok(CONNECT_GOOGLE.test(t), t)
    for (const t of ["connect me with someone at Google", "I want to meet the Google calendar PM", "who should I email"]) assert.ok(!CONNECT_GOOGLE.test(t), t)
  })

  it("connect → sign in → synced into the network → proactive event text", async () => {
    const store = createMemoryStore()
    const user = store.adoptUser({ phone: "+14165550100", personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
    store.createChat({ linqChatId: "c-alex", kind: "dm", userId: user.id })
    const { o } = fakeComposio()

    const reply = await startGoogleConnect(store, user, now, o)
    assert.match(reply, /https:\/\/connect\.example\/gmail/)
    assert.match(reply, /https:\/\/connect\.example\/googlecalendar/)
    const job = store.listDueJobs(iso(60_000)).find((j) => j.kind === "scrape")!
    assert.ok(job)

    const sent: string[] = []
    const send = async (_to: string, text: string) => { sent.push(text); return { messageId: `m${sent.length}`, chatId: "c" } }
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => ({ ok: true, status: 200, text: async () => lumaPage })) as unknown as typeof fetch
    try {
      await runGoogleJob(store, user, job.payload as GoogleJob, now, { send, group: send as never }, o)
    } finally {
      globalThis.fetch = realFetch
    }
    assert.equal(sent[0], "Google is synced: 1 person you've emailed, 1 contact, 1 person you've met. I'll keep it up to date.")
    assert.match(sent[1], /^You're going to Glam Night soon\. I can see 1 of 30 people going\. .*Ask Priya to introduce you to @glambyjess\? YES or NO, or PREVIEW to see the message first\./)

    const mine = network.connections.filter((c) => c.user_id === user.id) as Array<Record<string, unknown>>
    const by = (name: string) => mine.find((c) => network.people.find((p) => p.id === c.person_id)?.name === name)
    assert.equal(by("Priya Shah")?.email_count, 1) // the 6-recipient email is skipped
    assert.equal(by("Sam Lee")?.phone, "+14165550199")
    assert.equal(by("Noor Ali")?.met_count, 1)
    assert.deepEqual(store.listAccounts(user.id).map((a) => a.provider.split(":")[0]).sort(), ["gmail", "google_calendar"])
    // The next run is scheduled, and the event isn't announced twice.
    const next = store.listDueJobs(iso(31 * 60_000)).find((j) => j.kind === "scrape" && j.id !== job.id)!
    assert.deepEqual((next.payload as GoogleJob).google.told, ["https://lu.ma/glam"])
  })

  it("keeps waiting while the user hasn't signed in, then gives up once", async () => {
    const store = createMemoryStore()
    const user = store.adoptUser({ phone: "+14165550100", personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
    const { o } = fakeComposio("INITIATED")
    const sent: string[] = []
    const send = async (_to: string, text: string) => { sent.push(text); return { messageId: "m", chatId: "c" } }
    const job: GoogleJob = { google: { gmail: "ca_gmail", calendar: "ca_googlecalendar", waitUntil: iso(60_000) } }
    await runGoogleJob(store, user, job, now, { send, group: send as never }, o)
    assert.equal(sent.length, 0)
    assert.ok(store.listDueJobs(iso(30_000)).some((j) => j.kind === "scrape"))
    await runGoogleJob(store, user, job, new Date(now.getTime() + 2 * 60_000), { send, group: send as never }, o)
    assert.match(sent[0], /didn't get the Google connection/)
  })
})
