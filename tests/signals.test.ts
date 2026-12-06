import assert from "node:assert/strict"
import { describe, it } from "node:test"
import seed from "@/fixtures/network.json"
import { createMemoryStore } from "@/lib/db/memory"
import { saveProposed } from "@/lib/intros/flow"
import { findPathsTool } from "@/lib/tools/network"

const jess = seed.people.find((p) => p.name === "Jess")!.id

// Davies on #3: find_paths dropped signals and link_code, so stored intros would have
// signals = null and the funnel's by_tier and outcomes queries would come back empty.
describe("find_paths keeps ranking signals and the link code", () => {
  it("returns them and saveProposed stores them", async () => {
    const store = createMemoryStore()
    const now = new Date("2026-12-05T12:00:00Z")
    const { intros } = await findPathsTool(store, { userId: seed.demo_user_id, now }, [jess])
    assert.ok(intros.length > 0)
    for (const p of intros) {
      const s = p.signals!
      // The ranges #26's intros_signals_shape check allows.
      assert.ok([1, 2, 3, 4].includes(s.user_friend) && [1, 2, 3, 4].includes(s.friend_target))
      assert.ok([0, 0.5, 1].includes(s.availability) && s.yes_rate > 0 && s.yes_rate <= 1)
      assert.match(p.link_code ?? "", /\S/)
    }
    assert.equal(new Set(intros.map((p) => p.link_code)).size, intros.length)

    const request = store.insertRequest({ userId: seed.demo_user_id, text: "collab" })
    const top = (await saveProposed(store, seed.demo_user_id, request.id, intros))!
    assert.deepEqual(top.signals, intros[0].signals)
    assert.equal(top.link_code, intros[0].link_code)
  })
})
