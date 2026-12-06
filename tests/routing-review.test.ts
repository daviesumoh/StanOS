import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { createMemoryStore, type IntroRow, type Store } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { runDue } from "@/lib/jobs/runner"
import { isNewAsk, mergeGoal } from "@/lib/agent/goal"
import { parseRules } from "@/lib/ranking/parse-request.ts"
import type { SentMessage } from "@/lib/linq/send"
import seed from "@/fixtures/network.json"

const ALEX = "+14165550100", PRIYA = "+14165550101"
const P = { priya: "00000000-0000-4000-8000-00000000000a", jess: "00000000-0000-4000-8000-000000000064", nia: "00000000-0000-4000-8000-000000000065" }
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
  return { store, sent, text, to: (p: string) => sent.filter((m) => m.to === p).map((m) => m.text) }
}
function intro(store: Store, over: Partial<IntroRow>): IntroRow {
  const user_id = over.user_id ?? seed.demo_user_id
  const request_id = over.request_id ?? store.insertRequest({ userId: user_id, text: "test" }).id
  return store.insertIntro({ id: over.id ?? `x${Math.random()}`, user_id, friend_id: P.priya, target_id: P.jess, score: over.score ?? 1, reason: over.reason ?? "", status: "declined", channel: "imessage", user_yes_at: "t", friend_asked_at: "2026-12-01T00:00:00Z", friend_answer: "yes", target_asked_at: "2026-12-02T00:00:00Z", target_answer: "no", chat_id: null, draft: null, relay: null, ...over, request_id })
}
function setup() {
  const h = harness()
  const alex = h.store.adoptUser({ phone: ALEX, personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
  const priya = h.store.adoptUser({ phone: PRIYA, personId: P.priya, name: "Priya", userId: seed.users[1].id })
  h.store.setHandles(P.priya, [{ platform: "instagram", handle: "p" }, { platform: "x", handle: "p" }])
  h.store.setHandles(alex.person_id, [{ platform: "instagram", handle: "a" }, { platform: "x", handle: "a" }])
  return { h, alex, priya }
}
const DRAFT = "Hey Jess, Priya wants to meet Nia about a collab. Up for it? YES or NO."

describe("review fixes: replies reach the right conversation", () => {
  it("1: TELL / DON'T TELL reach the relay even while the friend is reviewing their own draft", async () => {
    const { h, priya } = setup()
    intro(h.store, { id: "a", relay: "pending" })
    intro(h.store, { id: "own", user_id: priya.id, friend_id: P.jess, target_id: P.nia, status: "reviewing", draft: DRAFT, user_yes_at: null, friend_answer: null, target_answer: null, relay: null })
    assert.match(await h.text(PRIYA, "tell alex"), /^Done\. I told Alex/)
    assert.equal(h.store.findIntro("own")?.draft, DRAFT, "draft untouched")
    assert.equal(h.store.findIntro("own")?.status, "reviewing")
  })

  it("2: a bare yes to the friend's own proposal doesn't tell the requester", async () => {
    const { h, priya } = setup()
    intro(h.store, { id: "a", relay: "pending" })
    const own = intro(h.store, { id: "own", user_id: priya.id, friend_id: P.jess, target_id: P.nia, status: "proposed", draft: null, user_yes_at: null, friend_answer: null, target_answer: null, relay: null })
    await h.text(PRIYA, "hi")
    const chat = h.store.findDmByUser(priya.id)!
    h.store.insertMessage({ chatId: chat.id, senderId: null, direction: "out", body: "Want me to ask Jess? YES or NO.", linqMessageId: "px", introId: own.id })
    await h.text(PRIYA, "yes")
    assert.equal(h.store.findIntro("a")?.relay, "pending")
    assert.equal(h.to(ALEX).length, 0)
    assert.equal(h.store.findIntro("own")?.status, "asking_friend", "the yes sent her own introduction request")
    await h.text(PRIYA, "no")
    assert.equal(h.store.findIntro("a")?.relay, "pending", "a bare no doesn't keep it quiet either")
  })

  it("3: CANCEL works while the reviewer also has an open ask", async () => {
    const { h, alex } = setup()
    intro(h.store, { id: "own", user_id: alex.id, friend_id: P.priya, target_id: P.jess, status: "reviewing", draft: DRAFT, user_yes_at: null, friend_answer: null, target_answer: null })
    const sam = h.store.adoptUser({ phone: "+14165550177", personId: "00000000-0000-4000-8000-00000000000b", name: "Sam" })
    intro(h.store, { id: "ask", user_id: sam.id, friend_id: alex.person_id, target_id: P.nia, status: "asking_friend", friend_asked_at: "2026-12-05T14:00:00Z", friend_answer: null, target_answer: null })
    assert.match(await h.text(ALEX, "CANCEL"), /^Okay, I won't send it/)
    assert.equal(h.store.findIntro("own")?.status, "skipped")
    assert.equal(h.store.findIntro("ask")?.friend_answer, null, "the ask wasn't answered by CANCEL")
  })

  it("4: mentioning an event or a handle in feedback is still feedback", async () => {
    const { h, alex } = setup()
    intro(h.store, { id: "own", user_id: alex.id, friend_id: P.priya, target_id: P.jess, status: "reviewing", draft: DRAFT, user_yes_at: null, friend_answer: null, target_answer: null })
    const r = await h.text(ALEX, "can you add that we met at a conference last year")
    assert.match(r, /Alex says: We met at a conference last year\./)
    assert.equal(h.store.findIntro("own")?.status, "reviewing")
    assert.equal(isNewAsk(parseRules("ideally someone I'd meet at a party")), false)
    assert.equal(isNewAsk(parseRules("her handle is @jessglam")), false)
    assert.equal(isNewAsk(parseRules("going to lu.ma/x tonight")), true)
    assert.equal(isNewAsk(parseRules("at a party rn, who should I talk to")), true)
    const merged = mergeGoal(parseRules("collab with a toronto makeup creator"), parseRules("ideally someone I'd meet at a party"))
    assert.deepEqual(merged.criteria?.niche, ["makeup"])
  })

  it("5: a waiting intro expires 3 days after it started waiting, not after the friend was asked", async () => {
    const { h } = setup()
    // Friend asked Dec 1, said yes Dec 3.9; the target was busy, so it's waited since then.
    // Jess is busy with someone else's ask the whole time.
    intro(h.store, { id: "busy", user_id: "u-other", friend_id: null, status: "asking_target", target_asked_at: "2026-12-05T00:00:00Z", target_answer: null, friend_answer: null })
    intro(h.store, { id: "w", status: "waiting_target", friend_asked_at: "2026-12-01T00:00:00Z", waiting_since: "2026-12-03T22:00:00Z", target_asked_at: null, target_answer: null })
    const send = async () => ({ messageId: "x", chatId: "y" })
    await runDue(h.store, { send, group: send }, new Date("2026-12-05T15:00:00Z"))
    assert.equal(h.store.findIntro("w")?.status, "waiting_target")
    await runDue(h.store, { send, group: send }, new Date("2026-12-07T23:00:00Z"))
    assert.equal(h.store.findIntro("w")?.status, "expired")
  })

  it("two TELLs at once tell the requester once", async () => {
    const { h } = setup()
    intro(h.store, { id: "a", relay: "pending" })
    await Promise.all([h.text(PRIYA, "tell"), h.text(PRIYA, "tell alex")])
    assert.equal(h.to(ALEX).filter((t) => /won't happen/.test(t)).length, 1)
  })

  it("an unsigned friend with a pending relay can still sign up", async () => {
    const h = harness()
    h.store.adoptUser({ phone: ALEX, personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
    h.store.adoptUser({ phone: PRIYA, personId: P.priya, name: "Priya", userId: seed.users[1].id })
    intro(h.store, { id: "a", relay: "pending" })
    assert.match(await h.text(PRIYA, "hello"), /^Reply TELL/)
    assert.match(await h.text(PRIYA, "priya@example.com"), /password/)
    assert.match(await h.text(PRIYA, "correct-horse"), /LinkedIn, X, Instagram/)
    assert.equal(await h.text(PRIYA, "@priyashah @priya_x"), "On it.")
  })
})
