// Auth audit fixes: unverified web numbers can't take over a text thread, sign-up keeps a first
// request and reads names and card-style handles, "web login" is strict and never stored, X DMs
// need only the X handle, and login/sign-up refuse cross-site form posts.
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"

process.env.STANOS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "stanos-authfix-"))
delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY
delete process.env.COMPOSIO_API_KEY

/** Accounts made after the cutoff get no grandfathered link; tests pin the time either side. */
const AFTER = "2026-12-07T00:00:00.000Z", BEFORE = "2026-12-01T00:00:00.000Z"
async function made(input: { name: string; email: string; password: string; phone: string }, createdAt = AFTER) {
  const { readFile, writeFile } = await import("node:fs/promises")
  const { createAccount } = await import("@/lib/auth/store")
  const user = await createAccount(input)
  const file = path.join(process.env.STANOS_DATA_DIR!, "accounts.json")
  const data = JSON.parse(await readFile(file, "utf8")) as { accounts: { id: string; createdAt: string }[] }
  data.accounts.find((a) => a.id === user.id)!.createdAt = createdAt
  await writeFile(file, JSON.stringify(data))
  return user
}

async function setup() {
  const { getStore } = await import("@/lib/db/memory")
  const { handleInbound } = await import("@/lib/gateway/handle-inbound")
  const store = getStore()
  const send = async () => ({ messageId: "m", chatId: "c" })
  let n = 0
  const say = async (from: string, text: string) => {
    const id = `af${++n}-${Math.random()}`
    const r = await handleInbound({ store, deliveryId: id, send, group: send, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
    return r.status === "replied" ? r.reply : ""
  }
  return { store, say }
}

describe("web sign-up can't take over a text thread", () => {
  it("a web account with someone else's number sees nothing and changes nothing", async () => {
    const { store, say } = await setup()
    const { createAccount } = await import("@/lib/auth/store")
    const { accountActivity, linkMessagingAccount, messagingUserFor, CONNECT_BY_TEXT } = await import("@/lib/account/activity")
    const victim = "+14165550201"
    await say(victim, "hi"); await say(victim, "Vic Tim"); await say(victim, "vic@example.com"); await say(victim, "skip")
    const before = await store.findUserByPhone(victim)
    assert.equal(before?.email, "vic@example.com")

    const attacker = await made({ name: "Mallory", email: "mal@example.com", password: "attacker-pass-1", phone: victim })
    assert.deepEqual(await messagingUserFor(attacker), { row: null, refused: true, proven: false })
    assert.equal(await linkMessagingAccount(attacker), null)
    const after = await store.findUserByPhone(victim)
    assert.equal(after?.email, "vic@example.com")
    assert.equal(after?.password_hash ?? null, before?.password_hash ?? null)
    const activity = await accountActivity(attacker)
    assert.equal(activity.threads.length, 0)
    assert.equal(activity.connect, CONNECT_BY_TEXT)
  })

  it("a thread with messages but no email is still refused", async () => {
    const { say } = await setup()
    const { createAccount } = await import("@/lib/auth/store")
    const { messagingUserFor } = await import("@/lib/account/activity")
    const victim = "+14165550202"
    await say(victim, "hi")
    const attacker = await made({ name: "Mallory", email: "mal2@example.com", password: "attacker-pass-1", phone: victim })
    assert.equal((await messagingUserFor(attacker)).refused, true)
  })

  it("web sign-up never makes a text user for a number nobody texted from", async () => {
    const { store } = await setup()
    const { createAccount } = await import("@/lib/auth/store")
    const { linkMessagingAccount, accountActivity } = await import("@/lib/account/activity")
    const phone = "+14165550203"
    const web = await made({ name: "Wen", email: "wen@example.com", password: "web-only-pass", phone })
    assert.equal(await linkMessagingAccount(web), null)
    assert.equal((await store.findUserByPhone(phone)) ?? null, null)
    assert.equal((await accountActivity(web)).connect, undefined)
  })

  it("the same email links; a web account claimed by texting \"web login\" links", async () => {
    const { store, say } = await setup()
    const { createAccount } = await import("@/lib/auth/store")
    const { linkMessagingAccount, messagingUserFor } = await import("@/lib/account/activity")
    // Same email as the text sign-up: only trusted for an account from before the cutoff (or a
    // provider-verified email), so a new account can't use a victim's known email.
    const a = "+14165550204"
    await say(a, "hi"); await say(a, "Ana"); await say(a, "ana@example.com"); await say(a, "skip")
    const copycat = await made({ name: "Ana", email: "ana@example.com", password: "ana-web-pass", phone: a })
    assert.equal((await messagingUserFor(copycat)).refused, true)
    const a2 = "+14165550214"
    await say(a2, "hi"); await say(a2, "Ann"); await say(a2, "ann@example.com"); await say(a2, "skip")
    const same = await made({ name: "Ann", email: "ann@example.com", password: "ann-web-pass", phone: a2 }, BEFORE)
    assert.equal((await linkMessagingAccount(same))?.id, (await store.findUserByPhone(a2))?.id)
    // Web first with one email, text sign-up without it: refused until the number claims it.
    const b = "+14165550205"
    const web = await made({ name: "Bo", email: "bo@example.com", password: "bo-web-pass1", phone: b })
    await say(b, "hi"); await say(b, "Bo"); await say(b, "skip"); await say(b, "skip")
    assert.equal((await messagingUserFor(web)).refused, true)
    assert.match(await say(b, "web login"), /What email/)
    assert.match(await say(b, "bo@example.com"), /connected now/)
    assert.equal((await messagingUserFor(web)).row?.id, (await store.findUserByPhone(b))?.id)
  })
})

describe("grandfathered links and unproven rows", () => {
  it("a web account from before the cutoff keeps its thread, without overwriting its email", async () => {
    const { store, say } = await setup()
    const { linkMessagingAccount, accountActivity } = await import("@/lib/account/activity")
    const me = "+14165550230"
    await say(me, "hi"); await say(me, "Luke"); await say(me, "skip"); await say(me, "skip")
    const web = await made({ name: "Luke", email: "luke@example.com", password: "luke-web-pass", phone: me }, BEFORE)
    const row = await linkMessagingAccount(web)
    assert.equal(row?.id, (await store.findUserByPhone(me))?.id)
    assert.ok((await accountActivity(web)).threads.length > 0)
    const after = (await store.findUserByPhone(me))!
    assert.equal(after.email ?? null, null)
    assert.equal(after.password_hash ?? null, null)
  })

  it("a pre-cutoff web account that switches to someone else's phone loses the grandfathered link", async () => {
    const { say } = await setup()
    const { messagingUserFor } = await import("@/lib/account/activity")
    const { updateProfile } = await import("@/lib/auth/store")
    const victim = "+14165550232", mine = "+14165550233"
    await say(victim, "hi"); await say(victim, "Vic"); await say(victim, "skip"); await say(victim, "skip")
    const web = await made({ name: "Mal", email: "mal-switch@example.com", password: "mal-web-pass", phone: mine }, BEFORE)
    const moved = (await updateProfile(web.id, { phone: victim }))!
    const r = await messagingUserFor(moved)
    assert.ok(!r.row || r.refused, "phone changed after the cutoff: no grandfathered thread")
  })

  it("an empty text user linked by a new web account gets no email or password", async () => {
    const { store } = await setup()
    const { linkMessagingAccount } = await import("@/lib/account/activity")
    const me = "+14165550231"
    await store.createUser({ phone: me })
    const web = await made({ name: "Nia", email: "nia@example.com", password: "nia-web-pass", phone: me })
    assert.ok(await linkMessagingAccount(web))
    const row = (await store.findUserByPhone(me))!
    assert.equal(row.email ?? null, null)
    assert.equal(row.password_hash ?? null, null)
  })

  it("a fresh web sign-up is told to text first, not redirected", async () => {
    const { connectProblem, CONNECT_BY_TEXT } = await import("@/lib/account/activity")
    const fresh = await made({ name: "Fay", email: "fay@example.com", password: "fay-web-pass", phone: "+14165550232" })
    assert.equal(connectProblem(fresh), CONNECT_BY_TEXT)
    assert.match(CONNECT_BY_TEXT, /Text Moot from your number first/)
    assert.equal(connectProblem({ ...fresh, profile: { ...fresh.profile, phone: "" } }), null)
  })
})

describe("text sign-up", () => {
  it("keeps a stranger's first request and answers it once sign-up is done", async () => {
    const { store, say } = await setup()
    const me = "+14165550210"
    assert.match(await say(me, "Can you intro me to a VC in SF?"), /what's your name/i)
    assert.match(await say(me, "Sam"), /Nice to meet you, Sam! Got it, I'll get on your ask once you're set up\. What's your email/)
    await say(me, "skip")
    const done = await say(me, "skip")
    assert.match(done, /You're set\.[\s\S]*Now, your ask:/)
    const user = (await store.findUserByPhone(me))!
    const requests = (await store.snapshot()).requests.filter((r) => r.user_id === user.id)
    assert.equal(requests.filter((r) => r.text === "Can you intro me to a VC in SF?").length, 1)
  })

  it("reads names after greetings and refuses greetings as names", async () => {
    const { nameIn } = await import("@/lib/auth/signup-turn")
    for (const greeting of ["hi stan", "Hey there", "Yo Moot", "Yo StanOS", "hello", "stanos", "moot", "Good morning"]) assert.equal(nameIn(greeting), null, greeting)
    assert.equal(nameIn("Sam here"), "Sam")
    assert.equal(nameIn("it's Dana"), "Dana")
    assert.equal(nameIn("I'm Lee Park."), "Lee Park")
    assert.equal(nameIn("my name is Ana"), "Ana")
    assert.equal(nameIn("Can you intro me to a VC in SF?"), null)
    assert.equal(nameIn("web login"), null)
    assert.equal(nameIn("Hey there, I'm Sam"), "Sam")
    assert.equal(nameIn("hi stan, it's Dana!"), "Dana")
  })

  it("only saves a first text that's an ask, not small talk", async () => {
    const { continueSignup } = await import("@/lib/auth/signup-turn")
    const empty = { name: null, email: null, hasPassword: false, handles: [] }
    for (const talk of ["Hey there how are you doing", "who are you and what do you do"]) {
      const r = continueSignup(empty, talk)
      assert.ok(!r.done && !r.pendingRequest, talk)
    }
    const ask = continueSignup(empty, "I need a designer in Toronto")
    assert.ok(!ask.done && ask.pendingRequest === "I need a designer in Toronto")
  })

  it("two bare handles at the email step are Instagram then X, as the card asks", async () => {
    const { continueSignup } = await import("@/lib/auth/signup-turn")
    const state = { name: "Sam", email: null, hasPassword: false, handles: [] }
    const two = continueSignup(state, "@sam.ig and @samx")
    assert.ok(!two.done)
    assert.deepEqual(!two.done && two.handles, [{ platform: "instagram", handle: "sam.ig" }, { platform: "x", handle: "samx" }])
    const one = continueSignup(state, "@sam")
    assert.ok(!one.done && one.askApp === "sam" && one.emailSkipped)
  })
})

describe("web login over text", () => {
  it("needs the exact phrase, a one-word password, can be cancelled, and never stores the password", async () => {
    const { store, say } = await setup()
    const me = "+14165550220"
    await say(me, "hi"); await say(me, "Lee"); await say(me, "lee2@example.com"); await say(me, "skip")
    assert.doesNotMatch(await say(me, "web"), /password/)
    assert.match(await say(me, "web login"), /password for lee2@example\.com/)
    assert.match(await say(me, "two words here"), /no spaces/)
    assert.match(await say(me, "nevermind"), /no web login/)
    assert.match(await say(me, "web login"), /password/)
    assert.match(await say(me, "secret-pass-123"), /^Done\./)
    const user = (await store.findUserByPhone(me))!
    const bodies = (await store.snapshot()).messages.map((m) => m.body)
    assert.ok(!bodies.some((b) => b.includes("secret-pass-123") || b.includes("two words here")))
    assert.ok(bodies.includes("[password]"))
    assert.ok(bodies.includes("nevermind"))
    assert.ok(user.password_hash)
  })

  it("doesn't say Done when the email already has another web login", async () => {
    const { say } = await setup()
    const { createAccount } = await import("@/lib/auth/store")
    await made({ name: "Other", email: "taken@example.com", password: "other-pass-1", phone: "+14165550299" })
    const me = "+14165550221"
    await say(me, "hi"); await say(me, "Tae"); await say(me, "skip"); await say(me, "skip")
    await say(me, "web login")
    assert.match(await say(me, "taken@example.com"), /already has a web login/)
  })

  it("an X user gets a web account with no phone", async () => {
    const { store, say } = await setup()
    const { authenticate } = await import("@/lib/auth/store")
    const me = "x:777"
    await say(me, "hi"); await say(me, "skip")
    await store.updateUser((await store.findUserByPhone(me))!.id, { name: "Xavi" })
    await say(me, "web login")
    await say(me, "xavi@example.com")
    assert.match(await say(me, "xavi-pass-123"), /^Done\./)
    const account = await authenticate("xavi@example.com", "xavi-pass-123")
    assert.equal(account?.profile.phone, "")
  })
})

describe("X DM onboarding", () => {
  it("the X handle is enough; one @handle is Instagram; typed input never replaces X", async () => {
    const { store, say } = await setup()
    const me = "x:888"
    assert.match(await say(me, "hi"), /got your X[\s\S]*Instagram too/)
    const user = (await store.findUserByPhone(me))!
    await store.setHandles(user.person_id, [{ platform: "x", handle: "realx" }])
    assert.match(await say(me, "@myig @fakex"), /^On it/)
    const handles = await store.listHandles(user.person_id)
    assert.ok(handles.some((h) => h.platform === "x" && h.handle === "realx"))
    assert.ok(!handles.some((h) => h.handle === "fakex"))
    assert.ok(handles.some((h) => h.platform === "instagram" && h.handle === "myig"))
  })

  it("SKIP moves on", async () => {
    const { store, say } = await setup()
    const me = "x:889"
    await say(me, "hi")
    const user = (await store.findUserByPhone(me))!
    await store.setHandles(user.person_id, [{ platform: "x", handle: "skipper" }])
    assert.match(await say(me, "skip"), /No problem/)
    assert.ok((await store.findUserByPhone(me))?.socials_skipped)
  })
})

describe("login and sign-up refuse cross-site form posts", () => {
  it("needs JSON or a same-origin Origin", async () => {
    const { crossSiteProblem } = await import("@/lib/auth/csrf")
    const form = (headers: Record<string, string>) => new Request("https://stanos.example/api/auth/login", { method: "POST", headers: { host: "stanos.example", ...headers }, body: "x" })
    assert.equal(crossSiteProblem(form({ "content-type": "text/plain" }))?.status, 415)
    assert.equal(crossSiteProblem(form({ "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" }))?.status, 415)
    assert.equal(crossSiteProblem(form({ "content-type": "application/json; charset=utf-8" })), null)
    assert.equal(crossSiteProblem(form({ "content-type": "text/plain", origin: "https://stanos.example" })), null)
    const { POST } = await import("@/app/api/auth/login/route")
    const refused = await POST(new Request("https://stanos.example/api/auth/login", { method: "POST", headers: { "content-type": "text/plain", host: "stanos.example", origin: "https://evil.example" }, body: JSON.stringify({ email: "a@b.co", password: "whatever-1" }) }))
    assert.equal(refused.status, 415)
  })
})
