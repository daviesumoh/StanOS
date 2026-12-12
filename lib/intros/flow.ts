import { createHash, randomUUID } from "node:crypto"
import { asksToday, DAILY_ASKS, directAskAllowed } from "@/lib/policy/reach"
import { randomBytes } from "node:crypto"
import { publicUrl } from "@/lib/cards/cards"
import { cacheSet } from "@/lib/cache"
import { purposeFor } from "./wording"
import { rememberVia, viaFriendDraft, viaOf, voucherOf, vouchedDraft } from "@/lib/intros/via"
import { network, ownsPrivateHandle } from "@/lib/tools/network-data"
import { safeFirstName } from "@/lib/ranking/safe-text.ts"
import { fixturePerson } from "@/lib/directory"
import { friendAskText, proposalText } from "@/lib/intros/wording"
import { IntroChanged, OpenAskConflict, type IntroRow, type LiveStore } from "@/lib/db/memory"
import type { PathIntro } from "@/lib/tools/types"
import type { SentMessage } from "@/lib/linq/send"
import { xOn } from "@/lib/x/enabled"

export type Messenger = {
  send(to: string, text: string): Promise<SentMessage>
  group(phones: string[], text: string): Promise<SentMessage>
}

/** lib/linq/send.ts returns a "blocked-…" chat id when it refused to send (recipient not allowed). */
export const isBlockedChat = (chatId: string | null | undefined) => Boolean(chatId?.startsWith("blocked-"))

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000

export function blankIntro(input: {
  id: string
  userId: string
  requestId: string
  path: PathIntro
}): IntroRow {
  return {
    id: input.id,
    user_id: input.userId,
    request_id: input.requestId,
    friend_id: input.path.friend_id,
    target_id: input.path.target_id,
    score: input.path.score,
    reason: input.path.reason,
    status: "proposed",
    channel: null,
    user_yes_at: null,
    friend_asked_at: null,
    friend_answer: null,
    target_asked_at: null,
    target_answer: null,
    chat_id: null,
    draft: null,
    relay: null,
    signals: input.path.signals ?? null,
    link_code: input.path.link_code ?? null,
  }
}

function proposalId(userId: string, requestId: string | null, friendId: string | null, targetId: string): string {
  const hex = createHash("sha256").update(`${userId}:${requestId ?? "none"}:${friendId}:${targetId}`).digest("hex").slice(0, 12)
  return `00000000-0000-4000-a100-${hex}`
}

export async function saveProposed(store: LiveStore, userId: string, requestId: string | null, paths: PathIntro[]): Promise<IntroRow | null> {
  if (!requestId) return null
  let top: IntroRow | null = null
  for (const path of paths) {
    let id = proposalId(userId, requestId, path.via_id ? `${path.friend_id}>${path.via_id}` : path.friend_id, path.target_id)
    const existing = await store.findIntro(id)
    if (existing && !(existing.user_id === userId && existing.status === "proposed")) id = randomUUID()
    const row = await store.insertIntro(blankIntro({ id, userId, requestId, path }))
    if (path.via_id) rememberVia(row.id, path.via_id)
    if (!top || row.score > top.score) top = row
  }
  return top
}

export async function tellUser(store: LiveStore, userId: string, text: string, introId: string | null, messenger: Messenger): Promise<void> {
  const user = await store.findUserById(userId)
  if (!user) return
  const sent = await messenger.send(user.phone, text)
  const chat = await store.findDmByUser(userId)
  if (!chat) return
  await store.insertMessage({
    chatId: chat.id,
    senderId: null,
    direction: "out",
    body: text,
    linqMessageId: sent.messageId,
    introId,
  })
}

function person(personId: string | null) {
  if (!personId) return null
  return fixturePerson(personId)
}

async function userHasX(store: LiveStore, userId: string): Promise<boolean> {
  return (await store.listAccounts(userId)).some((account) => account.provider === "x")
}

export async function sendAsk(input: {
  store: LiveStore
  intro: IntroRow
  to: "friend" | "target"
  draft: string
  messenger: Messenger
  now: Date
}): Promise<{ waiting: boolean; channel: "imessage" | "x_dm" | "manual"; text: string }> {
  const intro = input.intro
  if (!intro.user_yes_at) throw new Error("send_ask requires the user's YES")
  // A direct ask (no friend in between) is re-checked when sent: they may have closed to intros,
  // or the tie may be gone, since it was proposed.
  // Only when Moot would text them itself: for someone not on Moot the user gets a draft to send.
  const directTo = input.to === "target" && !intro.friend_id ? person(intro.target_id) : null
  if (directTo?.isUser && directTo.phone && !(await directAskAllowed(intro.user_id, intro.target_id, input.store))) {
    await input.store.updateIntro(intro.id, { status: "skipped" }, { status: intro.status, relay: intro.relay ?? null })
    return { waiting: false, channel: "manual", text: "I can't ask them directly: you're not connected. I'll look for someone who can introduce you." }
  }
  // A new ask on the requester's behalf (not one already under way) counts toward their daily cap.
  const fresh = input.to === "friend" ? !intro.friend_asked_at : !intro.friend_id && !intro.target_asked_at
  if (fresh && (await asksToday(intro.user_id, input.now, input.store)) >= DAILY_ASKS) {
    return { waiting: true, channel: "manual", text: `That's ${DAILY_ASKS} asks today, the most I send for one person. I'll be able to send this tomorrow.` }
  }
  if (input.to === "target" && intro.friend_id && intro.friend_answer !== "yes") {
    throw new Error("send_ask to the target requires the friend's YES")
  }
  const whoId = input.to === "friend" ? intro.friend_id : intro.target_id
  const who = person(whoId)
  const name = who?.name ?? "them"
  const open = whoId ? await openAskFor(input.store, whoId) : null
  if (open && open.id !== intro.id) {
    const stamp = input.now.toISOString()
    // awaiting_id is only set while asking someone. A second ask to that person waits,
    // and only the target leg has a status for that wait.
    if (input.to === "target") {
      try {
        await input.store.updateIntro(intro.id, {
          status: "waiting_target",
          draft: input.draft,
          waiting_since: intro.waiting_since ?? stamp,
        }, { status: intro.status, relay: intro.relay ?? null })
      } catch (error) {
        if (!(error instanceof IntroChanged)) throw error
      }
    }
    return { waiting: true, channel: "manual", text: `${name} already has an open ask. I'll send this when it clears.` }
  }
  const stamp = input.now.toISOString()
  const claimed = input.to === "friend"
    ? { status: "asking_friend" as const, friend_asked_at: stamp, draft: input.draft }
    : { status: "asking_target" as const, target_asked_at: stamp, draft: input.draft }
  const queue = async (): Promise<{ waiting: true; channel: "manual"; text: string }> => {
    if (input.to === "target") {
      try {
        await input.store.updateIntro(intro.id, {
          status: "waiting_target",
          draft: input.draft,
          waiting_since: intro.waiting_since ?? stamp,
        }, { status: intro.status, relay: intro.relay ?? null })
      } catch (error) {
        if (!(error instanceof IntroChanged)) throw error
      }
    }
    return { waiting: true, channel: "manual", text: `${name} already has an open ask. I'll send this when it clears.` }
  }
  // With X off (lib/x/enabled), Moot can't message an X-only user, so the requester sends the ask.
  if (who?.isUser && who.phone && (!who.phone.startsWith("x:") || xOn())) {
    const previous = {
      status: intro.status,
      channel: intro.channel,
      friend_asked_at: intro.friend_asked_at,
      target_asked_at: intro.target_asked_at,
      draft: intro.draft,
    }
    try {
      await input.store.updateIntro(intro.id, { ...claimed, channel: "imessage" }, { status: intro.status, relay: intro.relay ?? null })
    } catch (error) {
      if (error instanceof OpenAskConflict) return queue()
      if (error instanceof IntroChanged) return { waiting: true, channel: "manual", text: "" }
      throw error
    }
    try {
      await input.messenger.send(who.phone, input.draft)
    } catch (error) {
      await input.store.updateIntro(intro.id, previous)
      throw error
    }
    return { waiting: false, channel: "imessage", text: `Asking ${name}.` }
  }
  const channel = await userHasX(input.store, intro.user_id) ? "x_dm" : "manual"
  try {
    await input.store.updateIntro(intro.id, { ...claimed, channel }, { status: intro.status, relay: intro.relay ?? null })
  } catch (error) {
    if (error instanceof OpenAskConflict) return queue()
    if (error instanceof IntroChanged) return { waiting: true, channel: "manual", text: "" }
    throw error
  }
  const via = channel === "x_dm" ? "Send this X DM" : "Send this"
  return { waiting: false, channel, text: `${via} to ${name}:\n${input.draft}` }
}

export async function askDraft(store: LiveStore, intro: IntroRow, requesterName: string): Promise<string> {
  if (viaOf(intro.id)) return viaFriendDraft(store, intro, requesterName)
  const voucher = voucherOf(intro.id)
  if (voucher) return vouchedDraft(store, intro, requesterName, voucher)
  return friendAskText(store, intro, requesterName)
}

/**
 * Connect an intro (a group, a handoff or a forward), then send each side the walk-up brief
 * (lib/intros/brief.ts): who to look for, an opener, and the event if there is one.
 */
export async function openIntro(input: { store: LiveStore; intro: IntroRow; messenger: Messenger }): Promise<string> {
  // Never connect someone with themselves (same person, or the same phone under two records).
  const me = await input.store.findUserById(input.intro.user_id)
  const them = person(input.intro.target_id)
  if (me && (me.person_id === input.intro.target_id || (them?.phone && them.phone === me.phone))) {
    await input.store.updateIntro(input.intro.id, { status: "declined" })
    return "That's you! Text me who you'd like to meet."
  }
  const result = await openIntroCore(input)
  // An email intro hasn't connected anyone yet: the brief waits for a real chat.
  if (/is emailing|is reaching out to|Send .* that note|^I couldn't text /.test(result)) return result
  try {
    const intro = await input.store.findIntro(input.intro.id) ?? input.intro
    const { briefs } = await import("./brief")
    const b = await briefs(input.store, intro)
    const requester = await input.store.findUserById(intro.user_id)
    const target = person(intro.target_id)
    if (b.toRequester && requester?.phone && !requester.phone.startsWith("web:")) await input.messenger.send(requester.phone, b.toRequester)
    if (b.toTarget && target?.phone) await input.messenger.send(target.phone, b.toTarget)
  } catch { /* the intro is made; a brief that fails to send isn't worth failing it */ }
  return result
}

async function openIntroCore(input: {
  store: LiveStore
  intro: IntroRow
  messenger: Messenger
}): Promise<string> {
  const intro = input.intro
  const requester = await input.store.findUserById(intro.user_id)
  const friend = person(intro.friend_id)
  const target = person(intro.target_id)
  // Someone who signed up on the web (a Moot card's page) has no number Moot may text. They
  // get the target's number on that page (the target's YES agreed to it); the others are told.
  if (requester?.phone?.startsWith("web:")) {
    const who = requester.name ?? "They"
    for (const p of [friend, target]) {
      if (!p?.phone) continue
      const text = p === target
        ? `${who} has your number now and will text you.`
        : `${target?.name ?? "They"} said yes. ${who} has their number now.`
      try { await input.messenger.send(p.phone, text) } catch { /* the page still shows the number */ }
    }
    await input.store.updateIntro(intro.id, { status: "connected", channel: "manual" })
    return `${target?.name ?? "They"} said yes. ${who} has their number.`
  }
  const everyone = Boolean(requester?.phone && (!intro.friend_id || friend?.isUser) && target?.isUser && target.phone && (intro.friend_id ? friend?.phone : true))
  const names = [requester?.name, friend?.name, target?.name].filter(Boolean).join(", ")
  // No reason line here: it carries the requester's private signals ("you DMed Priya").
  const blurb = `${requester?.name ?? "A friend"}, meet ${target?.name ?? "them"}. ${friend?.name ? `${friend.name} made the intro.` : "Moot made the intro."}`
  if (everyone && requester?.phone && target?.phone) {
    const phones = [requester.phone, friend?.phone, target.phone].filter((phone): phone is string => Boolean(phone))
    let sent: SentMessage | null = null
    try {
      sent = await input.messenger.group([...new Set(phones)], blurb)
      // Linq returns a "blocked-" id when a recipient isn't allowed: no group was made.
      if (isBlockedChat(sent.chatId)) sent = null
    } catch { sent = null }
    if (sent) {
      const chat = await input.store.createChat({ linqChatId: sent.chatId, kind: "group", userId: intro.user_id })
      await input.store.updateIntro(intro.id, { status: "connected", chat_id: chat.id, channel: "imessage" })
      return `You're in a group with ${names}.`
    }
    // No group: everyone said yes, so each gets the others' numbers to text directly.
    const people = [
      { name: requester.name, phone: requester.phone },
      ...(friend?.phone ? [{ name: friend.name, phone: friend.phone }] : []),
      { name: target.name, phone: target.phone },
    ].filter((p, i, all) => all.findIndex((q) => q.phone === p.phone) === i)
    for (const me of people) {
      const others = people.filter((p) => p.phone !== me.phone).map((p) => `${safeFirstName(p.name, "them")}: ${p.phone}`).join(", ")
      await input.messenger.send(me.phone, `Everyone said yes! I couldn't start a group chat, so text each other directly. ${others}`).catch(() => undefined)
    }
    await input.store.updateIntro(intro.id, { status: "connected", channel: "manual" })
    return "Everyone said yes! I couldn't start a group chat, so I've texted each of you the others' numbers."
  }
  // The target isn't on Moot but the friend has their email (Gmail): the friend gets an intro
  // email ready to send from their own mail app, with the requester cc'd. The target's email goes
  // only to the friend, who already has it; the requester hears back when the target replies.
  // Only if the friend actually emails the target (their own Gmail or contacts), and only an
  // address their own contacts brought in, so it goes to someone who already has it.
  const friendUser = intro.friend_id ? network.users.find((u) => u.person_id === intro.friend_id) : null
  const targetEmail = friendUser
    ? network.handles.find((h) => h.person_id === intro.target_id && h.platform === "email" && ownsPrivateHandle(friendUser.id, h))?.handle
    : undefined
  const friendTie = friendUser ? network.connections.find((c) => c.user_id === friendUser.id && c.person_id === intro.target_id) as unknown as Record<string, unknown> | undefined : undefined
  const friendHasEmail = Boolean(friendTie && (Number(friendTie.email_count ?? 0) > 0 || ((friendTie.sources as string[]) ?? []).some((s) => ["gmail", "contacts", "phone_contacts", "outlook"].includes(s))))
  if (friend?.phone && targetEmail && requester?.phone && friendHasEmail) {
    const t = safeFirstName(target?.name, "there"), r = safeFirstName(requester.name, "my friend"), f = safeFirstName(friend.name, "your friend")
    const about = await purposeFor(input.store, intro)
    const reach = requester.email ? "" : `\n\nYou can reach ${r} at ${requester.phone}.`
    const body = `Hi ${t},\n\nI'd love to introduce you to ${requester.name ?? r}${about ? `, who'd like to connect about ${about}` : ""}. I think you two would get along.${reach}\n\n${r}, meet ${t}. I'll let you two take it from here!\n\n${f}`
    const mailto = `mailto:${encodeURIComponent(targetEmail)}?${[requester.email ? `cc=${encodeURIComponent(requester.email)}` : "", `subject=${encodeURIComponent(`Intro: ${t} <> ${r}`)}`, `body=${encodeURIComponent(body)}`].filter(Boolean).join("&")}`
    // A short link that opens Mail with it filled in (the raw mailto: is a wall of %20s).
    const code = randomBytes(5).toString("hex")
    cacheSet("mailto", code, mailto, 30 * 86_400_000)
    await input.messenger.send(friend.phone, `${t} isn't on Moot, so I wrote an intro email for you to send${requester.email ? ` (${r} is cc'd)` : ""}. Tap to open it in Mail, edit anything, and send:\n${publicUrl()}/m/${code}`)
    await input.store.updateIntro(intro.id, { status: "connected", channel: "manual" })
    // The caller texts this to the requester.
    return `${f} is emailing ${t} to introduce you${requester.email ? `, cc'ing you at ${requester.email}` : ""}. You'll hear from ${t} directly if they're keen.`
  }
  // The target isn't on Moot and the friend knows them some other way (met, follows, texts):
  // the friend gets a ready-to-send note. Only the friend, who said YES to helping, gets the
  // requester's number (as the email intro does), to pass on if the target is keen.
  const t = safeFirstName(target?.name, "them"), r = safeFirstName(requester?.name, "my friend")
  const about = await purposeFor(input.store, intro)
  if (friend && requester?.phone) {
    const f = safeFirstName(friend.name, "your friend")
    if (!friend.phone) {
      // Can't text the friend: say so plainly instead of claiming an intro is on its way.
      await input.store.updateIntro(intro.id, { status: "connected", channel: "manual" })
      return `I couldn't text ${f}. Ask ${f} directly to introduce you to ${t}.`
    }
    // Two hops: the friend-of-a-friend doesn't know the requester, so say whose friend they are.
    const voucherId = voucherOf(intro.id)
    const voucherName = voucherId ? (network.people.find((p) => p.id === voucherId)?.name ?? fixturePerson(voucherId)?.name ?? null) : null
    const voucher = voucherName ? safeFirstName(voucherName, "") : ""
    const who = voucherId ? (voucher ? `${voucher}'s friend ${r}` : `A friend of a friend, ${r},`) : `My friend ${r}`
    const note = `Hey ${t}! ${who} would love to chat with you${about ? ` about ${about}` : ""}, and I thought of you. Mind if I put you two in touch?`
    await input.messenger.send(friend.phone, `${t} isn't on Moot yet, so here's an intro you can send. Copy and paste:\n\n${note}\n\nIf ${t} is keen, start a group chat with ${r}: ${requester.phone}`)
    await input.store.updateIntro(intro.id, { status: "connected", channel: "manual" })
    // The caller texts this to the requester.
    return `${f} is reaching out to ${t} for you, and has your number to start a group chat if ${t} is keen.`
  }
  // No friend in between (a direct path: the requester knows them): the requester sends it.
  if (requester?.phone) await input.messenger.send(requester.phone, `${t} isn't on Moot yet. Here's a note to send them yourself:\n\n${blurb}`)
  await input.store.updateIntro(intro.id, { status: "connected", channel: "manual" })
  return `Send ${t} that note when you're ready.`
}

export async function offerNext(store: LiveStore, requestId: string | null, userId: string): Promise<{ text: string; introId: string } | null> {
  const next = (await store.listIntros())
    .filter((intro) => intro.user_id === userId && intro.request_id === requestId && intro.status === "proposed")
    .sort((a, b) => b.score - a.score)[0]
  if (!next) return null
  return { text: await proposalText(store, next), introId: next.id }
}

/**
 * One hop at a time: the requester (A) asked the friend (B); B asked the target (C). A hears
 * nothing about C's side (being asked, busy, declining, going quiet) unless B chooses to tell
 * them. When C declines or goes quiet, B is told and gets the choice; A is told nothing yet.
 */
export type RelayReason = "declined" | "expired" | "never_sent"

const inFlight = new Set<string>()

/** Run fn once per key at a time in this process; a concurrent second call is skipped. */
async function once<T>(key: string, fn: () => Promise<T>, skipped: T): Promise<T> {
  if (inFlight.has(key)) return skipped
  inFlight.add(key)
  try { return await fn() } finally { inFlight.delete(key) }
}

export async function relayToFriend(store: LiveStore, intro: IntroRow, why: RelayReason, messenger: Messenger): Promise<boolean> {
  return once(`relay:${intro.id}`, () => relayToFriendNow(store, intro, why, messenger), false)
}

async function relayToFriendNow(store: LiveStore, intro: IntroRow, why: RelayReason, messenger: Messenger): Promise<boolean> {
  const friend = person(intro.friend_id)
  const target = person(intro.target_id)
  const requester = await store.findUserById(intro.user_id)
  if (!friend?.phone || !requester) return false
  if (!(await store.leaseIntro(intro.id))) return false
  const t = target?.name ?? "They"
  const a = requester.name ?? "your friend"
  const what =
    why === "declined" ? `${t} passed on the intro to ${a}.`
    : why === "never_sent" ? `${t} had another ask open the whole time, so I never sent the intro to ${a} and I've closed it.`
    : `${t} hasn't answered about the intro to ${a}, so I've closed it.`
  // Queued until delivered: if the send fails, the lease is released and the job runner retries it.
  let delivered = false
  try {
    const current = await store.findIntro(intro.id)
    if (!current || current.relay === "pending" || current.relay === "told" || current.relay === "kept") return false
    if (current.relay !== "queued") {
      try {
        await store.updateIntro(intro.id, { relay: "queued", relay_reason: why })
      } catch (error) {
        if (error instanceof IntroChanged) return false
        throw error
      }
    }
    await messenger.send(friend.phone, `${what} I haven't told ${a} anything about ${t}. Reply TELL to let ${a} know it won't happen, or ignore this and I won't say anything.`)
    delivered = true
    await store.updateIntro(intro.id, { relay: "pending" })
    return true
  } finally {
    if (!delivered) await store.releaseIntro(intro.id)
  }
}

/** B's "TELL" after C declined or went quiet: A hears it won't happen, and nothing else. */
export async function tellRequester(store: LiveStore, intro: IntroRow, messenger: Messenger): Promise<string> {
  return once(`tell:${intro.id}`, async () => {
    // Re-read: a second TELL may have finished while this one waited.
    if ((await store.findIntro(intro.id))?.relay === "told") return "Already done. I told them it won't happen."
    return tellRequesterNow(store, intro, messenger)
  }, "On it.")
}

async function tellRequesterNow(store: LiveStore, intro: IntroRow, messenger: Messenger): Promise<string> {
  const friend = person(intro.friend_id)
  const target = person(intro.target_id)
  const requester = await store.findUserById(intro.user_id)
  const handle = target?.handles[0]?.handle ? `@${target.handles[0].handle}` : (target?.name ?? "them")
  const next = await offerNext(store, intro.request_id, intro.user_id)
  const text = `${friend?.name ?? "Your friend"} says the intro to ${handle} won't happen this time.${next ? ` ${next.text}` : ""}`
  await tellUser(store, intro.user_id, text, next?.introId ?? null, messenger)
  // Only after delivery: if the send failed, the friend's TELL still works on retry.
  await store.updateIntro(intro.id, { relay: "told" })
  return `Done. I told ${requester?.name ?? "them"} it won't happen, and nothing else.`
}

export async function expireDue(store: LiveStore, now: Date, messenger: Messenger): Promise<number> {
  let count = 0
  for (const intro of await store.listIntros()) {
    const askedAt =
      intro.status === "asking_target" ? intro.target_asked_at
      : intro.status === "waiting_target" ? (intro.waiting_since ?? intro.friend_asked_at)
      : intro.status === "asking_friend" ? intro.friend_asked_at
      : null
    const unanswered = intro.status === "asking_friend" ? intro.friend_answer == null : intro.status === "asking_target" || intro.status === "waiting_target" ? intro.target_answer == null : false
    if (!askedAt || !unanswered) continue
    if (now.getTime() - Date.parse(askedAt) < THREE_DAYS_MS) continue
    const targetLeg = intro.status === "asking_target" || intro.status === "waiting_target"
    const neverSent = intro.status === "waiting_target"
    try {
      await store.updateIntro(intro.id, { status: "expired" }, { status: intro.status, relay: intro.relay ?? null })
    } catch (error) {
      if (error instanceof IntroChanged) continue
      throw error
    }
    count += 1
    // The target's side is the friend's to share, not ours.
    if (targetLeg && intro.friend_id) {
      await relayToFriend(store, intro, neverSent ? "never_sent" : "expired", messenger)
      continue
    }
    const next = await offerNext(store, intro.request_id, intro.user_id)
    if (next) await tellUser(store, intro.user_id, next.text, next.introId, messenger)
    else if (targetLeg && !intro.friend_id) {
      // A direct ask with no other path: the requester shouldn't be left waiting forever.
      const who = person(intro.target_id)?.name ?? "them"
      // Asks the user sent themselves (manual note, X DM) may have been answered outside Moot: say nothing.
      const text = neverSent ? `I couldn't reach ${who}, so I've closed that one.` : intro.channel === "imessage" ? `No answer from ${who}, so I've closed that one.` : null
      if (text) await tellUser(store, intro.user_id, text, null, messenger).catch(() => undefined)
    }
  }
  return count
}

/** Friend prompts that failed to deliver, retried by the job runner. */
export async function retryQueuedRelays(store: LiveStore, messenger: Messenger): Promise<void> {
  for (const intro of await store.listIntros()) {
    if (intro.relay === "queued") await relayToFriend(store, intro, intro.relay_reason ?? "declined", messenger)
  }
}

export async function openAskFor(store: LiveStore, personId: string): Promise<IntroRow | null> {
  return (await store.listIntros()).find((intro) =>
    (intro.status === "asking_friend" && intro.friend_id === personId && intro.friend_answer == null)
    || (intro.status === "asking_target" && intro.target_id === personId && intro.target_answer == null),
  ) ?? null
}
