import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { POST as connect } from "@/app/api/accounts/route"
import { signConnectToken } from "@/lib/connect-token"
import { handleInbound, type HandleResult } from "@/lib/gateway/handle-inbound"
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
  it("asks for handles, then scrapes, then proposes Priya", async () => {
    const h = harness()
    const first = await text(h, "+14165550100", "hi", "m1")
    assert.match(replyOf(first), /Instagram and X/)
    const handles = await text(h, "+14165550100", "@alexplans @alexplans_x", "m2")
    assert.equal(replyOf(handles), "On it.")
    assert.ok(h.sent.some((line) => line.includes("Network scrape finished")))
    const user = h.store.findUserByPhone("+14165550100")
    h.store.setHandles(user!.person_id, [
      { platform: "instagram", handle: "alexplans" },
      { platform: "x", handle: "alexplans_x" },
    ])
    const ask = await text(h, "+14165550100", "Collab with a Toronto makeup creator, 20K to 100K", "m3")
    assert.match(replyOf(ask), /Ask Priya to introduce you to @glambyjess\? YES or NO\./)
    const yes = await text(h, "+14165550100", "YES", "m4")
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
    assert.equal(h.store.listIntros().some((intro) => intro.status === "connected"), true)
  })

  it("cancel in review skips the path and offers the next one", async () => {
    const h = harness()
    await text(h, "+14165550100", "@alexplans @alexplans_x", "c0")
    await text(h, "+14165550100", "Collab with a Toronto makeup creator, 20K to 100K", "c1")
    await text(h, "+14165550100", "yes", "c2")
    const cancel = await text(h, "+14165550100", "cancel", "c3")
    assert.match(replyOf(cancel), /^Okay, I won't send it\. .*Sam/)
    assert.equal(h.store.listIntros().find((i) => i.status === "skipped")?.friend_id, "00000000-0000-4000-8000-00000000000a")
    assert.equal(h.sent.some((line) => line.startsWith(PRIYA)), false)
  })

  it("asks again when it can't tell what to change", async () => {
    const h = harness()
    await text(h, "+14165550100", "@alexplans @alexplans_x", "u0")
    await text(h, "+14165550100", "Collab with a Toronto makeup creator, 20K to 100K", "u1")
    await text(h, "+14165550100", "yes", "u2")
    const unclear = await text(h, "+14165550100", "hmm idk", "u3")
    assert.match(replyOf(unclear), /couldn't work out that change/)
    assert.equal(h.store.listIntros().find((i) => i.status === "reviewing")?.draft?.includes("hmm"), false)
  })

  it("offers the next path on no and expires a silent ask", async () => {
    const h = harness()
    await text(h, "+14165550100", "@alexplans @alexplans_x", "p0")
    await text(h, "+14165550100", "Toronto makeup creator", "p1")
    const no = await text(h, "+14165550100", "no", "p2")
    assert.match(replyOf(no), /Sam/)
    const intro = h.store.listIntros().find((row) => row.status === "proposed")
    assert.ok(intro)
    h.store.updateIntro(intro.id, { status: "asking_friend", friend_asked_at: "2026-12-01T00:00:00Z" })
    await runDue(h.store, { send: h.send, group: h.group }, new Date("2026-12-05T15:00:00Z"))
    assert.equal(h.store.findIntro(intro.id)?.status, "expired")
  })

  it("stores X, Stan, and an export on accounts", async () => {
    process.env.CONNECT_TOKEN_SECRET = "test-secret"
    resetStore()
    const store = resetStore()
    const user = store.createUser({ phone: "+14165550199" })
    const token = signConnectToken(user.user.id, "test-secret")
    const x = await connect(new Request("http://local/api/accounts", { method: "POST", body: form({ provider: "x", token, external_id: "cx_1" }) }))
    assert.equal(x.status, 200)
    const stan = await connect(new Request("http://local/api/accounts", { method: "POST", body: form({ provider: "stan", token, external_id: "https://stan.store/alex" }) }))
    assert.equal(stan.status, 200)
    const body = new FormData()
    body.set("provider", "export")
    body.set("token", token)
    body.set("file", new File(["zip"], "ig.zip"))
    const uploaded = await connect(new Request("http://local/api/accounts", { method: "POST", body }))
    assert.equal(uploaded.status, 200)
    const rejected = await connect(new Request("http://local/api/accounts", { method: "POST", body: form({ provider: "x", token: "nope", external_id: "stolen" }) }))
    assert.equal(rejected.status, 401)
    const providers = store.listAccounts(user.user.id).map((account) => account.provider).sort()
    assert.deepEqual(providers, ["export", "stan", "x"])
  })
})

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}
