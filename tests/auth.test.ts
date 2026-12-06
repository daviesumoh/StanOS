import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it } from "node:test"
import { isGatedPath, safeNext } from "@/lib/auth/paths"
import { openSession, sealSession } from "@/lib/auth/session"
import { EmailTakenError, PhoneInvalidError, authenticate, createAccount, updateProfile } from "@/lib/auth/store"
import { continueSignup } from "@/lib/auth/signup-turn"
import { normalizeHandle, normalizePhone } from "@/lib/auth/validate"

const dir = mkdtempSync(join(tmpdir(), "stanos-auth-"))
after(() => rmSync(dir, { recursive: true, force: true }))

describe("auth paths", () => {
  it("gates people, graph, and connect, including nested routes", () => {
    assert.equal(isGatedPath("/people"), true)
    assert.equal(isGatedPath("/graph"), true)
    assert.equal(isGatedPath("/connect/x"), true)
    assert.equal(isGatedPath("/inbox"), true)
    assert.equal(isGatedPath("/network"), true)
    assert.equal(isGatedPath("/people-public"), false)
  })

  it("keeps next inside the app", () => {
    assert.equal(safeNext("/graph"), "/graph")
    assert.equal(safeNext("/network"), "/network")
    assert.equal(safeNext("/connect/export"), "/connect/export")
    assert.equal(safeNext("https://evil.test"), "/inbox")
    assert.equal(safeNext("//evil.test"), "/inbox")
    assert.equal(safeNext("/login"), "/inbox")
  })
})

describe("profile normalization", () => {
  it("accepts a country code and a 10-digit US number", () => {
    assert.equal(normalizePhone("+1 (205) 555-0123"), "+12055550123")
    assert.equal(normalizePhone("2055550123"), "+12055550123")
    assert.equal(normalizePhone(""), "")
    assert.equal(normalizePhone("123"), null)
  })

  it("keeps a handle and the last piece of a profile URL", () => {
    assert.equal(normalizeHandle("@GlamByJess"), "GlamByJess")
    assert.equal(normalizeHandle("https://www.linkedin.com/in/ada/"), "ada")
    assert.equal(normalizeHandle(""), "")
  })
})

describe("accounts", () => {
  it("creates an account, rejects a bad password, and saves a profile", async () => {
    const created = await createAccount({ name: "Ada Lovelace", email: "Ada@Example.com", password: "correct-horse", phone: "+1 205 555 0100" }, dir)
    assert.equal(created.profile.phone, "+12055550100")
    assert.equal(created.email, "ada@example.com")
    assert.equal(created.profile.onboarded, false)
    assert.equal(await authenticate("ada@example.com", "wrong-password", dir), null)
    assert.equal((await authenticate("ada@example.com", "correct-horse", dir))?.id, created.id)
    await assert.rejects(() => createAccount({ name: "Ada", email: "ada@example.com", password: "correct-horse", phone: "+12055550100" }, dir), EmailTakenError)

    const updated = await updateProfile(
      created.id,
      {
        phone: "2055550199",
        city: "Toronto",
        socials: { instagram: "@ada", x: "", linkedin: "https://www.linkedin.com/in/ada", tiktok: "" },
        intents: ["intros", "collabs"],
        onboarded: true,
      },
      dir,
    )
    assert.equal(updated?.profile.phone, "+12055550199")
    assert.equal(updated?.profile.socials.instagram, "ada")
    assert.equal(updated?.profile.socials.linkedin, "ada")
    assert.equal(updated?.profile.onboarded, true)
    await assert.rejects(() => updateProfile(created.id, { phone: "nope" }, dir), PhoneInvalidError)
  })
})

describe("signup over text", () => {
  const blank = { name: null, email: null, hasPassword: false, handles: [] }

  it("asks for name and email, then socials: no password over text", () => {
    const named = continueSignup(blank, "hi")
    assert.equal(named.done, false)
    if (named.done) return
    assert.match(named.reply, /name/)
    const email = continueSignup({ ...blank, name: "Alex" }, "alex@example.com")
    assert.equal(email.done, false)
    if (email.done) return
    assert.equal(email.email, "alex@example.com")
    assert.match(email.reply, /Which accounts do you have\?/)
    assert.doesNotMatch(email.reply, /password/i)
  })

  it("keeps someone who already connected accounts out of signup", () => {
    const ready = continueSignup(
      { name: "Alex", email: "alex@example.com", hasPassword: true, handles: [{ platform: "instagram", handle: "alex" }] },
      "Find a designer",
    )
    assert.equal(ready.done, true)
  })

  it("keeps social profiles sent instead of the (optional) email", () => {
    const early = continueSignup({ ...blank, name: "Alex" }, "ig @alex")
    assert.equal(early.done, false)
    if (early.done) return
    assert.equal(early.handles?.[0]?.handle, "alex")
    assert.equal(early.emailSkipped, true)
  })

  it("finishes entirely in messages, with optional social profiles", () => {
    const name = continueSignup(blank, "Kai Lee")
    assert.equal(name.done, false)
    if (name.done) return
    assert.equal(name.name, "Kai Lee")
    assert.match(name.reply, /^Nice to meet you, Kai Lee! What's your email\? It's just for logging in on the web/)
    const state = { ...blank, name: name.name!, email: "kai@example.com" }
    const skip = continueSignup(state, "SKIP")
    assert.equal(skip.done, false)
    if (skip.done) return
    assert.equal(skip.socialsSkipped, true)
    assert.equal(continueSignup({ ...state, socialsSkipped: true }, "Find a designer").done, true)
    const handles = continueSignup(state, "x @kaicodes")
    assert.equal(handles.done, false)
    if (handles.done) return
    assert.deepEqual(handles.handles, [{ platform: "x", handle: "kaicodes" }])
    assert.equal(continueSignup({ ...state, handles: handles.handles! }, "Find a designer").done, true)
  })
})

describe("session cookie", () => {
  it("round-trips a signed payload and rejects a tampered one", async () => {
    const token = await sealSession({ sub: "user-1", onboarded: false, exp: Math.floor(Date.now() / 1000) + 60 }, "secret")
    const opened = await openSession(token, "secret")
    assert.equal(opened?.sub, "user-1")
    assert.equal(opened?.onboarded, false)
    assert.equal(await openSession(token, "other"), null)
    assert.equal(await openSession(`${token}x`, "secret"), null)
    const expired = await sealSession({ sub: "user-1", onboarded: true, exp: Math.floor(Date.now() / 1000) - 10 }, "secret")
    assert.equal(await openSession(expired, "secret"), null)
  })
})

describe("handles with their apps", () => {
  it("reads labels, links and 'my x is'; never guesses a bare handle", async () => {
    const { parseSocials, bareHandles } = await import("@/lib/auth/signup-turn")
    assert.deepEqual(parseSocials("ig @maya.c\nx @mayac"), [{ platform: "instagram", handle: "maya.c" }, { platform: "x", handle: "mayac" }])
    assert.deepEqual(parseSocials("my twitter is @jo_p"), [{ platform: "x", handle: "jo_p" }])
    assert.deepEqual(parseSocials("tiktok: jodances"), [{ platform: "tiktok", handle: "jodances" }])
    assert.deepEqual(parseSocials("https://www.instagram.com/sam.r/ and linkedin.com/in/sam-rivera"), [{ platform: "instagram", handle: "sam.r" }, { platform: "linkedin", handle: "sam-rivera" }])
    assert.deepEqual(parseSocials("@kim on x"), [{ platform: "x", handle: "kim" }])
    assert.deepEqual(parseSocials("@onlyone"), [])
    assert.deepEqual(bareHandles("ig @a @b"), ["b"])
  })
})

describe("text sign-up offers the web once", () => {
  it("the first hello links the web sign-up; a later non-name just asks the name", async () => {
    const { continueSignup } = await import("@/lib/auth/signup-turn")
    const empty = { name: null, email: null, hasPassword: false, handles: [] }
    const first = continueSignup(empty, "hey")
    assert.ok(!first.done && /on your laptop[\s\S]*network mapped out: https:\/\/\S+\/signup\n\nWhat's your name\?$/.test(first.reply), JSON.stringify(first))
    const again = continueSignup(empty, "@luke")
    assert.ok(!again.done && again.reply === "What's your name?")
  })
})

describe("the email step steers instead of repeating", () => {
  it("answers why, steers a photo, and takes SKIP", async () => {
    const { continueSignup } = await import("@/lib/auth/signup-turn")
    const s = { name: "Noah", email: null, hasPassword: false, handles: [] }
    const why = continueSignup(s, "why u wanna know that")
    assert.ok(!why.done && /^Only so you can log in on the web/.test(why.reply))
    const photo = continueSignup(s, "")
    assert.ok(!photo.done && /^That's not an email, but no worries/.test(photo.reply))
    const skip = continueSignup(s, "skip")
    assert.ok(!skip.done && skip.emailSkipped === true && /Which accounts do you have/.test(skip.reply))
    const next = continueSignup({ ...s, emailSkipped: true }, "ig @noah")
    assert.ok(!next.done && next.handles?.[0]?.handle === "noah")
  })
})

describe("sign-up never traps a real message", () => {
  it("handles on the email step are kept; a request or a YES passes through", async () => {
    const { continueSignup } = await import("@/lib/auth/signup-turn")
    const s = { name: "Luke", email: null, hasPassword: false, handles: [] }
    const h = continueSignup(s, "ig @luke.stanos x @luke_x")
    assert.ok(!h.done && h.handles?.length === 2 && h.emailSkipped)
    const req = continueSignup(s, "I need a makeup artist in Toronto")
    assert.ok(!req.done && req.passThrough && req.emailSkipped && req.socialsSkipped)
    const sure = continueSignup(s, "sure")
    assert.ok(!sure.done && !sure.passThrough && !sure.emailSkipped, "'sure' means they'll send it")
    const inline = continueSignup(s, "my email is Sam@Gmail.com")
    assert.ok(!inline.done && inline.email === "sam@gmail.com")
    const named = continueSignup({ ...s, name: null }, "I need a makeup artist")
    assert.ok(!named.done && !named.name, "a request isn't a name")
    const why = continueSignup(s, "why do you need my email")
    assert.ok(!why.done && !why.passThrough && /^Only so you can log in/.test(why.reply))
  })
})
