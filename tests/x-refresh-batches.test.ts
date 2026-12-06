// Batching X accounts for a refresh: one person's accounts always land in the same batch, because
// saving a batch replaces that person's engagement as a whole.
import assert from "node:assert/strict"
import { test } from "node:test"
import { batchByPerson } from "@/lib/network/save-engagements"

const h = (handle: string, person_id: string) => ({ handle, person_id })

test("a person's handles are never split across batches, and order is kept", () => {
  const got = batchByPerson([h("a", "p1"), h("b", "p2"), h("c", "p1"), h("d", "p3"), h("e", "p2")], 3)
  assert.deepEqual(got.map((b) => b.map((x) => x.handle)), [["a", "c"], ["b", "e", "d"]])
})

test("batches fill up to the size", () => {
  const got = batchByPerson(["a", "b", "c", "d", "e"].map((x) => h(x, x)), 2)
  assert.deepEqual(got.map((b) => b.length), [2, 2, 1])
})

test("one person with more handles than the size gets a batch of their own", () => {
  const got = batchByPerson([h("a", "p1"), h("b", "p1"), h("c", "p1"), h("d", "p2")], 2)
  assert.deepEqual(got.map((b) => b.map((x) => x.handle)), [["a", "b", "c"], ["d"]])
})

test("nothing to refresh is no batches", () => {
  assert.deepEqual(batchByPerson([], 100), [])
})
