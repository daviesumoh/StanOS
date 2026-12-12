// Phone contacts by contact card, and X mutuals from following + followers.
import assert from "node:assert/strict"
import { describe, it } from "node:test"
process.env.STANOS_PAID_INGEST = "on" // these tests cover the paid connectors themselves

delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY

const VCF = `BEGIN:VCARD
VERSION:3.0
FN:Maya Chen
TEL;type=CELL:(416) 555-0199
EMAIL:maya@example.com
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:Me Myself
TEL:+14165550100
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:Jo Park
TEL:+1 647 555 0123
END:VCARD`

describe("contacts by contact card", () => {
  it("parses a shared .vcf into ties, skipping your own card", async () => {
    const { importContactFiles } = await import("@/lib/onboarding/contacts")
    const { network } = await import("@/lib/tools/network-data")
    const user = { id: "u-contacts", phone: "+14165550100" }
    const reply = await importContactFiles(user, [{ url: "https://cdn.example/x.vcf", mimeType: "text/vcard" }], async () => VCF)
    assert.match(reply ?? "", /^Saved 2 contacts/)
    const mine = network.connections.filter((c) => c.user_id === user.id)
    assert.equal(mine.length, 2)
    assert.ok(mine.every((c) => (c.sources as string[]).includes("phone_contacts") && c.phone))
  })

  it("ignores messages without a contact card", async () => {
    const { importContactFiles } = await import("@/lib/onboarding/contacts")
    assert.equal(await importContactFiles({ id: "u", phone: "+1" }, [{ url: "https://cdn.example/a.pdf", mimeType: "application/pdf" }], async () => ""), null)
  })

  it("reads non-image media from the webhook as files", async () => {
    const { parseInbound } = await import("@/lib/linq/parse")
    const r = parseInbound({ event_type: "message.received", event_id: "e", data: { id: "m", chat: { id: "c" }, sender_handle: { handle: "+1" }, parts: [{ type: "media", url: "https://cdn.example/card", mime_type: "text/x-vcard" }, { type: "media", url: "https://cdn.example/p.jpg", mime_type: "image/jpeg" }] } })
    assert.equal(r.kind, "message")
    if (r.kind !== "message") return
    assert.deepEqual(r.message.files?.map((f) => f.mimeType), ["text/x-vcard"])
    assert.equal(r.message.images?.length, 1)
  })
})

describe("X mutuals", () => {
  it("following + followers: follows_me set, mutuals counted", async () => {
    process.env.APIFY_TOKEN = "test"
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (url: string, init?: { body?: string }) => {
      const input = JSON.parse(init?.body ?? "{}") as { getFollowers?: boolean }
      const rows = input.getFollowers
        ? [{ screen_name: "amy", name: "Amy", id_str: "1" }, { screen_name: "zed", name: "Zed", id_str: "3" }]
        : [{ screen_name: "amy", name: "Amy", id_str: "1" }, { screen_name: "bob", name: "Bob", id_str: "2" }]
      return { ok: true, status: 201, json: async () => rows, text: async () => JSON.stringify(rows) }
    }) as typeof fetch
    try {
      const { scrapeUserNetwork } = await import("@/lib/tools/scrape")
      const r = await scrapeUserNetwork({ id: "u-x", person_id: "p-x" }, { x: "mutualtester" })
      assert.deepEqual(r, { following: 2, followers: 2, mutuals: 1 })
      const { network } = await import("@/lib/tools/network-data")
      const amy = network.connections.find((c) => c.user_id === "u-x" && network.handles.some((h) => h.person_id === c.person_id && h.handle === "amy"))
      assert.ok(amy?.i_follow && amy.follows_me)
    } finally {
      globalThis.fetch = realFetch
      delete process.env.APIFY_TOKEN
    }
  })
})
