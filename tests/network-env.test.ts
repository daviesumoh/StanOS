// STANOS_NETWORK: the tools run on files from `npm run ingest`, merged. Runs in its own process
// (node --test isolates files), so the env var is set before the network loads.
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it } from "node:test"

const dir = mkdtempSync(join(tmpdir(), "stanos-net-"))
after(() => rmSync(dir, { recursive: true, force: true }))
const file = (name: string, body: unknown) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(body)); return p }

const person = (id: string, name: string) => ({ id, name, bio: null, city: "Toronto", followers: null, org: null, role: null, refreshed_at: "2026-12-05T00:00:00Z" })
const conn = (user_id: string, person_id: string, x: Record<string, unknown> = {}) => ({
  user_id, person_id, i_follow: true, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0, phone: null, sources: ["ig_export"], updated_at: "2026-12-05T00:00:00Z", ...x,
})
process.env.STANOS_NETWORK = [
  file("luke.json", {
    demo_user_id: "u-luke",
    users: [{ id: "u-luke", person_id: "p-luke", phone: "+14165550001", name: "Luke" }],
    people: [person("p-luke", "Luke"), person("p-r", "Rohan G")],
    handles: [{ platform: "instagram", handle: "rohan.g", person_id: "p-r", url: null }],
    follows: [],
    connections: [conn("u-luke", "p-r", { follows_me: true, dm_count: 4, last_dm_at: "2026-12-01T00:00:00Z" })],
  }),
  file("rohan.json", {
    demo_user_id: "u-rohan",
    users: [{ id: "u-rohan", person_id: "p-rohan", phone: "+14165550002", name: "Rohan" }],
    people: [person("p-rohan", "Rohan"), person("p-tara", "Tara Makes")],
    handles: [{ platform: "instagram", handle: "rohan.g", person_id: "p-rohan", url: null }, { platform: "instagram", handle: "tara.makes", person_id: "p-tara", url: null }],
    follows: [],
    connections: [conn("u-rohan", "p-tara", { follows_me: true })],
  }),
].join(",")

describe("tools on merged real networks", () => {
  it("finds Luke → Rohan → Tara, which neither file has alone", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { runTool } = await import("@/lib/tools/live")
    const ctx = { userId: "u-luke", now: new Date("2026-12-05T12:00:00Z") }
    const found = await runTool(createMemoryStore(), ctx, "lookup_person", { handle: "@tara.makes" })
    assert.equal(found.people[0]?.name, "Tara Makes")
    const paths = await runTool(createMemoryStore(), ctx, "find_paths", { target_ids: [found.people[0].id] })
    assert.equal(paths.intros.length, 1)
    assert.match(paths.intros[0].reason, /Rohan/)
    const mine = await runTool(createMemoryStore(), ctx, "my_network", {})
    assert.deepEqual(mine.people.map((p) => p.name), ["Rohan G"])
  })
})
