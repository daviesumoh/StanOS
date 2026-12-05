import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { createMemoryStore } from "@/lib/db/memory"
import { handleDueJobs } from "@/lib/jobs/due"
import type { SentMessage } from "@/lib/linq/send"

const NOW = new Date("2026-12-05T15:00:00Z")

function harness() {
  const store = createMemoryStore()
  const { user } = store.createUser({ phone: "+14165550100" })
  const sent: string[] = []
  const messenger = {
    send: async (to: string, text: string): Promise<SentMessage> => {
      sent.push(`${to}:${text}`)
      return { messageId: `m-${sent.length}`, chatId: `c-${to}` }
    },
    group: async (): Promise<SentMessage> => ({ messageId: "g", chatId: "group" }),
  }
  const call = (authorization?: string) =>
    handleDueJobs(new Request("http://local/api/jobs/due", { headers: authorization ? { authorization } : {} }), {
      store,
      messenger,
      now: NOW,
      secret: "cron-secret",
    })
  return { store, user, sent, call }
}

describe("due jobs cron", () => {
  it("rejects a call without the cron secret", async () => {
    const { call } = harness()
    const denied = await call()
    assert.equal(denied.status, 401)
    const wrong = await call("Bearer no")
    assert.equal(wrong.status, 401)
  })

  it("texts a due reminder and leaves the scrape placeholder", async () => {
    const { store, user, sent, call } = harness()
    store.enqueueJob({ kind: "reminder", userId: user.id, runAt: "2026-12-05T14:00:00Z", payload: { body: "Sam is by the stage." } })
    store.enqueueJob({ kind: "scrape", userId: user.id, runAt: "2026-12-05T14:00:00Z", payload: { instagram: "alexplans", x: "alexplans_x" } })
    const response = await call("Bearer cron-secret")
    assert.equal(response.status, 200)
    assert.ok(sent.includes("+14165550100:Sam is by the stage."))
    assert.ok(sent.some((line) => line.includes("Network scrape finished for @alexplans and @alexplans_x. Connections show up once Davies's scraper lands.")))
    assert.equal(store.listDueJobs(NOW.toISOString()).length, 0)
  })
})
