import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { relevantAudience, requesterDraft, requesterIntroStatus } from "@/lib/account/intro-view"
import { connectionRows } from "@/lib/account/connections"
import { emptyProfile } from "@/lib/auth/types"
import { createMemoryStore, type IntroRow } from "@/lib/db/memory"
import { routeReview, routeShortReply } from "@/lib/gateway/route-reply"
import { completeXConnect, startXConnect } from "@/lib/account/x-connect"
import type { ComposioOptions } from "@/lib/sync/composio"
process.env.X_ENABLED = "on" // these tests cover the X features themselves

function intro(overrides: Partial<IntroRow> = {}): IntroRow {
  return { id: "chosen", user_id: "u", request_id: "r", friend_id: "friend", target_id: "target", score: 1, reason: "They follow each other.", status: "proposed", channel: "imessage", user_yes_at: null, friend_asked_at: null, friend_answer: null, target_asked_at: null, target_answer: null, chat_id: null, draft: "The exact approved message", relay: null, ...overrides }
}

describe("requester information boundaries", () => {
  it("shows audience counts only for a goal with audience criteria, on the requested platform", () => {
    const handles = [{ platform: "instagram", followers: 48000 }, { platform: "x", followers: 500 }]
    assert.equal(relevantAudience({ kind: "intro" }, handles), "")
    assert.equal(relevantAudience({ criteria: { min_followers: 20000, platform: "instagram" } }, handles), "48,000 followers on Instagram")
    assert.equal(relevantAudience({ criteria: { min_followers: 20000, platform: "tiktok" } }, handles), "")
  })
  it("shows the same status and no draft across private target-side states", () => {
    for (const status of ["asking_target", "waiting_target", "declined", "expired"] as const) {
      for (const relay of [null, "queued", "pending", "kept"] as const) {
        const row = intro({ status, friend_answer: "yes", relay, draft: "Private target message" })
        assert.equal(requesterIntroStatus(row, "Priya"), "Priya is handling it")
        assert.equal(requesterDraft(row), "")
      }
    }
  })

  it("shares only the intermediary's chosen update, while allowing direct outcomes", () => {
    assert.equal(requesterIntroStatus(intro({ status: "declined", friend_answer: "yes", relay: "told" })), "Not going ahead this time")
    assert.equal(requesterIntroStatus(intro({ status: "expired", friend_id: null })), "No reply this time")
    assert.equal(requesterIntroStatus(intro({ status: "connected", chat_id: null })), "Introduction shared")
    assert.equal(requesterIntroStatus(intro({ status: "connected", chat_id: "group" })), "Introduction opened")
    assert.equal(requesterDraft(intro({ status: "reviewing" })), "The exact approved message")
  })
})

describe("connection labels", () => {
  it("distinguishes saved usernames and store links from an authorized account", () => {
    const user = { id: "u", email: "review@example.com", profile: { ...emptyProfile("Review"), socials: { instagram: "review", x: "review", linkedin: "", tiktok: "" } } }
    const saved = connectionRows(user, [])
    assert.equal(saved.find((row) => row.name === "X")?.state, "Profile added")
    assert.equal(saved.find((row) => row.name === "Instagram")?.state, "Profile added")
    const connected = connectionRows(user, [
      { user_id: "u", provider: "x", external_id: "ca_x", status: "active", connected_at: "now" },
      { user_id: "u", provider: "stan", external_id: "https://stan.store/review", status: "active", connected_at: "now" },
    ])
    assert.equal(connected.find((row) => row.name === "X")?.state, "Account connected")
    assert.equal(connected.find((row) => row.name === "X")?.disconnect, "x")
    assert.equal(connected.find((row) => row.name === "X")?.action.kind, "x")
    assert.equal(connected.find((row) => row.name === "Stan store")?.state, "Store link saved")
    assert.equal(connected.find((row) => row.name === "Stan store")?.disconnect, "stan")
    const revoked = connectionRows(user, [{ user_id: "u", provider: "x", external_id: "ca_x", status: "revoked", connected_at: "now" }])
    assert.equal(revoked.find((row) => row.name === "X")?.state, "Profile added")
    assert.equal(revoked.find((row) => row.name === "X")?.disconnect, null)
  })

  it("revoking a connection hides it from the active list", () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550198" })
    store.upsertAccount({ userId: user.id, provider: "x", externalId: "ca_x" })
    assert.equal(store.revokeAccount(user.id, "x")?.status, "revoked")
    assert.deepEqual(store.listAccounts(user.id), [])
  })
})

describe("selected introduction approvals", () => {
  it("does not mark the ask as sent when delivery fails", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550198" })
    const request = store.insertRequest({ userId: user.id, text: "test" })
    store.insertIntro(intro({ user_id: user.id, request_id: request.id, friend_id: "00000000-0000-4000-8000-00000000000a" }))
    const send = async () => { throw new Error("delivery failed") }
    await assert.rejects(routeShortReply({ store, user, text: "YES", answer: "yes", messenger: { send, group: send }, now: new Date(), introId: "chosen" }), /delivery failed/)
    assert.equal(store.findIntro("chosen")?.status, "approved")
    assert.equal(store.findIntro("chosen")?.friend_asked_at, null)
  })

  it("sends only the selected request and keeps the stored wording in one step", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550198" })
    const request = store.insertRequest({ userId: user.id, text: "test" })
    store.insertIntro(intro({ user_id: user.id, request_id: request.id, friend_id: "00000000-0000-4000-8000-00000000000a" }))
    store.insertIntro(intro({ id: "newer", user_id: user.id, request_id: request.id }))
    const sent: { to: string; text: string }[] = []
    const send = async (to: string, text: string) => { sent.push({ to, text }); return { messageId: "sent", chatId: "dm" } }
    const result = await routeShortReply({ store, user, text: "YES", answer: "yes", messenger: { send, group: async () => ({ messageId: "group", chatId: "group" }) }, now: new Date(), introId: "chosen" })
    assert.match(result?.reply ?? "", /Asking Priya/)
    assert.deepEqual(sent, [{ to: "+14165550101", text: "The exact approved message" }])
    assert.equal(store.findIntro("chosen")?.status, "asking_friend")
    assert.equal(store.findIntro("newer")?.status, "proposed")
  })

  it("reviews the selected proposal even if a newer proposal was texted", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550198" })
    const request = store.insertRequest({ userId: user.id, text: "test" })
    store.insertIntro(intro({ user_id: user.id, request_id: request.id }))
    store.insertIntro(intro({ id: "newer", user_id: user.id, request_id: request.id }))
    const chat = store.createChat({ linqChatId: "dm", kind: "dm", userId: user.id })
    store.insertMessage({ chatId: chat.id, senderId: null, direction: "out", body: "Newer proposal", linqMessageId: "newer", introId: "newer" })
    const send = async () => ({ messageId: "sent", chatId: "dm" })
    await routeShortReply({ store, user, text: "PREVIEW", answer: "yes", previewOnly: true, messenger: { send, group: send }, now: new Date(), introId: "chosen" })
    assert.equal(store.findIntro("chosen")?.status, "reviewing")
    assert.equal(store.findIntro("newer")?.status, "proposed")
  })

  it("cancels the selected review and refuses another user's review", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550198" })
    const request = store.insertRequest({ userId: user.id, text: "test" })
    const foreign = store.insertRequest({ userId: "someone-else", text: "test" })
    store.insertIntro(intro({ user_id: user.id, request_id: request.id, status: "reviewing" }))
    store.insertIntro(intro({ id: "other-review", user_id: user.id, request_id: request.id, status: "reviewing" }))
    store.insertIntro(intro({ id: "foreign", user_id: "someone-else", request_id: foreign.id, status: "reviewing" }))
    const send = async () => ({ messageId: "sent", chatId: "dm" })
    const input = { store, user, text: "CANCEL", messenger: { send, group: send }, now: new Date() }
    await routeReview({ ...input, introId: "chosen" })
    assert.equal(store.findIntro("chosen")?.status, "skipped")
    assert.equal(store.findIntro("other-review")?.status, "reviewing")
    assert.equal(await routeReview({ ...input, introId: "foreign" }), null)
    assert.equal(store.findIntro("foreign")?.status, "reviewing")
  })
})

describe("hosted X authorization", () => {
  it("binds the account to its server-created attempt and browser, verifies ACTIVE, and consumes it", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550198" })
    let status = "INITIATED"
    let lookups = 0
    let callback = ""
    const options: ComposioOptions = { apiKey: "test", fetch: async (url, init) => {
      let value: unknown
      if (url.endsWith("/tool_router/session")) {
        assert.deepEqual(JSON.parse(init?.body ?? "{}"), { user_id: user.id, toolkits: { enable: ["twitter"] } })
        value = { session_id: "session" }
      } else if (url.endsWith("/session/link")) {
        callback = JSON.parse(init?.body ?? "{}").callback_url
        value = { redirect_url: "https://connect.composio.dev/link/test", connected_account_id: "ca_expected" }
      } else {
        lookups++
        assert.ok(url.endsWith("/connected_accounts/ca_expected"))
        value = { status }
      }
      return { ok: true, status: 200, json: async () => value, text: async () => "" }
    } }
    const attempt = await startXConnect(user.id, "https://stanos.example", options)
    assert.equal(new URL(callback).searchParams.get("state"), attempt.state)
    assert.equal(await completeXConnect(store, attempt.state, "wrong-browser", "ca_expected", options), false)
    assert.equal(await completeXConnect(store, attempt.state, attempt.state, "ca_foreign", options), false)
    assert.equal(lookups, 0)
    assert.equal(await completeXConnect(store, attempt.state, attempt.state, "ca_expected", options), false)
    assert.deepEqual(store.listAccounts(user.id), [])
    status = "ACTIVE"
    assert.equal(await completeXConnect(store, attempt.state, attempt.state, "ca_expected", options), true)
    assert.equal(store.listAccounts(user.id)[0].external_id, "ca_expected")
    assert.equal(await completeXConnect(store, attempt.state, attempt.state, "ca_expected", options), false)
  })
})

describe("messages sent from an intro thread", () => {
  const setup = (status: IntroRow["status"]) => {
    const store = createMemoryStore()
    const phone = "+14165550177"
    const { user } = store.createUser({ phone })
    const request = store.insertRequest({ userId: user.id, text: "test" })
    store.insertIntro(intro({ user_id: user.id, request_id: request.id, status }))
    const message = (text: string) => ({ eventId: `e-${text}`, messageId: `m-${text}`, chatId: "chat-intro", isGroup: false, from: phone, text, sentAt: "2026-12-05T15:00:00Z" })
    return { store, message }
  }

  it("keeps a failed reply in the thread of the message it answers", async () => {
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { store, message } = setup("proposed")
    const boom = async () => { throw new Error("delivery failed") }
    const result = await handleInbound({ store, deliveryId: "d1", send: boom, group: boom as never, now: new Date(), message: message("YES"), introId: "chosen", keepOnError: true })
    assert.equal(result.status, "replied")
    const rows = store.snapshot().messages.filter((row) => row.body.length)
    assert.deepEqual(rows.map((row) => [row.direction, row.intro_id]), [["in", "chosen"], ["out", "chosen"]])
  })

  it("answers a new request typed during a review instead of dropping it", async () => {
    const { handleInbound } = await import("@/lib/gateway/handle-inbound")
    const { store, message } = setup("reviewing")
    const send = async () => ({ messageId: "sent", chatId: "dm" })
    const result = await handleInbound({ store, deliveryId: "d2", send, group: send as never, now: new Date(), message: message("find me fitness creators with 50k followers"), introId: "chosen", keepOnError: true })
    assert.equal(result.status, "replied")
    assert.equal(store.findIntro("chosen")?.status, "skipped")
    assert.notEqual(result.status === "replied" ? result.reply : "", "Open your Moot thread to start a new request.")
  })
})
