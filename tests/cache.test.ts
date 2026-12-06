// The cache and the saved network writes, in a temp directory with persistence on.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it, mock } from "node:test"
import { cacheGet, cacheSet, clearCache, remember } from "@/lib/cache"

const dir = mkdtempSync(join(tmpdir(), "stanos-cache-"))
after(() => rmSync(dir, { recursive: true, force: true }))

describe("cache", () => {
  it("expires entries and shares one run between concurrent callers", async () => {
    clearCache()
    // A frozen clock: on a busy test run more than 10 real ms can pass between two lines.
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T12:00:00Z") })
    try {
      cacheSet("t", "a", 1, 10)
      mock.timers.tick(9)
      assert.equal(cacheGet("t", "a"), 1)
      mock.timers.tick(1)
      assert.equal(cacheGet("t", "a"), undefined)
    } finally {
      mock.timers.reset()
    }
    let runs = 0
    const fn = async () => { runs++; await new Promise((r) => setTimeout(r, 10)); return "v" }
    const [x, y] = await Promise.all([remember("t", "b", null, fn), remember("t", "b", null, fn)])
    assert.deepEqual([x, y, runs], ["v", "v", 1])
    assert.equal(await remember("t", "b", null, fn), "v")
    assert.equal(runs, 1)
  })

  it("a key set to null is gone at once, as it is from Postgres after a restart, so remember runs again", async () => {
    clearCache()
    cacheSet("t", "cleared", "v", null)
    cacheSet("t", "cleared", null, 60_000)
    assert.equal(cacheGet("t", "cleared"), undefined)
    assert.equal(await remember("t", "cleared", null, async () => "fresh"), "fresh")
  })

  it("survives a restart: cache entries and network writes are saved to disk and replayed", () => {
    // Two separate processes with persistence on, sharing one data/ directory.
    const script = (body: string) => execFileSync("npx", ["tsx", "-e", body], {
      env: { ...process.env, NODE_TEST_CONTEXT: "", npm_lifecycle_event: "", STANOS_PERSIST: "1", STANOS_DATA_DIR: dir },
      encoding: "utf8",
    })
    const lib = process.cwd()
    script(`
      const c = require("${lib}/lib/cache.ts"); const n = require("${lib}/lib/tools/network-data.ts")
      c.cacheSet("apify:following", "instagram:x:500", { following: [1, 2] }, 3600000)
      n.addPerson({ id: "p-new", name: "New Person" }, [{ platform: "instagram", handle: "new.person", person_id: "p-new", url: null }])
      n.addConnection({ user_id: "u1", person_id: "p-new", source: "test", i_follow: true })
      n.addConnection({ user_id: "u1", person_id: "p-new", source: "test", i_follow: true })
      n.addFollow("p-a", "p-new", "instagram")
      n.addPerson({ id: "p-new", name: "New Person" }, [{ platform: "email", handle: "new@example.com", person_id: "p-new", url: null }], "u1")
      setTimeout(() => {}, 1500)
    `)
    const ops = JSON.parse(readFileSync(join(dir, "network-overlay.json"), "utf8"))
    assert.equal(ops.length, 4) // the repeated connection is logged once
    const out = script(`
      const c = require("${lib}/lib/cache.ts"); const n = require("${lib}/lib/tools/network-data.ts")
      console.log(JSON.stringify({
        cached: c.cacheGet("apify:following", "instagram:x:500"),
        person: n.personByHandle("instagram", "new.person")?.name,
        conn: n.network.connections.some((x) => x.user_id === "u1" && x.person_id === "p-new" && x.i_follow),
        follow: n.network.follows.some((f) => f.follower_id === "p-a" && f.followed_id === "p-new"),
        emailIsU1s: n.ownsPrivateHandle("u1", { platform: "email", handle: "new@example.com", person_id: "p-new" }),
      }))
    `)
    assert.deepEqual(JSON.parse(out.trim().split("\n").at(-1)!), { cached: { following: [1, 2] }, person: "New Person", conn: true, follow: true, emailIsU1s: true })
  })
})
