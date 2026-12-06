import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { requesterView } from "@/lib/agent/run"
import { createMemoryStore } from "@/lib/db/memory"
import { handleInbound, type HandleResult } from "@/lib/gateway/handle-inbound"
import { runDue } from "@/lib/jobs/runner"
import type { SentMessage } from "@/lib/linq/send"

const ALEX = "+14165550100", PRIYA = "+14165550101", JESS = "+14165550102"
const NOW = new Date("2026-12-05T15:00:00Z")

function harness() {
  const store = createMemoryStore()
  const sent: { to: string; text: string }[] = []
  const send = async (to: string, text: string): Promise<SentMessage> => {
    sent.push({ to, text })
    return { messageId: `m-${sent.length}`, chatId: `c-${to}` }
  }
  const group = async (phones: string[], text: string): Promise<SentMessage> => {
    sent.push({ to: `group:${phones.join(",")}`, text })
    return { messageId: "g", chatId: "group-chat" }
  }
  let n = 0
  const text = async (from: string, body: string, now = NOW): Promise<string> => {
    n++
    const r: HandleResult = await handleInbound({
      store, deliveryId: `d${n}`, send, group, now,
      message: { eventId: `e${n}`, messageId: `i${n}`, chatId: `chat-${from}`, isGroup: false, from, text: body, sentAt: now.toISOString() },
    })
    return r.status === "replied" ? r.reply : ""
  }
  return { store, sent, send, group, text, to: (phone: string) => sent.filter((m) => m.to === phone).map((m) => m.text) }
}

/** Alex asks, approves and sends; Priya says yes; Jess has been asked. */
async function toJess() {
  const h = harness()
  await h.text(ALEX, "alex@example.com")
  await h.text(ALEX, "correct-horse")
  await h.text(ALEX, "ig @alexplans x @alexplans_x")
  await h.text(ALEX, "Collab with a Toronto makeup creator, 20K to 100K")
  await h.text(ALEX, "yes")
  await h.text(ALEX, "send")
  const priyaReply = await h.text(PRIYA, "yes")
  return { h, priyaReply }
}

const mentionsJess = (s: string) => /jess|glambyjess|asking|passed|answer/i.test(s)

describe("one hop at a time", () => {
  it("after the friend's yes, the requester only hears the friend is on it", async () => {
    const { h, priyaReply } = await toJess()
    assert.match(priyaReply, /I'll ask Jess/)
    assert.ok(h.to(JESS).length === 1, "Jess was asked")
    const alexAfter = h.to(ALEX).slice(-1)[0]
    assert.equal(alexAfter, "Priya's on it. I'll let you know if it comes together.")
    assert.ok(!h.to(ALEX).some((t) => /Asking Jess/.test(t)))
  })

  it("the target's no goes to the friend; the requester hears nothing until the friend says TELL", async () => {
    const { h } = await toJess()
    const before = h.to(ALEX).length
    const jess = await h.text(JESS, "no")
    assert.match(jess, /won't pass on your answer/)
    assert.match(h.to(PRIYA).slice(-1)[0], /^Jess passed on the intro to Alex\. I haven't told Alex anything about Jess\. Reply TELL/)
    assert.equal(h.to(ALEX).length, before, "nothing to Alex")

    const told = await h.text(PRIYA, "tell him")
    assert.match(told, /^Done\. I told Alex it won't happen, and nothing else\./)
    const alexNow = h.to(ALEX).slice(-1)[0]
    assert.match(alexNow, /^Priya says the intro to @glambyjess won't happen this time\./)
    assert.ok(!/passed|said no|declined/i.test(alexNow), "not why")
  })

  it("if the friend ignores it, the requester is never told", async () => {
    const { h } = await toJess()
    const before = h.to(ALEX).length
    await h.text(JESS, "nah")
    await h.text(PRIYA, "ok thanks")
    assert.equal(h.to(ALEX).filter(mentionsJess).length, h.to(ALEX).slice(0, before).filter(mentionsJess).length)
  })

  it("the target going quiet also goes to the friend, not the requester", async () => {
    const { h } = await toJess()
    const before = h.to(ALEX).length
    await runDue(h.store, { send: h.send, group: h.group }, new Date("2026-12-09T16:00:00Z"))
    assert.equal(h.store.listIntros().find((i) => i.status === "expired")?.relay, "pending")
    assert.match(h.to(PRIYA).slice(-1)[0], /Jess hasn't answered about the intro to Alex/)
    assert.equal(h.to(ALEX).length, before)
  })

  it("an unclear reply to an ask gets YES or NO, never the sign-up prompt", async () => {
    const { h } = await toJess()
    const r = await h.text(JESS, "hmm who is alex")
    assert.equal(r, "Just reply YES or NO.")
  })

  it("TELL from someone with nothing pending is not swallowed", async () => {
    const h = harness()
    await h.text(ALEX, "alex@example.com")
  await h.text(ALEX, "correct-horse")
  await h.text(ALEX, "ig @alexplans x @alexplans_x")
    const r = await h.text(ALEX, "tell him")
    assert.doesNotMatch(r, /Done\. I told/)
  })

  it("the agent never sees the target's stage", () => {
    assert.equal(requesterView("asking_target"), "friend_said_yes")
    assert.equal(requesterView("waiting_target"), "friend_said_yes")
    assert.equal(requesterView("asking_friend"), "asking_friend")
  })
})
