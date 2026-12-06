// The live iMessage demo, run with fake numbers: Luke asks to meet Davies, Rohan introduces.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it } from "node:test"

const dir = mkdtempSync(join(tmpdir(), "stanos-team-"))
after(() => rmSync(dir, { recursive: true, force: true }))
const file = join(dir, "team.json")
const [LUKE, ROHAN, DAVIES] = ["luke@example.com", "+14165550002", "+14165550003"] // an iMessage email works as a handle
execFileSync("npx", ["tsx", "scripts/demo-team.ts", "--luke", LUKE, "--rohan", ROHAN, "--davies", DAVIES, "--davies-ig", "davies.u", "--out", file])
process.env.STANOS_NETWORK = file
process.env.STANOS_SEND_ONLY_TO = [LUKE, ROHAN, DAVIES].join(",")
delete process.env.LINQ_API_KEY

describe("live team demo", () => {
  it("Luke → Rohan → Davies, and nobody else is texted", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { sendLinqMessage, createLinqGroup } = await import("@/lib/linq/send")
    const store = createMemoryStore()
    const log: string[] = []
    const send = async (to: string, text: string) => { log.push(`${to}: ${text}`); return sendLinqMessage(to, text) }
    const group = async (phones: string[], text: string) => { log.push(`group ${phones.join(",")}: ${text}`); return createLinqGroup(phones, text) }
    const now = new Date()
    let n = 0
    const say = async (from: string, text: string) => {
      const id = `m${++n}`
      const r = await handleInbound({ store, deliveryId: id, send, group, now, message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: now.toISOString() } })
      const reply = r.status === "replied" ? r.reply : `(${r.status})`
      log.push(`→ ${from}: ${reply}`)
      return reply
    }
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN], ["davies", DAVIES]]) {
      await say(phone, `${who}.user@example.com`)
      await say(phone, "correct-horse")
      await say(phone, `ig @${who}.stanos x @${who}_x`)
    }
    const proposal = await say(LUKE, "I want to meet @davies.u")
    assert.match(proposal, /Rohan/)
    assert.match(proposal, /YES or NO/)
    assert.match(await say(LUKE, "yes"), /SEND/)
    await say(LUKE, "send")
    assert.ok(log.some((l) => l.startsWith(`${ROHAN}: `) && /Luke/.test(l)), log.join("\n"))
    await say(ROHAN, "yes")
    assert.ok(log.some((l) => l.startsWith(`${DAVIES}: `) && /Rohan/.test(l)), log.join("\n"))
    await say(DAVIES, "yes")
    assert.ok(log.some((l) => l.startsWith("group ")), log.join("\n"))
    const texted = new Set(log.filter((l) => /^(\+\d+|[^\s:]+@[^\s:]+): /.test(l)).map((l) => l.split(": ")[0]))
    assert.deepEqual([...texted].sort(), [LUKE, ROHAN, DAVIES].sort())
    console.log(log.join("\n"))
  })
})
