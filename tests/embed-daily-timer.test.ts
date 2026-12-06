// When the live server runs the daily embed (lib/network/embed-daily.ts).
import assert from "node:assert/strict"
import { test } from "node:test"
import { startDailyEmbed } from "@/lib/network/embed-daily"

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))

test("runs after the first delay, then on every interval, until stopped", async () => {
  let runs = 0
  const stop = startDailyEmbed({ run: async () => { runs++ }, firstAfterMs: 10, everyMs: 20, log: () => undefined })
  await tick(5)
  assert.equal(runs, 0, "not at start-up")
  await tick(60)
  assert.ok(runs >= 2)
  stop()
  const at = runs
  await tick(50)
  assert.equal(runs, at)
})

test("a failed run is logged and the next one still happens", async () => {
  const logs: string[] = []
  let runs = 0
  const stop = startDailyEmbed({ run: async () => { runs++; throw new Error("model download failed") }, firstAfterMs: 5, everyMs: 10, log: (l) => logs.push(l) })
  await tick(40)
  stop()
  assert.ok(runs >= 2)
  assert.match(logs[0], /model download failed/)
})
