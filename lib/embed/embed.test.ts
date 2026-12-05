import assert from "node:assert/strict"
import { test } from "node:test"
import { cached, cosine, hashEmbedder, textHash, type Embedder } from "./embedder.ts"
import { matchName, mergeCandidates, nameSimilarity } from "./match.ts"
import { keywordScore, keywordSearch, passes, personText, semanticSearch } from "./search.ts"

const people = [
  { id: "jess", name: "Jess", bio: "Toronto makeup creator. Tutorials and collabs.", city: "Toronto", followers: 45000, handles: [{ platform: "instagram", handle: "glambyjess" }] },
  { id: "omar", name: "Omar", bio: "Shoots creator campaigns.", city: "Toronto", followers: 60000, handles: [{ platform: "tiktok", handle: "omarframes" }] },
  { id: "eve", name: "Eve", bio: "Editorial makeup creator in New York.", city: "New York", followers: 90000, handles: [{ platform: "instagram", handle: "eve" }] },
]

test("hash embedder: unit length, deterministic, shared words score higher", async () => {
  const e = hashEmbedder()
  const [a, b, c, a2] = await e.embed(["makeup creator", "toronto makeup creator", "venture investor", "makeup creator"])
  assert.ok(Math.abs(cosine(a, a) - 1) < 1e-5)
  assert.deepEqual([...a], [...a2])
  assert.ok(cosine(a, b) > cosine(a, c))
})

test("cached embedder computes each text once", async () => {
  let calls = 0
  const inner: Embedder = { model: "x", dim: 2, async embed(t) { calls += t.length; return t.map(() => new Float32Array([1, 0])) } }
  const e = cached(inner)
  await e.embed(["a", "b", "a"])
  await e.embed(["b", "c"])
  assert.equal(calls, 3)
})

test("personText includes bio, handles and posts", () => {
  const t = personText({ ...people[0], posts: ["Soft glam for a wedding"] })
  assert.match(t, /makeup creator/)
  assert.match(t, /instagram @glambyjess/)
  assert.match(t, /Soft glam/)
})

test("filters: city, follower range, platform", () => {
  assert.equal(passes(people[0], { city: "toronto" }), true)
  assert.equal(passes(people[2], { city: "toronto" }), false)
  assert.equal(passes(people[0], { followers_max: 40000 }), false)
  assert.equal(passes(people[1], { platform: "instagram" }), false)
})

test("keyword score uses prefixes; keyword search needs every word", () => {
  assert.equal(keywordScore("tutorial", people[0]), 1)
  assert.equal(keywordScore("makeup investor", people[0]), 0.5)
  assert.deepEqual(keywordSearch("makeup creator", people).map((h) => h.id), ["jess", "eve"])
})

test("semantic search: ranks by similarity, keyword boost, filters first", async () => {
  // A fake embedder where "beauty" sits next to "makeup" and far from "campaigns".
  const axis = (t: string) => new Float32Array([/makeup|beauty/i.test(t) ? 1 : 0, /campaign|video/i.test(t) ? 1 : 0, 0.1])
  const fake: Embedder = { model: "fake", dim: 3, async embed(ts) { return ts.map((t) => { const v = axis(t); const n = Math.hypot(...v); return v.map((x) => x / n) }) } }
  const hits = await semanticSearch("beauty influencer", people, fake, { k: 3 })
  assert.equal(hits[0].semantic > hits[2].semantic, true)
  assert.notEqual(hits[2].id, "jess")
  const toronto = await semanticSearch("beauty", people, fake, { filters: { city: "Toronto" } })
  assert.deepEqual(toronto.map((h) => h.id).sort(), ["jess", "omar"])
  const boosted = await semanticSearch("editorial", people, fake, { k: 1 })
  assert.equal(boosted[0].id, "eve")
})

test("names: initials, case, accents, handles", () => {
  assert.equal(nameSimilarity("PRIYA SHAH", "Priya Shah"), 1)
  assert.equal(nameSimilarity("Priya S.", "Priya Shah"), 0.9)
  assert.equal(nameSimilarity("Zoë Kim", "Zoe Kim"), 1)
  assert.ok(nameSimilarity("Sam Lee", "Samantha Leigh") > nameSimilarity("Sam Lee", "Noor Ali"))
  const known = [{ id: "1", name: "Priya Shah" }, { id: "2", name: "Priyanka Patel" }, { id: "3", name: "Jess", handles: [{ handle: "glambyjess" }] }]
  assert.equal(matchName("Priya S.", known)[0].id, "1")
  assert.equal(matchName("@GlamByJess", known)[0].id, "3")
  assert.deepEqual(matchName("Noor", known), [])
})

test("merge candidates need similar names and similar profiles", async () => {
  const e = hashEmbedder()
  const ps = [
    { id: "a", name: "Sam Lee", bio: "Runs launch parties in Toronto", city: "Toronto" },
    { id: "b", name: "Sam Lee", bio: "Runs launch parties in Toronto every month", city: "Toronto" },
    { id: "c", name: "Sam Lee", bio: "Dentist in Calgary", city: "Calgary" },
  ]
  const c = await mergeCandidates(ps, e, { minText: 0.6 })
  assert.deepEqual(c.map((x) => [x.a, x.b]), [["a", "b"]])
})

test("textHash is stable", () => {
  assert.equal(textHash("x"), textHash("x"))
  assert.notEqual(textHash("x"), textHash("y"))
})
