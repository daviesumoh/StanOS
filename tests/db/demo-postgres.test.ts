// The live demo (docs/5-live-demo.md) as the server runs it on Postgres: the team network saved
// by migrate-disk's code and loaded as at startup, conversations in the Postgres store. Luke asks
// to meet Davies, Rohan introduces, and only the three of them are texted. Rolls back.
import assert from "node:assert/strict"
import { after, describe, it } from "node:test"
import { db } from "@/lib/db/client"
import type { DiskNetwork } from "@/lib/network/disk-import"

const [LUKE, ROHAN, DAVIES] = ["luke@example.com", "+14165550002", "+14165550003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES},davies_ig=davies.u`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

const sql = db()
after(() => sql.end())

describe("live team demo on Postgres", () => {
  it("Luke → Rohan → Davies after the network is copied and loaded, and nobody else is texted", async () => {
    const { parseTeam, teamNetwork } = await import("@/lib/demo/team")
    const { planDiskMigration, saveDiskMigration } = await import("@/lib/network/disk-import")
    const { loadNetwork } = await import("@/lib/network/network-store")
    const { fillNetwork, network } = await import("@/lib/tools/network-data")
    const { createPostgresStore } = await import("@/lib/db/postgres-store")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const rollback = new Error("rollback")
    const log: string[] = []

    await assert.rejects(sql.begin(async (tx) => {
      // The local seed has an intro under way (Avery, Sam, Lena); production starts with none.
      await tx`delete from jobs`
      await tx`delete from intros`
      const plan = planDiskMigration(teamNetwork(parseTeam(process.env.STANOS_DEMO_TEAM!)) as unknown as DiskNetwork)
      await saveDiskMigration(tx, plan)
      fillNetwork(network, await loadNetwork(tx))
      assert.ok(network.users.some((u) => u.phone === LUKE), "Luke's Apple ID email user is loaded back")

      const store = createPostgresStore(tx)
      const send = async (to: string, text: string) => { log.push(`${to}: ${text}`); return { messageId: `m${log.length}`, chatId: `c-${to}` } }
      const group = async (phones: string[], text: string) => { log.push(`group ${phones.join(",")}: ${text}`); return { messageId: "g", chatId: "group-1" } }
      const now = new Date()
      let n = 0
      const say = async (from: string, text: string) => {
        const id = `pg-demo-${++n}`
        const r = await handleInbound({ store, deliveryId: id, send, group, now, message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: now.toISOString() } })
        return r.status === "replied" ? r.reply : `(${r.status})`
      }
      // The team's handles are already in the copied network, so no one is asked to sign up again.
      for (const phone of [LUKE, ROHAN, DAVIES]) assert.doesNotMatch(await say(phone, "hi"), /email|Which accounts/i, phone)
      const proposal = await say(LUKE, "I want to meet @davies.u")
      assert.match(proposal, /Rohan/)
      assert.match(proposal, /YES or NO/)
      assert.match(await say(LUKE, "yes"), /Asking Rohan/)
      assert.ok(log.some((l) => l.startsWith(`${ROHAN}: `) && /Luke/.test(l)), log.join("\n"))
      await say(ROHAN, "yes")
      assert.ok(log.some((l) => l.startsWith(`${DAVIES}: `) && /Rohan/.test(l)), log.join("\n"))
      await say(DAVIES, "yes")
      assert.ok(log.some((l) => l.startsWith("group ")), log.join("\n"))
      const texted = new Set(log.filter((l) => !l.startsWith("group ")).map((l) => l.split(": ")[0]))
      assert.deepEqual([...texted].sort(), [LUKE, ROHAN, DAVIES].sort())
      throw rollback
    }), (e) => {
      if (e !== rollback) throw e
      return true
    })
  })
})
