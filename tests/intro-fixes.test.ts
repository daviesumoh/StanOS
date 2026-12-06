// Intro and card fixes from the pre-demo audit: a card scan while the owner is mid-ask, group
// creation that fails or is blocked, a private decline on the card page, SEND and a YES that
// could mean two things, the PREVIEW hint, the job runner, and a direct ask that expires.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES, BOB] = ["luke@example.com", "+14165550002", "+14165550003", "+14165550092"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

type Msg = { messageId: string; chatId: string }

async function team(opts: { group?: (phones: string[], text: string) => Promise<Msg> } = {}) {
  const { createMemoryStore } = await import("@/lib/db/memory")
  const { handleInbound } = await import("@/lib/gateway/handle-inbound")
  const store = createMemoryStore()
  const out: string[] = []
  const groups: string[][] = []
  const send = async (to: string, text: string): Promise<Msg> => { out.push(`${to}: ${text}`); return { messageId: `m${out.length}`, chatId: `c-${to}` } }
  const group = opts.group ?? (async (phones: string[], text: string): Promise<Msg> => { groups.push(phones); out.push(`group: ${text}`); return { messageId: "g", chatId: `g${groups.length}` } })
  let n = 0
  const now = new Date()
  const say = async (from: string, text: string) => {
    const id = `e${++n}`
    const r = await handleInbound({ store, deliveryId: id, send, group, now, message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: now.toISOString() } })
    return r.status === "replied" ? r.reply : `(${r.status})`
  }
  const signUp = async (who: string, phone: string) => {
    await say(phone, `${who}.user@example.com`)
    await say(phone, "correct-horse")
    await say(phone, `ig @${who}.stanos x @${who}_x`)
  }
  return { store, out, groups, send, group, say, signUp, now }
}

describe("intro fixes", () => {
  // First: later tests add ties (Davies knows Luke) that would give this ask another path.
  it("7: a direct ask that expires with no other path tells the requester", async () => {
    const { expireDue } = await import("@/lib/intros/flow")
    const t = await team()
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN]]) await t.signUp(who, phone)
    await t.say(ROHAN, "I want to meet @luke.stanos")
    await t.say(ROHAN, "yes")
    const later = new Date(t.now.getTime() + 4 * 86_400_000)
    assert.equal(await expireDue(t.store, later, { send: t.send, group: t.group }), 1)
    assert.ok(t.out.some((l) => l === `${ROHAN}: No answer from Luke, so I've closed that one.`), t.out.join("\n"))
  })

  it("4b/5: a YES while asked for an intro AND holding a fresh proposal asks which one; 1 and 2 pick", async () => {
    const t = await team()
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN], ["davies", DAVIES]]) await t.signUp(who, phone)
    assert.match(await t.say(LUKE, "I want to meet @davies.stanos"), /Rohan[^]*YES or NO, or PREVIEW to see the message first\./)
    assert.match(await t.say(LUKE, "yes"), /Asking Rohan/)
    assert.match(await t.say(ROHAN, "I want to meet @luke.stanos"), /YES or NO/)
    assert.equal(await t.say(ROHAN, "yes"), "Which one? Reply 1 for Luke's intro, or 2 for your ask to Luke.")
    const intros = await t.store.listIntros()
    assert.ok(intros.some((i) => i.status === "asking_friend"), "Luke's ask is still waiting on Rohan")
    assert.ok(intros.some((i) => i.status === "proposed"), "Rohan's own proposal untouched")
    // 1: answers Luke's ask (Davies is asked next); Rohan's own proposal stays.
    assert.match(await t.say(ROHAN, "1"), /I'll ask Davies|has another ask open/)
    assert.ok(t.out.some((l) => l.startsWith(`${DAVIES}: `) && /Luke/.test(l)), t.out.join("\n"))
    // With Luke's ask answered, a YES is plainly for his own proposal.
    assert.match(await t.say(ROHAN, "yes"), /Asking Luke|already has an open ask/)
  })

  it("4b: 2 answers the user's own proposal and leaves the other ask open", async () => {
    const t = await team()
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN], ["davies", DAVIES]]) await t.signUp(who, phone)
    await t.say(LUKE, "I want to meet @davies.stanos")
    await t.say(LUKE, "yes")
    await t.say(ROHAN, "I want to meet @luke.stanos")
    assert.match(await t.say(ROHAN, "yes"), /^Which one\?/)
    await t.say(ROHAN, "2")
    const intros = await t.store.listIntros()
    assert.ok(intros.some((i) => i.status === "asking_friend" && i.friend_answer == null), "Luke's ask still open")
    assert.ok(!intros.some((i) => i.status === "proposed" && i.target_id === intros.find((x) => x.status === "asking_friend")?.user_id), "proposal answered")
    assert.ok(!t.out.some((l) => l.startsWith(`${DAVIES}: `) && /Luke/.test(l)), "Davies wasn't asked")
  })

  it("4a: only an exact SEND sends a draft in review", async () => {
    const t = await team()
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN], ["davies", DAVIES]]) await t.signUp(who, phone)
    await t.say(LUKE, "I want to meet @davies.stanos")
    assert.match(await t.say(LUKE, "PREVIEW"), /Reply SEND/)
    await t.say(LUKE, "send it with a note that we met at the rink")
    assert.ok((await t.store.listIntros()).some((i) => i.status === "reviewing"), t.out.join("\n") + JSON.stringify(await t.store.listIntros()))
    assert.ok(!t.out.some((l) => l.startsWith(`${ROHAN}: `) && /Luke/.test(l)), "Rohan not asked yet")
    assert.match(await t.say(LUKE, "SEND!"), /Asking Rohan/)
  })

  it("1: a scan of a plain card works while the owner is mid-ask", async () => {
    const t = await team()
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN]]) await t.signUp(who, phone)
    await t.say(ROHAN, "I want to meet @luke.stanos")
    await t.say(ROHAN, "yes")
    assert.ok((await t.store.listIntros()).some((i) => i.status === "asking_target"), "Luke has an open ask")
    const code = (await t.say(LUKE, "my card")).match(/\/c\/([A-Z0-9]{6})/)![1]
    await t.say(BOB, `Hi StanOS! Luke's card: ${code}`)
    assert.match(await t.say(BOB, "Bob"), /^Nice to meet you, Bob! You're in a group with Bob, Luke/)
    assert.deepEqual(new Set(t.groups[0]), new Set([BOB, LUKE]))
  })

  for (const [label, group] of [
    ["throws", async (): Promise<Msg> => { throw new Error("linq down") }],
    ["is blocked", async (phones: string[]): Promise<Msg> => ({ messageId: "blocked-x", chatId: `blocked-group-${phones.join("-")}` })],
  ] as const) {
    it(`2: when the group ${label}, each person gets the others' numbers and the intro is connected`, async () => {
      const BOB = label === "throws" ? "+14165550093" : "+14165550094"
      const t = await team({ group })
      await t.signUp("luke", LUKE)
      const code = (await t.say(LUKE, "my card")).match(/\/c\/([A-Z0-9]{6})/)![1]
      await t.say(BOB, `Hi StanOS! Luke's card: ${code}`)
      const r = await t.say(BOB, "Bob")
      assert.doesNotMatch(r, /You're in a group/)
      assert.match(r, /couldn't start a group chat/)
      assert.ok(t.out.some((l) => l.startsWith(`${BOB}: `) && l.includes(`Luke: ${LUKE}`)), t.out.join("\n"))
      assert.ok(t.out.some((l) => l.startsWith(`${LUKE}: `) && l.includes(`Bob: ${BOB}`)), t.out.join("\n"))
      assert.equal((await t.store.listIntros()).find((i) => i.id.startsWith("card-"))?.status, "connected")
    })
  }

  it("2: an on-the-spot intro whose group is blocked shares numbers instead", async () => {
    const t = await team({ group: async (phones) => ({ messageId: "blocked-x", chatId: `blocked-group-${phones.join("-")}` }) })
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN], ["davies", DAVIES]]) await t.signUp(who, phone)
    assert.match(await t.say(ROHAN, "intro luke and davies"), /^Asking/)
    await t.say(LUKE, "yes")
    const last = await t.say(DAVIES, "yes")
    assert.doesNotMatch(last, /You're in a group/)
    assert.match(last, new RegExp(`Text Luke: ${LUKE.replace(/[.+]/g, "\\$&")}`))
    assert.ok(t.out.some((l) => l.startsWith(`${LUKE}: `) && l.includes(DAVIES)), t.out.join("\n"))
  })

  it("3: the card page keeps a decline private until the owner says TELL; 6: web sign-ups have no textable phone", async () => {
    const { makeCard } = await import("@/lib/cards/cards")
    const { joinCard, answerCard, view } = await import("@/lib/cards/web")
    const { network } = await import("@/lib/tools/network-data")
    const { fixturePerson } = await import("@/lib/directory")
    const t = await team()
    await t.signUp("luke", LUKE)
    const luke = (await t.store.findUserByPhone(LUKE))!
    const davies = network.users.find((u) => u.phone === DAVIES)!
    const card = makeCard(t.store, luke, davies.person_id)
    const joined = await joinCard(t.store, card.code, { name: "Alice", phone: "416-555-0091" })
    assert.ok(joined.ok)
    if (!joined.ok) return
    await answerCard(t.store, joined.token, true, { send: t.send, group: t.group })
    const alice = network.users.find((u) => u.phone?.startsWith("web:") && u.name === "Alice")!
    assert.equal(fixturePerson(alice.person_id)?.phone, null, "a web: handle is never a number to text")
    await t.say(DAVIES, "no")
    assert.equal(((await view(t.store, joined.token)) as { status: string }).status, "asking", "Davies was told his answer stays private")
    assert.match(await t.say(LUKE, "TELL"), /^Done/)
    assert.equal(((await view(t.store, joined.token)) as { status: string }).status, "closed")
  })

  it("6: the runner asks the target (not the friend again) for an approved card intro, and one bad intro doesn't block the rest", async () => {
    const { blankIntro } = await import("@/lib/intros/flow")
    const { runDue } = await import("@/lib/jobs/runner")
    const { network } = await import("@/lib/tools/network-data")
    const t = await team()
    for (const [who, phone] of [["luke", LUKE], ["rohan", ROHAN], ["davies", DAVIES]]) await t.signUp(who, phone)
    const [rohan, davies] = [ROHAN, DAVIES].map((p) => network.users.find((u) => u.phone === p)!)
    const lukeRow = (await t.store.findUserByPhone(LUKE))!
    const stamp = t.now.toISOString()
    const req = await t.store.insertRequest({ userId: lukeRow.id, text: "x" })
    // A broken one first: sending its draft throws.
    await t.store.insertIntro({ ...blankIntro({ id: "bad", userId: lukeRow.id, requestId: req.id, path: { intro_id: "", friend_id: null, target_id: rohan.person_id, score: 1, reason: "r" } }), status: "approved", user_yes_at: stamp, draft: "boom" })
    await t.store.insertIntro({ ...blankIntro({ id: "card-x", userId: lukeRow.id, requestId: req.id, path: { intro_id: "", friend_id: rohan.person_id, target_id: davies.person_id, score: 1, reason: "r" } }), status: "approved", user_yes_at: stamp, friend_asked_at: stamp, friend_answer: "yes", draft: "Hi Davies, card ask" })
    const send = async (to: string, text: string): Promise<Msg> => { if (text === "boom") throw new Error("send failed"); return t.send(to, text) }
    await runDue(t.store, { send, group: t.group }, t.now)
    assert.ok(t.out.some((l) => l === `${DAVIES}: Hi Davies, card ask`), t.out.join("\n"))
    assert.ok(!t.out.some((l) => l.startsWith(`${ROHAN}: Hi Davies`)))
    assert.equal((await t.store.findIntro("card-x"))?.status, "asking_target")
  })

})
