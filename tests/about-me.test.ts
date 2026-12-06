// About me and sharing (lib/account/about-me.ts): the texts that set them, and what intros say
// about the requester at each level.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165550001", "+14165550002", "+14165550003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.STANOS_SEND_ONLY_TO
delete process.env.LINQ_API_KEY

async function setup() {
  const { createMemoryStore } = await import("@/lib/db/memory")
  const { handleInbound } = await import("@/lib/gateway/handle-inbound")
  const { fixtureUserByPhone } = await import("@/lib/directory")
  const { blankIntro } = await import("@/lib/intros/flow")
  const { clearCache } = await import("@/lib/cache")
  clearCache("about-me"); clearCache("share-level")
  const store = createMemoryStore()
  const send = async () => ({ messageId: `m${Math.random()}`, chatId: "c" })
  const group = async () => ({ messageId: "g", chatId: "g" })
  let n = 0
  const say = async (from: string, text: string) => {
    const id = `about-${++n}`
    const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
    return r.status === "replied" ? r.reply : `(${r.status})`
  }
  await say(LUKE, "about me")
  const luke = (await store.findUserByPhone(LUKE))!
  const rohan = fixtureUserByPhone(ROHAN)!.personId
  const davies = fixtureUserByPhone(DAVIES)!.personId
  const intro = blankIntro({ id: "00000000-0000-4000-a000-0000000000a1", userId: luke.id, requestId: "none", path: { friend_id: rohan, target_id: davies, score: 1, reason: "you DMed Davies" } as never })
  intro.request_id = null as never
  return { store, say, luke, rohan, davies, intro }
}

describe("about me", () => {
  it("texts: set, show, clear, and share less / more step the level", async () => {
    const { cacheGet } = await import("@/lib/cache")
    const { say, luke } = await setup()
    // A researched bio isn't "theirs": asks only use the user's own words.
    assert.match(await say(LUKE, "about me"), /^You haven't written an about you yet \(asks only use your own words\)\. .*Sharing: name \+ about me\./)
    assert.equal(await say(LUKE, "about me: I build <b>StanOS</b>, warm intros over iMessage."), "Saved. I'll tell people: \"I build bStanOS/b, warm intros over iMessage.\".")
    assert.equal(cacheGet("about-me", luke.person_id), "I build bStanOS/b, warm intros over iMessage.")
    assert.match(await say(LUKE, "About me?"), /I tell people: "I build bStanOS\/b/)
    assert.match(await say(LUKE, "share more"), /^Now it's your name, your about me, and how you know the friend/)
    assert.match(await say(LUKE, "share more"), /^You're already sharing the most/)
    await say(LUKE, "share less")
    assert.match(await say(LUKE, "share less"), /^Now it's just your name/)
    assert.equal(await say(LUKE, "share less"), "You're already on just your name.")
    assert.match(await say(LUKE, "about me: hockey analytics"), /You're on just your name, so I won't share it until you text "share more"/)
    assert.match(await say(LUKE, "about me: clear"), /^Cleared/)
    assert.match(await say(LUKE, "about me"), /^You haven't written an about you yet/)
    assert.match(await say(LUKE, "what do you know about me"), /About you: not set\. Sharing in intros: just my name\./)
    // Not a command: a request that happens to start with "about".
    const { ABOUT_COMMAND } = await import("@/lib/account/about-me")
    assert.equal(ABOUT_COMMAND.test("about meeting Davies"), false)
  })

  it("intros follow the level: name only at 1, about me at 2, the tie at 3", async () => {
    const { setAboutMe, setShareLevel } = await import("@/lib/account/about-me")
    const { addConnection } = await import("@/lib/tools/network-data")
    const { targetAskText } = await import("@/lib/intros/wording")
    const { briefs } = await import("@/lib/intros/brief")
    const { store, luke, rohan, intro } = await setup()
    addConnection({ user_id: luke.id, person_id: rohan, source: "manual", met_count: 1 })

    // Default (2), no about me written: the ask is as before (no researched bio); the heads-up keeps it.
    setShareLevel(luke.id, 2)
    assert.equal(await targetAskText(store, intro, "Luke"), "Hi Davies, Rohan wants to introduce you to Luke. Want me to put you in a group chat? YES or NO.")
    assert.match((await briefs(store, intro)).toTarget ?? "", /^Heads-up: Luke \(Builds StanOS\. Hockey and basketball analytics\) is keen to connect\. Rohan vouched for them\. Opener: ask Luke about StanOS\.$/)

    // Their own words, at 2: in the ask and the heads-up. No tie.
    setAboutMe(luke.person_id, "I run hockey analytics for junior teams. Also StanOS.")
    const ask2 = await targetAskText(store, intro, "Luke")
    assert.equal(ask2, "Hi Davies, Rohan wants to introduce you to Luke (I run hockey analytics for junior teams). Want me to put you in a group chat? YES or NO.")
    const brief2 = (await briefs(store, intro)).toTarget ?? ""
    assert.match(brief2, /^Heads-up: Luke \(I run hockey analytics for junior teams\. Also StanOS\) is keen to connect\. Rohan vouched for them\. Opener: ask Luke about hockey analytics for junior teams\.$/)
    assert.doesNotMatch(brief2 + ask2, /have met|DMed/)

    // 3: plus how Luke knows Rohan. Kinds only.
    setShareLevel(luke.id, 3)
    assert.match(await targetAskText(store, intro, "Luke"), /\(I run hockey analytics for junior teams\)\. Luke and Rohan have met\. Want me/)
    assert.match((await briefs(store, intro)).toTarget ?? "", /Rohan vouched for them\. Luke and Rohan have met\./)

    // 1: just the name. No about me, no researched bio, no opener, no tie.
    setShareLevel(luke.id, 1)
    assert.equal(await targetAskText(store, intro, "Luke"), "Hi Davies, Rohan wants to introduce you to Luke. Want me to put you in a group chat? YES or NO.")
    const brief1 = (await briefs(store, intro)).toTarget ?? ""
    assert.equal(brief1, "Heads-up: Luke is keen to connect. Rohan vouched for them.")
    setShareLevel(luke.id, 2)
  })
})

describe("web save", () => {
  it("checks what the page sends", async () => {
    const { parseAboutUpdate } = await import("@/lib/account/about-me")
    assert.deepEqual(parseAboutUpdate({ about: "I make videos", level: 3 }), { about: "I make videos", level: 3 })
    assert.deepEqual(parseAboutUpdate({ level: 1 }), { level: 1 })
    assert.ok("error" in parseAboutUpdate({ level: 4 }))
    assert.ok("error" in parseAboutUpdate({ level: "2" }))
    assert.ok("error" in parseAboutUpdate({ about: 5 }))
    assert.ok("error" in parseAboutUpdate({ about: "x".repeat(281) }))
    assert.ok("error" in parseAboutUpdate([]))
    assert.ok("error" in parseAboutUpdate({}))
  })
})

describe("about me is scrubbed", () => {
  it("drops links, domains, emails and phone numbers", async () => {
    const { cleanAbout } = await import("@/lib/account/about-me")
    assert.equal(cleanAbout("I make videos. Visit evil.example/login now"), "I make videos. Visit now")
    assert.equal(cleanAbout("DM me at https://x.co/a or me@mail.com or +1 (416) 555-0123"), "DM me at or or")
    assert.equal(cleanAbout("Hockey analytics in Toronto"), "Hockey analytics in Toronto")
  })
})
