import assert from "node:assert/strict"
import { describe, it } from "node:test"
import seed from "@/fixtures/network.json"
import { callStub, toolStubs } from "@/lib/tools/stubs"
import { TOOL_NAMES } from "@/lib/tools/types"

const ctx = { userId: seed.demo_user_id }
const jess = "00000000-0000-4000-8000-000000000064"
const priya = "00000000-0000-4000-8000-00000000000a"

describe("tool stubs", () => {
  it("covers every tool", () => {
    assert.deepEqual(Object.keys(toolStubs).sort(), [...TOOL_NAMES].sort())
  })

  it("finds Toronto makeup creators inside the follower band", async () => {
    const result = await callStub(
      "search_people",
      ctx,
      { query: "toronto makeup creator", filters: { city: "Toronto", followers_min: 20_000, followers_max: 100_000 } },
    )
    const handles = result.people.flatMap((person) => person.handles.map((handle) => handle.handle))
    const jess = result.people.find((person) => person.handles.some((handle) => handle.handle === "glambyjess"))
    assert.ok((jess?.handles[0]?.followers ?? 0) >= 20_000)
    assert.equal(jess && "followers" in jess, false)
    assert.ok(handles.includes("glambyjess"))
    assert.ok(handles.includes("niaglows"))
    assert.equal(handles.includes("rinabeauty"), false)
  })

  it("looks up a handle and lists the ten friends", async () => {
    const found = await callStub("lookup_person", ctx, { handle: "@glambyjess" })
    assert.equal(found.people[0]?.name, "Jess")
    assert.equal(found.people[0]?.is_user, true)
    const network = await callStub("my_network", ctx, {})
    assert.equal(network.people.length, 10)
    assert.equal(network.people[0]?.name, "Priya")
  })

  it("ranks Priya ahead of Sam for Jess", async () => {
    const result = await callStub("find_paths", ctx, { target_ids: [jess] })
    assert.equal(result.intros[0]?.friend_id, priya)
    assert.equal(result.intros[0]?.reason, "Priya and Jess follow each other, and you DMed Priya last week.")
    assert.ok((result.intros[0]?.score ?? 0) > (result.intros[1]?.score ?? 0))
    assert.equal(result.intros[1]?.friend_id, "00000000-0000-4000-8000-00000000000b")
  })

  it("does not use another user's connections", async () => {
    const network = await callStub("my_network", { userId: "someone-else" }, {})
    assert.equal(network.people.length, 0)
    const paths = await callStub("find_paths", { userId: "someone-else" }, { target_ids: [jess] })
    assert.equal(paths.intros.length, 0)
  })

  it("does not send from the ask and intro stubs", async () => {
    const ask = await callStub("send_ask", ctx, { intro_id: "x", to: "friend", draft: "hi" })
    assert.equal(ask.sent, false)
    const intro = await callStub("open_intro", ctx, { intro_id: "x" })
    assert.equal(intro.chat_id, null)
    const page = await callStub("read_logged_in_page", ctx, { site: "luma", playbook: "read_guest_list" })
    assert.equal(page.ok, false)
  })
})
