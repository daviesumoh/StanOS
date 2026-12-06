// Search and find_paths must not hit the store once per person: on Postgres every store call is
// a round trip. A counting proxy around the store measures it.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

process.env.STANOS_PERSIST = "0"
delete process.env.STANOS_STORE
delete process.env.STANOS_NETWORK

import seed from "@/fixtures/network.json"
import { createMemoryStore, type LiveStore } from "@/lib/db/memory"
import { hashEmbedder } from "@/lib/embed/embedder.ts"
import { reach, resetReach } from "@/lib/policy/reach"
import { runTool } from "@/lib/tools/live"
import { findPathsTool } from "@/lib/tools/network"
import { addConnection, addPerson, type NetHandle, type NetPerson } from "@/lib/tools/network-data"

function counting(store: LiveStore) {
  const calls: Record<string, number> = {}
  const proxy = new Proxy(store, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver)
      if (typeof v !== "function") return v
      return (...args: unknown[]) => { calls[String(prop)] = (calls[String(prop)] ?? 0) + 1; return v.apply(target, args) }
    },
  })
  const total = () => Object.values(calls).reduce((a, b) => a + b, 0)
  return { proxy, calls, total }
}

const ctx = { userId: seed.demo_user_id, now: new Date("2026-12-05T12:00:00Z") }
const person = (id: string, name: string, bio: string) =>
  ({ id, name, bio, city: null, followers: null, org: null, role: null, refreshed_at: null }) as unknown as NetPerson

describe("search_people store calls and reach", () => {
  it("reads reach once per search and leaves out people who aren't searchable", async () => {
    // Nobody's tie and no public account: not searchable. Same bio with an Instagram: searchable.
    addPerson(person("p-perf-hidden", "Hidden Zymurgist", "zymurgist brewing kombucha"), [])
    addPerson(person("p-perf-public", "Public Zymurgist", "zymurgist brewing kombucha"),
      [{ platform: "instagram", handle: "publiczymurgist", person_id: "p-perf-public", url: null } as unknown as NetHandle])
    const { proxy, total } = counting(createMemoryStore())
    ;(globalThis as { __stanosStore?: unknown }).__stanosStore = proxy
    resetReach()
    const out = await runTool(proxy, ctx, "search_people", { query: "zymurgist brewing kombucha" }, { embedder: hashEmbedder() })
    const ids = out.people.map((p) => p.id)
    console.log(`[search-perf] search_people store calls: ${total()}`)
    assert.ok(ids.includes("p-perf-public"), "a public stranger is searchable")
    assert.ok(!ids.includes("p-perf-hidden"), "a private stranger is not")
    assert.ok(total() <= 10, `search_people made ${total()} store calls`)
  })
})

describe("find_paths store calls", () => {
  it("looks users up in memory, not once per tie", async () => {
    const { proxy, calls, total } = counting(createMemoryStore())
    ;(globalThis as { __stanosStore?: unknown }).__stanosStore = proxy
    resetReach()
    const target = seed.people.find((p) => !seed.users.some((u) => u.person_id === p.id) && !seed.connections.some((c) => c.user_id === seed.demo_user_id && c.person_id === p.id))!.id
    await findPathsTool(proxy, ctx, [target])
    const first = calls.findUserByPersonId ?? 0
    console.log(`[search-perf] find_paths store calls: ${total()} (findUserByPersonId ${first})`)
    // A second call within a minute reuses the misses.
    await findPathsTool(proxy, ctx, [target])
    assert.equal(calls.findUserByPersonId ?? 0, first, "store fallback misses are cached")
    assert.ok(first <= 2, `findUserByPersonId called ${first} times`)
  })

  it("still finds, through the store, a user who joined without addUser and has ties", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550199" }) // in the store, not network.users
    addPerson(person(user.person_id, "New Joiner", ""), [])
    addPerson(person("p-perf-joiner-friend", "Joiner Friend", ""), [])
    addConnection({ user_id: seed.demo_user_id, person_id: user.person_id, source: "contacts" })
    addConnection({ user_id: user.id, person_id: "p-perf-joiner-friend", source: "contacts" })
    resetReach()
    const { map } = await reach(seed.demo_user_id, store)
    assert.equal(map.get("p-perf-joiner-friend"), 2)
  })
})

describe("embedding warm-up and model cache", () => {
  it("embeds every person text and tie piece through the given embedder", async () => {
    const { warmEmbeddings, warmTexts } = await import("@/lib/embed/warm")
    const { cached } = await import("@/lib/embed/embedder.ts")
    let n = 0
    const inner = hashEmbedder()
    const counted = { ...inner, embed: async (t: string[]) => { n += t.length; return inner.embed(t) } }
    const e = cached(counted)
    const texts = warmTexts()
    assert.ok(texts.length >= seed.people.length)
    assert.equal(await warmEmbeddings(e), texts.length)
    const before = n
    await e.embed(texts.slice(0, 5)) // cached now
    assert.equal(n, before)
  })

  it("keeps model weights on the data volume", async () => {
    const { modelCacheDir } = await import("@/lib/embed/embedder.ts")
    assert.equal(modelCacheDir({ STANOS_MODEL_CACHE: "/m", STANOS_DATA_DIR: "/data" }), "/m")
    assert.equal(modelCacheDir({ STANOS_DATA_DIR: "/data" }), "/data/models")
    assert.match(modelCacheDir({}), /\.cache\/stanos-models$/)
  })
})

describe("review fixes", () => {
  it("cached() shares in-flight embeds and forgets failures", async () => {
    const { cached } = await import("@/lib/embed/embedder.ts")
    const inner = hashEmbedder()
    let calls = 0, fail = true
    const e = cached({ ...inner, embed: async (t: string[]) => { calls += t.length; await new Promise((r) => setTimeout(r, 5)); return inner.embed(t) } })
    await Promise.all([e.embed(["a b", "c d"]), e.embed(["a b", "c d"]), e.embed(["c d"])])
    assert.equal(calls, 2, "each text embedded once across concurrent callers")
    const flaky = cached({ ...inner, embed: async (t: string[]) => { if (fail) { fail = false; throw new Error("model down") } return inner.embed(t) } })
    await assert.rejects(flaky.embed(["x y"]))
    assert.equal((await flaky.embed(["x y"])).length, 1, "retried after a failure")
  })

  it("boot warm-up is off unless STANOS_EMBED_WARMUP=1", async () => {
    const { warmupEnabled } = await import("@/lib/embed/warm")
    assert.equal(warmupEnabled({}), false)
    assert.equal(warmupEnabled({ STANOS_EMBED_WARMUP: "1" }), true)
  })

  it("falls back to keyword search when nothing is close enough by meaning", async () => {
    addPerson(person("p-perf-kw", "Keyword Quokka", "quokkaologist"),
      [{ platform: "instagram", handle: "kwquokka", person_id: "p-perf-kw", url: null } as unknown as NetHandle])
    ;(globalThis as { __stanosStore?: unknown }).__stanosStore = createMemoryStore()
    resetReach()
    // Every text orthogonal to the query: semantic 0, keyword boost alone (0.3) is under SEARCH_MIN.
    let n = 0
    const orthogonal = { model: "orth", dim: 4096, embed: async (t: string[]) => t.map(() => { const v = new Float32Array(4096); v[n++ % 4096] = 1; return v }) }
    const out = await runTool(createMemoryStore(), ctx, "search_people", { query: "quokkaologist" }, { embedder: orthogonal })
    assert.ok(out.people.some((p) => p.id === "p-perf-kw"))
  })

  it("a user only the store knows doesn't find themselves", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550177" })
    addPerson(person(user.person_id, "Selfie Wombat", "wombatologist"),
      [{ platform: "instagram", handle: "selfiewombat", person_id: user.person_id, url: null } as unknown as NetHandle])
    ;(globalThis as { __stanosStore?: unknown }).__stanosStore = store
    resetReach()
    const me = { userId: user.id, now: ctx.now }
    const semantic = await runTool(store, me, "search_people", { query: "wombatologist" }, { embedder: hashEmbedder() })
    assert.ok(!semantic.people.some((p) => p.id === user.person_id))
  })
})
