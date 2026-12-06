import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"
import { goalHint, openAIModel } from "@/lib/agent/model"
import { aboutUser, runAgent } from "@/lib/agent/run"
import { shortReply } from "@/lib/approval"
import { createMemoryStore } from "@/lib/db/memory"
import { handleInbound, type HandleResult } from "@/lib/gateway/handle-inbound"
import { SPOT_COMMAND } from "@/lib/intros/spot"
import type { SentMessage } from "@/lib/linq/send"

const ALEX = "+14165550177"
const saved = { model: process.env.STANOS_MODEL, key: process.env.OPENAI_API_KEY }

afterEach(() => {
  if (saved.model === undefined) delete process.env.STANOS_MODEL
  else process.env.STANOS_MODEL = saved.model
  if (saved.key === undefined) delete process.env.OPENAI_API_KEY
  else process.env.OPENAI_API_KEY = saved.key
})

function replyOf(result: HandleResult): string {
  assert.equal(result.status, "replied")
  if (result.status !== "replied") throw new Error("expected a reply")
  return result.reply
}

function harness() {
  const store = createMemoryStore()
  const sent: string[] = []
  const send = async (to: string, text: string): Promise<SentMessage> => {
    sent.push(`${to}:${text}`)
    return { messageId: `m-${sent.length}`, chatId: `c-${to}` }
  }
  return { store, sent, send }
}

async function text(h: ReturnType<typeof harness>, body: string, id: string) {
  return handleInbound({
    store: h.store,
    deliveryId: id,
    message: { eventId: id, messageId: id, chatId: `chat-${ALEX}`, isGroup: false, from: ALEX, text: body, sentAt: "2026-12-05T15:00:00Z" },
    send: h.send,
    group: h.send as never,
    now: new Date("2026-12-05T15:00:00Z"),
  })
}

async function signedUp() {
  const h = harness()
  await text(h, "hi", "s1")
  await text(h, "Alex", "s2")
  await text(h, "alex@example.com", "s3")
  await text(h, "ig @alexplans x @alexplans_x", "s4")
  return h
}

const handlesOf = (h: ReturnType<typeof harness>) => {
  const user = h.store.findUserByPhone(ALEX)!
  return h.store.listHandles(user.person_id).map((x) => `${x.platform}:${x.handle}`).sort()
}

describe("audit fixes: agent logic", { concurrency: 1 }, () => {
  it("'intro me to …' is the sender's own ask, not an on-the-spot intro", async () => {
    assert.equal(SPOT_COMMAND.test("intro me to Davies"), false)
    assert.equal(SPOT_COMMAND.test("introduce me to @davies.stanos"), false)
    assert.equal(SPOT_COMMAND.test("intro myself and Maya"), false)
    assert.equal(SPOT_COMMAND.test("intro Alice and Maya"), true)
    assert.equal(SPOT_COMMAND.test("intro melissa and maya"), true)
    const h = await signedUp()
    assert.doesNotMatch(replyOf(await text(h, "intro me to Davies", "spot-me")), /couldn't find me/i)
  })

  it("only an explicit 'my …' text edits the user's own handle", async () => {
    const h = await signedUp()
    const before = handlesOf(h)
    assert.deepEqual(before, ["instagram:alexplans", "x:alexplans_x"])
    for (const [i, body] of ["instagram.com/glambyjess", "x @davies", "ig is down", "x factor", "my ig is down"].entries()) {
      const reply = replyOf(await text(h, body, `bare-${i}`))
      assert.doesNotMatch(reply, /^Got it: /, body)
      assert.deepEqual(handlesOf(h), before, body)
    }
    assert.match(replyOf(await text(h, "my ig is @alex.new", "own-1")), /^Got it: Instagram @alex\.new/)
    assert.match(replyOf(await text(h, "my x: @alex_x2", "own-2")), /^Got it: X @alex_x2/)
    assert.match(replyOf(await text(h, "change my instagram to instagram.com/alexthird", "own-3")), /^Got it: Instagram @alexthird/)
    assert.deepEqual(handlesOf(h), ["instagram:alexthird", "x:alex_x2"])
  })

  it("tells the model who the user is", async () => {
    const h = await signedUp()
    const user = h.store.findUserByPhone(ALEX)!
    const about = await aboutUser(h.store, user.id, new Date("2026-12-05T15:00:00Z"))
    assert.match(about, /First name: Alex/)
    assert.match(about, /instagram @alexplans/)
    assert.match(about, /x @alexplans_x/)
    assert.match(about, /Signed up: yes/)
    assert.match(about, /Network size: \d+ people/)
    assert.match(about, /Today: 2026-12-05/)
    let system = ""
    await runAgent({ store: h.store, userId: user.id, chatId: h.store.findChatByLinqId(`chat-${ALEX}`)!.id, model: async (input) => { system = input.system; return "ok" } })
    assert.match(system, /About this user/)
    assert.match(system, /Only promise to text back later/)
  })

  it("hands a tool error back to the model, times the request out, and drops needs_clarification", async () => {
    const original = console.error
    console.error = () => undefined
    const bodies: Array<{ messages: Array<{ role: string; content: string | null }> }> = []
    const model = openAIModel("m", "k", "https://example.test/v1", async (_url, init) => {
      assert.ok(init?.signal, "the model fetch has a timeout signal")
      const body = JSON.parse(String(init?.body))
      bodies.push(body)
      if (bodies.length === 1) return Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "search_people", arguments: "{\"query\":\"x\"}" } }] } }] })
      return Response.json({ choices: [{ message: { content: "That search didn't work. Try again?" } }] })
    })
    const reply = await model({
      system: "rules",
      messages: [{ role: "user", content: "find makeup artists" }],
      goal: { kind: "intro", needs_clarification: "Who are you trying to reach?", criteria: { niche: ["makeup"] } },
      async callTool() { throw new Error("apify down") },
    }).finally(() => { console.error = original })
    assert.equal(reply, "That search didn't work. Try again?")
    const tool = bodies[1].messages.find((m) => m.role === "tool")
    assert.match(tool?.content ?? "", /"error":"search_people failed: apify down"/)
    const system = bodies[0].messages[0].content ?? ""
    assert.match(system, /makeup/)
    assert.doesNotMatch(system, /needs_clarification|Who are you trying to reach/)
    assert.deepEqual(goalHint({ kind: "intro", needs_clarification: "?" }), { kind: "intro" })
    assert.equal(goalHint(undefined), undefined)
  })

  it("a failed agent turn on Linq texts a fallback once, and the retry is a duplicate", async () => {
    const h = await signedUp()
    process.env.STANOS_MODEL = "openai:test-model"
    delete process.env.OPENAI_API_KEY
    const original = console.error
    console.error = () => undefined
    try {
      const result = await text(h, "find me a toronto photographer for a shoot", "boom")
      assert.equal(replyOf(result), "Sorry, I hit a snag. Try that again in a moment?")
      assert.equal(h.sent.filter((line) => line.endsWith("Sorry, I hit a snag. Try that again in a moment?")).length, 1)
      assert.equal((await text(h, "find me a toronto photographer for a shoot", "boom")).status, "duplicate")
      assert.equal(h.sent.filter((line) => line.includes("hit a snag")).length, 1)
    } finally {
      console.error = original
    }
  })

  it("more ways to say yes, as whole messages only", () => {
    for (const yes of ["do it", "send it", "go ahead", "yes please", "let's do it", "👍"]) assert.equal(shortReply(yes), "yes", yes)
    // Bare acknowledgements never approve: they could answer an older proposal.
    for (const ack of ["ok", "Okay!", "sounds good"]) assert.notEqual(shortReply(ack), "yes", ack)
    for (const other of ["ok but not priya", "go ahead and find someone else", "sounds good, who else?"]) assert.equal(shortReply(other), null, other)
  })
})
