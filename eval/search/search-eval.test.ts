import assert from "node:assert/strict"
import { test } from "node:test"
import { hashEmbedder } from "../../lib/embed/embedder.ts"
import { CASES } from "./cases.ts"
import { mean, recallAt, reciprocalRank } from "./metrics.ts"
import { evaluate, seedPeople } from "./run.ts"

test("metrics", () => {
  assert.equal(recallAt(["a", "b", "c"], ["c", "z"], 5), 0.5)
  assert.equal(recallAt(["a"], ["a", "b", "c", "d", "e", "f"], 1), 1)
  assert.equal(reciprocalRank(["x", "a"], ["a"]), 0.5)
  assert.equal(reciprocalRank(["x"], ["a"]), 0)
  assert.equal(mean([]), 0)
})

test("every labelled id exists in the seed", () => {
  const ids = new Set(seedPeople().map((p) => p.id))
  for (const c of CASES) for (const r of c.relevant) assert.ok(ids.has(r), `${c.query}: ${r}`)
})

test("offline run: keyword controls hit, hybrid never does worse than keyword", async () => {
  const { rows, perQuery } = await evaluate(hashEmbedder())
  assert.equal(perQuery["makeup"].keyword, 1)
  const by = Object.fromEntries(rows.map((r) => [r.method, r]))
  assert.ok(by.hybrid.recall5 >= by.keyword.recall5)
})
