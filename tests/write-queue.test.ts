// The queue that saves in-memory changes to Postgres (lib/db/write-behind.ts):
// batched like the file it replaces, in order, retried after a failure. No database here.
import assert from "node:assert/strict"
import { afterEach, beforeEach, describe, mock, test } from "node:test"
import { WriteQueue } from "@/lib/db/write-behind"

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

describe("WriteQueue", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }))
  afterEach(() => mock.timers.reset())

  test("changes are saved together a moment after the first, in the order they were made", async () => {
    const batches: number[][] = []
    const queue = new WriteQueue<number>(async (b) => { batches.push(b) }, { delayMs: 1000 })
    queue.push(1)
    queue.push(2)
    mock.timers.tick(999)
    await tick()
    assert.deepEqual(batches, [])
    mock.timers.tick(1)
    await tick()
    assert.deepEqual(batches, [[1, 2]])
    assert.equal(queue.pending, 0)
  })

  test("flush saves what is waiting at once, as at shutdown", async () => {
    const batches: number[][] = []
    const queue = new WriteQueue<number>(async (b) => { batches.push(b) }, { delayMs: 1000 })
    queue.push(1)
    await queue.flush()
    assert.deepEqual(batches, [[1]])
  })

  test("after a failure the batch stays first in line and is retried, later changes after it", async () => {
    const batches: number[][] = []
    let fail = true
    const errors: string[] = []
    const queue = new WriteQueue<number>(async (b) => {
      if (fail) throw new Error("connection reset")
      batches.push(b)
    }, { delayMs: 1000, onError: (e) => errors.push((e as Error).message) })
    queue.push(1)
    await queue.flush()
    assert.deepEqual([queue.pending, queue.lastError, errors], [1, "connection reset", ["connection reset"]])
    queue.push(2)
    fail = false
    mock.timers.tick(2000)
    await tick()
    assert.deepEqual(batches, [[1, 2]])
    assert.deepEqual([queue.pending, queue.lastError], [0, null])
  })

  test("retries wait twice as long each time, up to a cap", async () => {
    let calls = 0
    const queue = new WriteQueue<number>(async () => { calls++; throw new Error("down") }, { delayMs: 1000, maxDelayMs: 4000 })
    queue.push(1)
    await queue.flush()
    const waits = [2000, 4000, 4000]
    for (const wait of waits) {
      mock.timers.tick(wait - 1)
      await tick()
      const before = calls
      mock.timers.tick(1)
      await tick()
      assert.equal(calls, before + 1, `retried after ${wait} ms`)
    }
  })

  test("two flushes at once save each change once", async () => {
    const saved: number[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const queue = new WriteQueue<number>(async (b) => { await gate; saved.push(...b) }, { delayMs: 1000 })
    queue.push(1)
    const a = queue.flush()
    queue.push(2)
    const b = queue.flush()
    release()
    await Promise.all([a, b])
    assert.deepEqual(saved, [1, 2])
  })

  test("one flush also saves changes made while it was saving, as at shutdown", async () => {
    const batches: number[][] = []
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const queue = new WriteQueue<number>(async (b) => { await gate; batches.push(b) }, { delayMs: 1000 })
    queue.push(1)
    const flushed = queue.flush()
    queue.push(2)
    release()
    await flushed
    assert.deepEqual([batches, queue.pending], [[[1], [2]], 0])
  })

  test("a flush that fails returns after one try, without retrying in a loop", async () => {
    let calls = 0
    const queue = new WriteQueue<number>(async () => { calls++; throw new Error("down") }, { delayMs: 1000 })
    queue.push(1)
    await queue.flush()
    assert.deepEqual([calls, queue.pending], [1, 1])
  })
})
