import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { POST as connect } from "@/app/api/accounts/route"
import { signConnectToken } from "@/lib/connect-token"
import { handleInbound, type HandleResult } from "@/lib/gateway/handle-inbound"
import { sendAsk } from "@/lib/intros/flow"
import { runDue } from "@/lib/jobs/runner"
import { createMemoryStore, resetStore } from "@/lib/db/memory"
import type { SentMessage } from "@/lib/linq/send"

const PRIYA = "+14165550101"
const JESS = "+14165550102"

function replyOf(result: HandleResult): string {
  assert.equal(result.status, "replied")
  if (result.status !== "replied") throw new Error("expected a reply")
  return result.reply
}

function harness() {
  const store = createMemoryStore()
  const sent: string[] = []
  const groups: string[][] = []
  const send = async (to: string, text: string): Promise<SentMessage> => {
    sent.push(`${to}:${text}`)
    return { messageId: `m-${sent.length}`, chatId: `c-${to}` }
  }
  const group = async (phones: string[], text: string): Promise<SentMessage> => {
    groups.push(phones)
    sent.push(`group:${text}`)
    return { messageId: "group-msg", chatId: "group-chat" }
  }
  return { store, sent, groups, send, group }
}

async function finishSignup(h: ReturnType<typeof harness>, from: string, id: string) {
  await text(h, from, "alex@example.com", `${id}-email`)
  return text(h, from, "ig @alexplans x @alexplans_x", `${id}-handles`)
}

async function text(h: ReturnType<typeof harness>, from: string, body: string, id: string) {
  return handleInbound({
    store: h.store,
    deliveryId: id,
    message: {
      eventId: id,
      messageId: id,
      chatId: `chat-${from}`,
      isGroup: false,
      from,
      text: body,
      sentAt: "2026-12-05T15:00:00Z",
    },
    send: h.send,
    group: h.group,
    now: new Date("2026-12-05T15:00:00Z"),
  })
}

describe("intro lifecycle", () => {
  it("sends the introduction request on one YES, without requiring draft approval", async () => {
    const h = harness()
    await finishSignup(h, "+14165550100", "single-signup")
    await text(h, "+14165550100", "Collab with a Toronto makeup creator, 20K to 100K", "single-ask")
    const result = await text(h, "+14165550100", "YES", "single-yes")
    assert.match(replyOf(result), /Asking Priya/)
    assert.doesNotMatch(replyOf(result), /Reply SEND|Here's what I'll send/)
    assert.equal(h.sent.filter((line) => line.startsWith(PRIYA)).length, 1)
    assert.equal(h.sent.some((line) => line.startsWith(JESS)), false, "the target still requires the friend's consent")
    const intro = h.store.listIntros().find((row) => row.status === "asking_friend")
    assert.equal(intro?.user_yes_at, "2026-12-05T15:00:00.000Z")
    assert.ok(intro?.draft)
    assert.equal(h.store.listIntros().some((row) => row.status === "reviewing"), false)
    assert.equal((await text(h, "+14165550100", "YES", "single-yes")).status, "duplicate")
    assert.equal(h.sent.filter((line) => line.startsWith(PRIYA)).length, 1)
  })

  it("supports optional preview, editing, and sending before completing an introduction", async () => {
    const h = harness()
    const first = await text(h, "+14165550100", "hi", "m1")
    assert.match(replyOf(first), /What's your email/)
    assert.match(replyOf(await text(h, "+14165550100", "alex@example.com", "m1c")), /Which accounts do you have\?/)
    assert.match(replyOf(await text(h, "+14165550100", "correct-horse", "m1d")), /Which accounts do you have\?/)
    const handles = await text(h, "+14165550100", "ig @alexplans x @alexplans_x", "m2")
    assert.match(replyOf(handles), /^Got it: Instagram @alexplans, X @alexplans_x\. On it\./)
    assert.ok(h.sent.some((line) => line.includes("You're set up")))
    const user = h.store.findUserByPhone("+14165550100")
    h.store.setHandles(user!.person_id, [
      { platform: "instagram", handle: "alexplans" },
      { platform: "x", handle: "alexplans_x" },
    ])
    const ask = await text(h, "+14165550100", "Collab with a Toronto makeup creator, 20K to 100K", "m3")
    assert.match(replyOf(ask), /Ask Priya to introduce you to @glambyjess\? YES or NO, or PREVIEW to see the message first\./)
    const yes = await text(h, "+14165550100", "PREVIEW", "m4")
    assert.match(replyOf(yes), /^Here's what I'll send Priya:/)
    assert.match(replyOf(yes), /Reply SEND to send it, tell me what to change, or CANCEL\./)
    assert.equal(h.sent.some((line) => line.startsWith(PRIYA)), false, "nothing reaches Priya during review")
    await runDue(h.store, { send: h.send, group: h.group }, new Date("2026-12-05T15:00:00Z"))
    assert.equal(h.sent.some((line) => line.startsWith(PRIYA)), false, "the job runner doesn't send a draft in review")
    const edited = await text(h, "+14165550100", "mention I run the Brand Deals Workshop", "m4b")
    assert.match(replyOf(edited), /Alex says: I run the Brand Deals Workshop\. Up for it\? YES or NO\."/)
    const sent = await text(h, "+14165550100", "send", "m4c")
    assert.match(replyOf(sent), /Asking Priya/)
    const toPriya = h.sent.find((line) => line.startsWith(PRIYA))
    assert.ok(toPriya?.includes("Alex says: I run the Brand Deals Workshop."), "the revised draft is what Priya gets")
    const priya = await text(h, PRIYA, "yes", "m5")
    assert.match(replyOf(priya), /I'll ask Jess/)
    assert.ok(h.sent.some((line) => line.startsWith(JESS)))
    const jess = await text(h, JESS, "sure", "m6")
    assert.match(replyOf(jess), /group/i)
    assert.equal(h.groups.length, 1)
    assert.ok(h.groups[0]?.includes(PRIYA) && h.groups[0]?.includes(JESS))
    const connected = h.store.listIntros().find((intro) => intro.status === "connected")
    assert.ok(connected?.chat_id)
    const groupChat = h.store.snapshot().chats.find((chat) => chat.id === connected.chat_id)
    assert.equal(groupChat?.kind, "group")
    assert.equal(groupChat?.user_id, h.store.findUserByPhone("+14165550100")?.id)
    assert.equal("intro_id" in (groupChat ?? {}), false)
  })

  it("cancel in review skips the path and offers the next one", async () => {
    const h = harness()
    await finishSignup(h, "+14165550100", "c0")
    await text(h, "+14165550100", "Collab with a Toronto makeup creator, 20K to 100K", "c1")
    await text(h, "+14165550100", "preview", "c2")
    const cancel = await text(h, "+14165550100", "cancel", "c3")
    assert.match(replyOf(cancel), /^Okay, I won't send it\. .*Sam/)
    assert.equal(h.store.listIntros().find((i) => i.status === "skipped")?.friend_id, "00000000-0000-4000-8000-00000000000a")
    assert.equal(h.sent.some((line) => line.startsWith(PRIYA)), false)
  })

  it("asks again when it can't tell what to change", async () => {
    const h = harness()
    await finishSignup(h, "+14165550100", "u0")
    await text(h, "+14165550100", "Collab with a Toronto makeup creator, 20K to 100K", "u1")
    await text(h, "+14165550100", "preview", "u2")
    const unclear = await text(h, "+14165550100", "hmm idk", "u3")
    assert.match(replyOf(unclear), /couldn't work out that change/)
    assert.equal(h.store.listIntros().find((i) => i.status === "reviewing")?.draft?.includes("hmm"), false)
  })

  it("offers the next path on no and expires a silent ask", async () => {
    const h = harness()
    await finishSignup(h, "+14165550100", "p0")
    await text(h, "+14165550100", "Toronto makeup creator", "p1")
    const no = await text(h, "+14165550100", "no", "p2")
    assert.match(replyOf(no), /Sam/)
    const intro = h.store.listIntros().find((row) => row.status === "proposed")
    assert.ok(intro)
    h.store.updateIntro(intro.id, { status: "asking_friend", friend_asked_at: "2026-12-01T00:00:00Z" })
    await runDue(h.store, { send: h.send, group: h.group }, new Date("2026-12-05T15:00:00Z"))
    assert.equal(h.store.findIntro(intro.id)?.status, "expired")
  })

  it("queues a second ask to a busy target", async () => {
    const store = createMemoryStore()
    const user = store.createUser({ phone: "+14165550100" }).user
    const request = store.insertRequest({ userId: user.id, text: "collab" })
    const target = "00000000-0000-4000-8000-000000000064"
    const busy = store.insertRequest({ userId: user.id, text: "other" })
    store.insertIntro({
      id: "busy",
      user_id: user.id,
      request_id: busy.id,
      friend_id: "00000000-0000-4000-8000-00000000000a",
      target_id: target,
      score: 1,
      reason: "busy",
      status: "asking_target",
      channel: "imessage",
      user_yes_at: "2026-12-01T00:00:00Z",
      friend_asked_at: "2026-12-01T00:00:00Z",
      friend_answer: "yes",
      target_asked_at: "2026-12-02T00:00:00Z",
      target_answer: null,
      chat_id: null,
      draft: "already asked",
    })
    store.insertIntro({
      id: "next",
      user_id: user.id,
      request_id: request.id,
      friend_id: "00000000-0000-4000-8000-00000000000b",
      target_id: target,
      score: 1,
      reason: "next",
      status: "approved",
      channel: null,
      user_yes_at: "2026-12-05T00:00:00Z",
      friend_asked_at: "2026-12-05T00:00:00Z",
      friend_answer: "yes",
      target_asked_at: null,
      target_answer: null,
      chat_id: null,
      draft: null,
    })
    const now = new Date("2026-12-05T15:00:00Z")
    const result = await sendAsk({
      store,
      intro: store.findIntro("next")!,
      to: "target",
      draft: "ask jess",
      messenger: { send: async () => ({ messageId: "m", chatId: "c" }), group: async () => ({ messageId: "g", chatId: "gc" }) },
      now,
    })
    assert.equal(result.waiting, true)
    const queued = store.findIntro("next")
    assert.equal(queued?.status, "waiting_target")
    assert.equal(queued?.waiting_since, now.toISOString())
    assert.equal(store.findIntro("busy")?.status, "asking_target")
  })

  it("requires authorization for X, stores a Stan link, and receives an export as a file", async () => {
    process.env.CONNECT_TOKEN_SECRET = "test-secret"
    resetStore()
    const store = resetStore()
    const user = store.createUser({ phone: "+14165550199" })
    const token = signConnectToken(user.user.id, "test-secret")
    const x = await connect(new Request("http://local/api/accounts", { method: "POST", body: form({ provider: "x", token, external_id: "cx_1" }) }))
    assert.equal(x.status, 400)
    const stan = await connect(new Request("http://local/api/accounts", { method: "POST", body: form({ provider: "stan", token, external_id: "https://stan.store/alex" }) }))
    assert.equal(stan.status, 200)
    const body = new FormData()
    body.set("provider", "export")
    body.set("token", token)
    body.set("file", new File(["BEGIN:VCARD\nVERSION:3.0\nFN:Quinn Rivera\nTEL:+14155550142\nEND:VCARD\n"], "contacts.vcf"))
    const uploaded = await connect(new Request("http://local/api/accounts", { method: "POST", body }))
    assert.equal(uploaded.status, 200)
    const rejected = await connect(new Request("http://local/api/accounts", { method: "POST", body: form({ provider: "x", token: "nope", external_id: "stolen" }) }))
    assert.equal(rejected.status, 401)
    const providers = store.listAccounts(user.user.id).map((account) => account.provider).sort()
    assert.deepEqual(providers, ["import:contacts", "stan"])
    const saved = await uploaded.json()
    assert.equal(saved.ok, true)
    assert.deepEqual(saved.kinds, ["contacts"])
    assert.equal(saved.people, 1)
    const unreadable = new FormData()
    unreadable.set("provider", "export")
    unreadable.set("token", token)
    unreadable.set("file", new File(["not an export"], "notes.txt"))
    const refused = await connect(new Request("http://local/api/accounts", { method: "POST", body: unreadable }))
    assert.equal(refused.status, 422)
  })
})

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}

describe("one handle, no app", () => {
  it("asks which app, then takes the answer; one account is enough to read the network", async () => {
    const h = harness()
    const from = "+14165550177"
    await text(h, from, "hi", "b1"); await text(h, from, "Kai Lee", "b2"); await text(h, from, "kai@example.com", "b3")
    assert.equal(replyOf(await text(h, from, "@kaicodes", "b4")), "Which app is @kaicodes on? Reply ig, x, tiktok or linkedin.")
    assert.match(replyOf(await text(h, from, "x", "b5")), /^Got it: X @kaicodes\. On it\./)
    const user = h.store.findUserByPhone(from)!
    assert.deepEqual(h.store.listHandles(user.person_id).map((x) => [x.platform, x.handle]), [["x", "kaicodes"]])
    assert.match(replyOf(await text(h, from, "my ig is @kai.photos", "b6")), /^Got it: Instagram @kai\.photos\. On it\./)
    assert.deepEqual(h.store.listHandles(user.person_id).map((x) => x.platform).sort(), ["instagram", "x"])
  })
})
