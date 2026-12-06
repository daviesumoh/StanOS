// Which paid interaction reads the live find_paths may make (lib/tools/network.ts).
import assert from "node:assert/strict"
import { test } from "node:test"
import { createMemoryStore } from "@/lib/db/memory"
import { SeedNetwork, liveInteractionSources } from "@/lib/tools/network"

test("each read is offered only when its key is set", () => {
  const store = createMemoryStore()
  const none = liveInteractionSources(store, {})
  assert.equal(none.searchPair, undefined)
  assert.equal(none.ownPosts, undefined)
  const both = liveInteractionSources(store, { SOCIALCRAWL_API_KEY: "k", COMPOSIO_API_KEY: "c" })
  assert.equal(typeof both.searchPair, "function")
  assert.equal(typeof both.ownPosts, "function")
})

test("off Postgres, nothing is read: interactions are saved in Postgres only", async () => {
  const saved = process.env.STANOS_STORE
  delete process.env.STANOS_STORE
  try {
    assert.equal(await new SeedNetwork(createMemoryStore()).interactions("a", "b"), null)
  } finally {
    if (saved !== undefined) process.env.STANOS_STORE = saved
  }
})
