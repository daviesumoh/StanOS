// Guest-list screenshots read by a vision model (the server can't run Apple Vision).
import assert from "node:assert/strict"
import { describe, it } from "node:test"

delete process.env.STANOS_NETWORK
process.env.STANOS_MODEL = "openai:test/vision-model"
process.env.OPENAI_API_KEY = "test"
process.env.OPENAI_BASE_URL = "https://llm.example/v1"

const calls: string[] = []
globalThis.fetch = (async (url: string, init?: { body?: string }) => {
  const u = String(url)
  calls.push(u)
  if (u.startsWith("https://cdn.example/")) {
    return { ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }
  }
  if (u === "https://llm.example/v1/chat/completions") {
    const body = JSON.parse(init?.body ?? "{}") as { model: string; messages: { content: { type: string; image_url?: { url: string } }[] }[] }
    assert.equal(body.model, "test/vision-model")
    assert.match(body.messages[0].content[1].image_url?.url ?? "", /^data:image\/png;base64,/)
    const content = JSON.stringify({ people: [{ name: "Maya Chen", handle: "@mayamakes" }, { name: "Jo Park", handle: null }, { name: null, handle: "not a handle!!" }] })
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }), text: async () => content }
  }
  return { ok: false, status: 404, text: async () => "", headers: new Headers() }
}) as unknown as typeof fetch

describe("screenshots", () => {
  it("reads names and handles off a guest-list screenshot", async () => {
    const { guestsFromImages } = await import("@/lib/ingest/vision")
    const people = await guestsFromImages(["https://cdn.example/shot1.png"])
    assert.deepEqual(people.map((p) => [p.name, p.handles[0]?.handle ?? null]), [["Maya Chen", "mayamakes"], ["Jo Park", null]])
  })

  it("load_event with only a screenshot counts the guests it read", async () => {
    const { loadEventTool } = await import("@/lib/tools/live")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const out = await loadEventTool(createMemoryStore(), { userId: "u-v", now: new Date() }, "", undefined, ["https://cdn.example/shot2.png"])
    assert.match(out.summary, /^That event: I can see 2 people going \(2 from your screenshot\)\./)
    assert.doesNotMatch(out.summary, /Screenshot the full guest list/)
  })
})
