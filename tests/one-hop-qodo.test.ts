import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { requesterView } from "@/lib/agent/run"
import { shortReply } from "@/lib/approval"
import { createMemoryStore, type IntroRow, type Store } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { relayToFriend, tellRequester } from "@/lib/intros/flow"
import { runDue } from "@/lib/jobs/runner"
import type { SentMessage } from "@/lib/linq/send"
import seed from "@/fixtures/network.json"

const ALEX = "+14165550100", PRIYA = "+14165550101", JESS = "+14165550102"
const P = { priya: "00000000-0000-4000-8000-00000000000a", jess: "00000000-0000-4000-8000-000000000064", nia: "00000000-0000-4000-8000-000000000065" }

function harness() {
  const store = createMemoryStore()
  const sent: { to: string; text: string }[] = []
  let fail = false
  const send = async (to: string, text: string): Promise<SentMessage> => {
    if (fail) throw new Error("linq down")
    sent.push({ to, text })
    return { messageId: `m${sent.length}`, chatId: `c-${to}` }
  }
  const messenger = { send, group: send as any }
  let n = 0
  const text = async (from: string, body: string) => {
    const r = await handleInbound({ store, deliveryId: `d${++n}`, send, group: send as any, now: new Date("2026-12-05T15:00:00Z"),
      message: { eventId: `e${n}`, messageId: `i${n}`, chatId: `chat-${from}`, isGroup: false, from, text: body, sentAt: "" } })
    return r.status === "replied" ? r.reply : ""
  }
  return { store, sent, messenger, text, setFail: (v: boolean) => { fail = v }, to: (p: string) => sent.filter((m) => m.to === p).map((m) => m.text) }
}

function intro(store: Store, over: Partial<IntroRow>): IntroRow {
  const user_id = over.user_id ?? seed.demo_user_id
  const request_id = over.request_id ?? store.insertRequest({ userId: user_id, text: "test" }).id
  return store.insertIntro({ id: over.id ?? `x${Math.random()}`, user_id, friend_id: P.priya, target_id: P.jess, score: over.score ?? 1, reason: over.reason ?? "", status: "declined", channel: "imessage", user_yes_at: "t", friend_asked_at: "2026-12-01T00:00:00Z", friend_answer: "yes", target_asked_at: "2026-12-02T00:00:00Z", target_answer: "no", chat_id: null, draft: null, relay: null, ...over, request_id })
}

async function setup() {
  const h = harness()
  h.store.adoptUser({ phone: ALEX, personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
  h.store.adoptUser({ phone: PRIYA, personId: P.priya, name: "Priya", userId: seed.users[1].id })
  const sam = h.store.adoptUser({ phone: "+14165550177", personId: "00000000-0000-4000-8000-00000000000b", name: "Sam" })
  return { h, sam }
}

describe("Qodo fixes on #16", () => {
  it("1: with two pending relays, a bare TELL asks which; TELL ALEX tells only Alex", async () => {
    const { h, sam } = await setup()
    intro(h.store, { id: "a", relay: "pending" })
    intro(h.store, { id: "s", user_id: sam.id, target_id: P.nia, relay: "pending" })
    assert.match(await h.text(PRIYA, "tell"), /^Who should I tell\? Reply TELL ALEX or TELL SAM\.$/)
    assert.equal(h.to(ALEX).length + h.to("+14165550177").length, 0)
    assert.match(await h.text(PRIYA, "tell alex"), /^Done\. I told Alex/)
    assert.equal(h.store.findIntro("a")?.relay, "told")
    assert.equal(h.store.findIntro("s")?.relay, "pending")
    assert.equal(h.to("+14165550177").length, 0)
  })

  it("2: 'let me know' and 'tell me' are not consent to tell", async () => {
    const { h } = await setup()
    intro(h.store, { id: "a", relay: "pending" })
    for (const t of ["let me know", "tell me more", "tell me"]) {
      await h.text(PRIYA, t)
      assert.equal(h.store.findIntro("a")?.relay, "pending", t)
    }
    assert.equal(h.to(ALEX).length, 0)
    await h.text(PRIYA, "let alex know")
    assert.equal(h.store.findIntro("a")?.relay, "told")
  })

  it("4: relay state only advances after delivery, and the runner retries", async () => {
    const { h } = await setup()
    const row = intro(h.store, { id: "a" })
    h.setFail(true)
    await assert.rejects(relayToFriend(h.store, row, "declined", h.messenger))
    assert.equal(h.store.findIntro("a")?.relay, "queued")
    h.setFail(false)
    await runDue(h.store, h.messenger, new Date("2026-12-05T15:00:00Z"))
    assert.equal(h.store.findIntro("a")?.relay, "pending")
    assert.match(h.to(PRIYA).at(-1)!, /^Jess passed on the intro to Alex/)
    h.setFail(true)
    await assert.rejects(tellRequester(h.store, h.store.findIntro("a")!, h.messenger))
    assert.equal(h.store.findIntro("a")?.relay, "pending", "a failed tell can be retried")
  })

  it("5: direct asks keep their real status for the agent", () => {
    assert.equal(requesterView("asking_target", null), "asking_target")
    assert.equal(requesterView("asking_target", "someone"), "friend_said_yes")
  })

  it("6: 'not now' is not a final no", () => {
    assert.equal(shortReply("not now"), null)
    assert.equal(shortReply("no thanks"), "no")
  })

  it("3: a delayed direct-path ask is announced to the requester", async () => {
    const { h } = await setup()
    // Direct ask to Nia (not a StanOS user), approved, waiting for the runner.
    intro(h.store, { id: "d", friend_id: null, target_id: P.nia, status: "approved", friend_asked_at: null, friend_answer: null, target_asked_at: null, target_answer: null, draft: "Hi Nia, Alex would like to connect with you. Want a group chat? YES or NO." })
    await runDue(h.store, h.messenger, new Date("2026-12-05T15:00:00Z"))
    assert.match(h.to(ALEX).at(-1) ?? "", /Hi Nia, Alex would like to connect/)
  })

  it("7: a waiting_target expiry says the ask was never sent", async () => {
    const { h } = await setup()
    intro(h.store, { id: "w", status: "waiting_target", friend_asked_at: "2026-12-01T00:00:00Z", target_asked_at: null, target_answer: null })
    await runDue(h.store, h.messenger, new Date("2026-12-05T15:00:00Z"))
    assert.match(h.to(PRIYA).at(-1)!, /had another ask open the whole time, so I never sent the intro/)
    assert.doesNotMatch(h.to(PRIYA).at(-1)!, /hasn't answered/)
  })

  it("8: a friend with a pending relay can say no, and other replies get a reminder, not sign-up", async () => {
    const { h } = await setup()
    intro(h.store, { id: "a", relay: "pending" })
    assert.match(await h.text(PRIYA, "hmm"), /^Reply TELL to let Alex know/)
    assert.equal(await h.text(PRIYA, "don't tell"), "Okay, I won't say anything.")
    assert.equal(h.store.findIntro("a")?.relay, "kept")
    assert.equal(h.to(ALEX).length, 0)
  })

  it("8b: with an open ask too, a bare yes answers the ask, not the relay", async () => {
    const { h, sam } = await setup()
    intro(h.store, { id: "a", relay: "pending" })
    intro(h.store, { id: "ask", user_id: sam.id, target_id: P.nia, status: "asking_friend", friend_answer: null, target_asked_at: null, target_answer: null, relay: null })
    await h.text(PRIYA, "yes")
    assert.equal(h.store.findIntro("a")?.relay, "pending")
    assert.equal(h.store.findIntro("ask")?.friend_answer, "yes")
  })

  it("9: a signed-up user with an open ask can still use the agent", async () => {
    const { h } = await setup()
    h.store.setHandles(P.priya, [{ platform: "instagram", handle: "priyashah" }, { platform: "x", handle: "priya_x" }])
    intro(h.store, { id: "ask", status: "asking_friend", friend_answer: null, target_asked_at: null, target_answer: null })
    const r = await h.text(PRIYA, "collab with a toronto makeup creator")
    assert.notEqual(r, "Just reply YES or NO.")
  })
})
