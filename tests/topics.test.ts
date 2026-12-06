// Texting ties with private topic tags, imported for one user; my_network finds them by topic.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165552001", "+14165552002", "+14165552003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
process.env.STANOS_ADMIN_KEY = "admin-test"
delete process.env.STANOS_NETWORK

describe("admin ties import", () => {
  it("needs the key", async () => {
    const { POST } = await import("@/app/api/admin/ties/route")
    const r = await POST(new Request("http://x/api/admin/ties", { method: "POST", body: JSON.stringify({ owner: LUKE }) }))
    assert.equal(r.status, 403)
  })

  it("saves contacts and texting ties to that user only; my_network finds them by topic", async () => {
    const { POST } = await import("@/app/api/admin/ties/route")
    const { callStub } = await import("@/lib/tools/stubs")
    const { network } = await import("@/lib/tools/network-data")
    const vcf = "BEGIN:VCARD\nFN:Jo Park\nTEL:+1 647 555 0123\nEND:VCARD\nBEGIN:VCARD\nFN:Me\nTEL:" + LUKE + "\nEND:VCARD"
    const ties = [
      { name: "Jo Park", phones: ["+16475550123"], count: 340, last_at: "2026-12-04T10:00:00Z", topics: ["hockey analytics", "Big Data Cup"], label: "close friend" },
      { name: "Sam Field", phones: ["+16475550999"], count: 40, last_at: "2026-11-01T10:00:00Z", topics: ["hackathons"], label: "school" },
    ]
    const r = await POST(new Request("http://x/api/admin/ties", { method: "POST", headers: { "x-admin-key": "admin-test" }, body: JSON.stringify({ owner: LUKE, vcf, ties }) }))
    assert.deepEqual(await r.json(), { ok: true, user: network.users.find((u) => u.phone === LUKE)!.id.slice(0, 8), contacts: 1, ties: 2 })
    const luke = network.users.find((u) => u.phone === LUKE)!
    const out = callStub("my_network", { userId: luke.id, now: new Date() }, { about: "hockey" }) as unknown as { people: { name: string; tie?: { topics?: string[]; label?: string | null; dm_count?: number } }[] }
    assert.deepEqual(out.people.map((p) => p.name), ["Jo Park"])
    assert.deepEqual(out.people[0].tie?.topics, ["hockey analytics", "Big Data Cup"])
    assert.equal(out.people[0].tie?.label, "close friend")
    assert.equal(out.people[0].tie?.dm_count, 340)
    // Jo is one person: the contact card and the texting tie matched by phone.
    assert.equal(network.connections.filter((c) => c.user_id === luke.id && network.people.find((p) => p.id === c.person_id)?.name === "Jo Park").length, 1)
    // Nobody else sees Luke's topics.
    const rohan = network.users.find((u) => u.phone === ROHAN)!
    const theirs = callStub("my_network", { userId: rohan.id, now: new Date() }, { about: "Big Data Cup" }) as unknown as { people: unknown[] }
    assert.equal(theirs.people.length, 0)
  })
})
