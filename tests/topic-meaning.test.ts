// "Who have I talked to about X?" by meaning over the sender's own texting topics (live my_network
// with the local embedding model). Skips if the model can't load (offline CI).
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165553001", "+14165553002", "+14165553003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK

const TIES = [
  { id: "p-tm-jo", name: "Jo Park", topics: ["hackathon planning", "pickup basketball"], label: "close friend" },
  { id: "p-tm-sam", name: "Sam Field", topics: ["seed round", "pitch deck feedback"], label: "founder friend" },
  { id: "p-tm-ana", name: "Ana Ruiz", topics: ["NBA trade deadline", "fantasy hockey"], label: null },
  { id: "p-tm-kim", name: "Kim Lee", topics: ["apartment hunting", "rent"], label: "roommate" },
  { id: "p-tm-raj", name: "Raj Patel", topics: ["makeup looks", "brand shoot"], label: null },
  // No topics: found only through the bio.
  { id: "p-tm-gv", name: "Gia Venn", topics: [] as string[], label: "work", bio: "Partner at Golden Ventures, early-stage investor" },
]

async function setup() {
  const { network, addPerson, addConnection } = await import("@/lib/tools/network-data")
  const luke = network.users.find((u) => u.phone === LUKE)!
  for (const t of TIES) {
    addPerson({ id: t.id, name: t.name, bio: "bio" in t ? t.bio : null, city: null, followers: null, org: null, role: null, refreshed_at: null } as never, [])
    addConnection({ user_id: luke.id, person_id: t.id, source: "imessage", dm_count: 50, last_dm_at: "2026-12-01T10:00:00Z", topics: t.topics, label: t.label })
  }
  return { luke, rohan: network.users.find((u) => u.phone === ROHAN)! }
}

describe("my_network by meaning", async () => {
  const { localEmbedder } = await import("@/lib/embed/embedder")
  const embedder = localEmbedder()
  let ok = true
  try { await embedder.embed(["warm up"]) } catch { ok = false }

  it("finds ties whose topics mean the query, after exact matches, and only the sender's", { skip: !ok && "embedding model unavailable" }, async () => {
    const { luke, rohan } = await setup()
    const { myNetworkByMeaning } = await import("@/lib/tools/live")
    const { callStub } = await import("@/lib/tools/stubs")
    const ctx = { userId: luke.id, now: new Date() }
    const names = async (about: string) => (await myNetworkByMeaning(ctx, { about }, embedder)).people.map((p) => p.name)
    const keyword = async (about: string) => ((await callStub("my_network", ctx, { about })) as { people: { name: string | null }[] }).people.map((p) => p.name)

    // Keyword search needs the words; meaning doesn't.
    assert.deepEqual(await keyword("sports"), [])
    assert.deepEqual((await names("sports")).slice(0, 2).sort(), ["Ana Ruiz", "Jo Park"], "fantasy hockey, pickup basketball ≈ sports")
    assert.deepEqual(await keyword("housing"), [])
    assert.equal((await names("housing"))[0], "Kim Lee", "rent ≈ housing")
    assert.equal((await names("beauty"))[0], "Raj Patel", "makeup looks ≈ beauty")
    // A bio counts, at its own cutoff.
    assert.deepEqual(await keyword("venture capital investor"), [])
    assert.ok((await names("venture capital investor")).includes("Gia Venn"), "early-stage investor ≈ venture capital investor")
    // Labels don't match by meaning: "roommate"/"close friend" would sit near everything.
    assert.deepEqual(await names("music"), [])
    // An exact hit still comes first.
    assert.equal((await names("hackathon"))[0], "Jo Park")
    // Another user never sees Luke's topics.
    assert.deepEqual((await myNetworkByMeaning({ userId: rohan.id, now: new Date() }, { about: "sports" }, embedder)).people.map((p) => p.name).filter((n) => TIES.some((t) => t.name === n)), [])
  })
})
