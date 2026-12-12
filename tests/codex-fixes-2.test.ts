// Regression tests for the Codex review of #37, #38 and #39.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeEach, describe, it } from "node:test"
import seed from "@/fixtures/network.json"
import { clearCache } from "@/lib/cache"
import { createMemoryStore } from "@/lib/db/memory"
import { proxyGet } from "@/lib/sync/composio"
import { runGoogleJob, type GoogleJob } from "@/lib/sync/flow"
import { syncGoogle } from "@/lib/sync/google"
import { runTool } from "@/lib/tools/live"
import { addConnection, addPerson, network, type NetHandle, type NetPerson } from "@/lib/tools/network-data"
import { resetScrapes } from "@/lib/tools/scrape"
process.env.STANOS_PAID_INGEST = "on" // these tests cover the paid connectors themselves

const ctx = { userId: seed.demo_user_id, now: new Date("2026-12-05T12:00:00Z") }
beforeEach(() => { clearCache(); resetScrapes() })

const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data), headers: { get: () => null } })

describe("Codex on #38", () => {
  it("proxy query parameters use `type`, as the REST API expects", async () => {
    let sent: { parameters?: { name: string; value: string; type?: string; in?: string }[] } = {}
    const fetch = async (_url: string, init?: { body?: string }) => { sent = JSON.parse(init!.body!); return json({ status: 200, data: {} }) }
    await proxyGet("u", "ca", "https://gmail.googleapis.com/gmail/v1/users/me/messages", { q: "in:sent" }, { apiKey: "k", fetch: fetch as never })
    assert.deepEqual(sent.parameters, [{ name: "q", value: "in:sent", type: "query" }])
  })

  it("a synced contact isn't merged into a different person who only shares the name", async () => {
    addPerson({ id: "p-other-sam", name: "Sam Lee" } as unknown as NetPerson, [])
    const fetch = async (_url: string, init?: { body?: string }) => {
      const b = JSON.parse(init!.body!)
      if (String(b.endpoint).includes("people/me/connections")) return json({ status: 200, data: { connections: [{ names: [{ displayName: "Sam Lee" }], emailAddresses: [{ value: "sam2@else.example" }] }] } })
      if (String(b.endpoint).endsWith("/profile")) return json({ status: 200, data: { emailAddress: "me@x.example" } })
      return json({ status: 200, data: {} })
    }
    await syncGoogle("u-sync", { gmail: "ca" }, new Date(), { apiKey: "k", fetch: fetch as never })
    const mine = network.connections.filter((c) => c.user_id === "u-sync")
    assert.equal(mine.length, 1)
    assert.notEqual(mine[0].person_id, "p-other-sam")
  })

  const store = () => {
    const s = createMemoryStore()
    const user = s.adoptUser({ phone: "+14165550100", personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
    return { s, user }
  }
  const status = (st: string) => async (url: string) => (url.includes("/connected_accounts/") ? json({ status: st }) : json({ status: 200, data: {} }))

  it("an established sync rides out a Composio outage", async () => {
    const { s, user } = store()
    const sent: string[] = []
    const send = async (_t: string, text: string) => { sent.push(text); return { messageId: "m", chatId: "c" } }
    const job: GoogleJob = { google: { gmail: "ca1", calendar: "ca2", synced: true, waitUntil: "2000-01-01T00:00:00Z" } }
    const fetch = async () => { throw new Error("composio down") }
    await runGoogleJob(s, user, job, new Date(), { send, group: send as never }, { apiKey: "k", fetch: fetch as never })
    assert.equal(sent.length, 0)
    assert.ok(s.listDueJobs(new Date(Date.now() + 31 * 60_000).toISOString()).some((j) => (j.payload as GoogleJob).google?.synced))
  })

  it("a failed text doesn't stop the next sync", async () => {
    const { s, user } = store()
    const send = async () => { throw new Error("linq down") }
    await runGoogleJob(s, user, { google: { gmail: "ca1" } }, new Date(), { send, group: send as never }, { apiKey: "k", fetch: status("ACTIVE") as never })
    assert.ok(s.listDueJobs(new Date(Date.now() + 31 * 60_000).toISOString()).some((j) => j.kind === "scrape"))
  })
})

describe("Codex on #37", () => {
  const T = "00000000-0000-4000-8000-000000000067" // Omar (instagram: omarframes)
  it("a friend who joins after the target's scrape still becomes a path, without paying again", async () => {
    let runs = 0
    const fetch = async () => { runs++; return json([{ username: "late.friend", full_name: "" }]) }
    const apify = { token: "t", fetch: fetch as never }
    const first = await runTool(createMemoryStore(), ctx, "find_paths", { target_ids: [T] }, { apify, scrapeWaitMs: 2_000 })
    assert.equal(first.intros.length, 0)
    // late.friend joins the user's network afterwards (a sign-up scrape, say), with no name.
    addPerson({ id: "p-late", name: "late.friend" } as unknown as NetPerson, [{ platform: "instagram", handle: "late.friend", person_id: "p-late", url: null } as unknown as NetHandle])
    addConnection({ user_id: seed.demo_user_id, person_id: "p-late", source: "ig_scrape", i_follow: true })
    const second = await runTool(createMemoryStore(), ctx, "find_paths", { target_ids: [T] }, { apify, scrapeWaitMs: 2_000 })
    assert.equal(second.intros[0]?.friend_id, "p-late")
    assert.equal(runs, 1)
  })

  it("a slow scrape's proposal is filed under the request that asked for it", async () => {
    const s = createMemoryStore()
    s.adoptUser({ phone: "+14165550100", personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
    const asked = s.insertRequest({ userId: seed.demo_user_id, text: "meet @niaglows" })
    const fetch = async () => { await new Promise((r) => setTimeout(r, 80)); return json([{ username: "priyashah", full_name: "Priya" }]) }
    await runTool(s, ctx, "find_paths", { target_ids: ["00000000-0000-4000-8000-000000000065"] }, { apify: { token: "t", fetch: fetch as never }, scrapeWaitMs: 5 })
    s.updateRequest(asked.id, { status: "done" })
    s.insertRequest({ userId: seed.demo_user_id, text: "a sponsor at Vercel" }) // the user moved on
    await new Promise((r) => setTimeout(r, 250))
    const intro = s.listIntros().find((i) => i.target_id === "00000000-0000-4000-8000-000000000065")
    assert.equal(intro?.request_id, asked.id)
  })
})

describe("Codex on #39", () => {
  it("pending writes are flushed when the server gets SIGTERM", () => {
    const dir = mkdtempSync(join(tmpdir(), "stanos-flush-"))
    try {
      const lib = process.cwd()
      try {
        execFileSync("npx", ["tsx", "-e", `
          const c = require("${lib}/lib/cache.ts"); const n = require("${lib}/lib/tools/network-data.ts")
          c.cacheSet("t", "k", 42, null)
          n.addFollow("p-a", "p-b", "instagram")
          process.kill(process.pid, "SIGTERM")
          setTimeout(() => {}, 5000)
        `], { env: { ...process.env, NODE_TEST_CONTEXT: "", npm_lifecycle_event: "", STANOS_PERSIST: "1", STANOS_DATA_DIR: dir }, stdio: "ignore" })
      } catch { /* exits 143 */ }
      assert.ok(existsSync(join(dir, "cache.json")))
      assert.match(readFileSync(join(dir, "network-overlay.json"), "utf8"), /p-a/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
