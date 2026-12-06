import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { createMemoryStore } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { routeReview } from "@/lib/gateway/route-reply"
import type { SentMessage } from "@/lib/linq/send"

const ALEX = "+14165550100", PRIYA = "+14165550101"
function harness() {
  const store = createMemoryStore()
  const sent: { to: string; text: string }[] = []
  const send = async (to: string, text: string): Promise<SentMessage> => { sent.push({ to, text }); return { messageId: `m${sent.length}`, chatId: `c-${to}` } }
  let n = 0
  const text = async (from: string, body: string) => {
    const r = await handleInbound({ store, deliveryId: `d${++n}`, send, group: send as any, now: new Date("2026-12-05T15:00:00Z"),
      message: { eventId: `e${n}`, messageId: `i${n}`, chatId: `chat-${from}`, isGroup: false, from, text: body, sentAt: "" } })
    return r.status === "replied" ? r.reply : ""
  }
  return { store, sent, send, text }
}
async function reviewing() {
  const h = harness()
  await h.text(ALEX, "alex@example.com")
  await h.text(ALEX, "correct-horse")
  await h.text(ALEX, "ig @alexplans x @alexplans_x")
  await h.text(ALEX, "Collab with a Toronto makeup creator, 20K to 100K")
  await h.text(ALEX, "preview")
  return h
}

describe("Qodo fixes on #14 (review routing)", () => {
  it("a bare yes from someone who was also asked for an intro answers that ask, not their own draft", async () => {
    const h = await reviewing()
    const alex = h.store.findUserByPhone(ALEX)!
    // Someone else's intro asks Alex (as the friend) for an intro.
    const request = h.store.insertRequest({ userId: "someone", text: "intro" })
    h.store.insertIntro({ id: "other", user_id: "someone", request_id: request.id, friend_id: alex.person_id, target_id: "00000000-0000-4000-8000-000000000065", score: 1, reason: "", status: "asking_friend", channel: "imessage", user_yes_at: "x", friend_asked_at: "2026-12-05T14:00:00Z", friend_answer: null, target_asked_at: null, target_answer: null, chat_id: null, draft: "d" })
    const r = await routeReview({ store: h.store, user: alex, text: "yes", messenger: { send: h.send, group: h.send as any }, now: new Date() })
    assert.equal(r, null, "left to the ask router")
    assert.equal(h.store.listIntros().find((i) => i.user_id === alex.id && i.friend_id !== null && i.status === "reviewing") !== undefined, true, "draft still in review")
    const sendIt = await routeReview({ store: h.store, user: alex, text: "SEND", messenger: { send: h.send, group: h.send as any }, now: new Date() })
    assert.match(sendIt?.reply ?? "", /Asking Priya/)
  })

  it("a later proposal text doesn't hide the draft in review", async () => {
    const h = await reviewing()
    const alex = h.store.findUserByPhone(ALEX)!
    const chat = h.store.findDmByUser(alex.id)!
    const other = h.store.listIntros().find((i) => i.status === "proposed")!
    h.store.insertMessage({ chatId: chat.id, senderId: null, direction: "out", body: "another proposal", linqMessageId: "later", introId: other.id })
    const r = await h.text(ALEX, "send")
    assert.match(r, /Asking Priya/)
  })

  it("a revision that finishes after SEND does not overwrite the sent draft", async () => {
    const h = await reviewing()
    const alex = h.store.findUserByPhone(ALEX)!
    let release!: () => void
    const slow = () => new Promise<string>((ok) => { release = () => ok("Totally new wording?") })
    const pending = routeReview({ store: h.store, user: alex, text: "rewrite it", messenger: { send: h.send, group: h.send as any }, now: new Date(), reviser: slow })
    await h.text(ALEX, "send")
    const sentDraft = h.store.listIntros().find((i) => i.status === "asking_friend")!.draft
    release()
    const r = await pending
    assert.match(r?.reply ?? "", /already went out/)
    assert.equal(h.store.listIntros().find((i) => i.status === "asking_friend")!.draft, sentDraft)
  })

  it("a new request ends the review instead of being read as feedback", async () => {
    const h = await reviewing()
    const r = await h.text(ALEX, "actually get me in front of the head of partnerships at Shopify")
    assert.doesNotMatch(r, /couldn't work out that change/)
    assert.equal(h.store.listIntros().some((i) => i.status === "reviewing"), false)
    assert.deepEqual(h.store.snapshot().requests.map((q) => q.status), ["done", "open"])
  })

  it("feedback that names a niche is still feedback", async () => {
    const h = await reviewing()
    const r = await h.text(ALEX, "mention I do makeup tutorials too")
    assert.match(r, /Alex says: I do makeup tutorials too\./)
  })

  it("prompts say how to leave review", async () => {
    const h = await reviewing()
    assert.match(await h.text(ALEX, "hmm idk"), /CANCEL to drop it/)
  })
})
