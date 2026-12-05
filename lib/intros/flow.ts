import { fixturePerson } from "@/lib/directory"
import type { IntroRow, Store } from "@/lib/db/memory"
import type { PathIntro } from "@/lib/tools/types"
import type { SentMessage } from "@/lib/linq/send"

export type Messenger = {
  send(to: string, text: string): Promise<SentMessage>
  group(phones: string[], text: string): Promise<SentMessage>
}

const OPEN_ASK = new Set(["asking_friend", "asking_target"])
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000

export function blankIntro(input: {
  id: string
  userId: string
  requestId: string | null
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
  }
}

export function saveProposed(store: Store, userId: string, requestId: string | null, paths: PathIntro[]): IntroRow | null {
  let top: IntroRow | null = null
  for (const path of paths) {
    const row = store.insertIntro(blankIntro({ id: path.intro_id, userId, requestId, path }))
    if (!top || (row.score ?? 0) > (top.score ?? 0)) top = row
  }
  return top
}

function person(personId: string | null) {
  if (!personId) return null
  return fixturePerson(personId)
}

function hasOpenAsk(store: Store, personId: string, exceptId: string): boolean {
  return store.listIntros().some((intro) => intro.id !== exceptId && OPEN_ASK.has(intro.status) && (intro.friend_id === personId || intro.target_id === personId))
}

function userHasX(store: Store, userId: string): boolean {
  return store.listAccounts(userId).some((account) => account.provider === "x")
}

export async function sendAsk(input: {
  store: Store
  intro: IntroRow
  to: "friend" | "target"
  draft: string
  messenger: Messenger
  now: Date
}): Promise<{ waiting: boolean; channel: "imessage" | "x_dm" | "manual"; text: string }> {
  const intro = input.intro
  if (!intro.user_yes_at) throw new Error("send_ask requires the user's YES")
  if (input.to === "target" && intro.friend_id && intro.friend_answer !== "yes") {
    throw new Error("send_ask to the target requires the friend's YES")
  }
  const whoId = input.to === "friend" ? intro.friend_id : intro.target_id
  const who = person(whoId)
  const name = who?.name ?? "them"
  if (whoId && hasOpenAsk(input.store, whoId, intro.id)) {
    return { waiting: true, channel: "manual", text: `${name} already has an open ask. I'll send this when it clears.` }
  }
  const stamp = input.now.toISOString()
  if (who?.isUser && who.phone) {
    await input.messenger.send(who.phone, input.draft)
    input.store.updateIntro(intro.id, input.to === "friend"
      ? { status: "asking_friend", channel: "imessage", friend_asked_at: stamp, draft: input.draft }
      : { status: "asking_target", channel: "imessage", target_asked_at: stamp, draft: input.draft })
    return { waiting: false, channel: "imessage", text: `Asking ${name}.` }
  }
  const channel = userHasX(input.store, intro.user_id) ? "x_dm" : "manual"
  input.store.updateIntro(intro.id, input.to === "friend"
    ? { status: "asking_friend", channel, friend_asked_at: stamp, draft: input.draft }
    : { status: "asking_target", channel, target_asked_at: stamp, draft: input.draft })
  const via = channel === "x_dm" ? "Send this X DM" : "Send this"
  return { waiting: false, channel, text: `${via} to ${name}:\n${input.draft}` }
}

export function askDraft(intro: IntroRow, requesterName: string): string {
  const friend = person(intro.friend_id)
  const target = person(intro.target_id)
  const targetName = target?.handles[0] ? `@${target.handles[0].handle}` : (target?.name ?? "them")
  return `Hey ${friend?.name ?? "there"} — ${requesterName} wants an intro to ${targetName}. ${intro.reason ?? ""} Reply YES and I'll connect you.`.replace(/\s+/g, " ").trim()
}

export async function openIntro(input: {
  store: Store
  intro: IntroRow
  messenger: Messenger
}): Promise<string> {
  const intro = input.intro
  const requester = input.store.findUserById(intro.user_id)
  const friend = person(intro.friend_id)
  const target = person(intro.target_id)
  const everyone = Boolean(requester?.phone && (!intro.friend_id || friend?.isUser) && target?.isUser && target.phone && (intro.friend_id ? friend?.phone : true))
  const names = [requester?.name, friend?.name, target?.name].filter(Boolean).join(", ")
  const blurb = `${requester?.name ?? "A friend"} meet ${target?.name ?? "them"}. ${friend?.name ?? "Someone"} offered the intro. ${intro.reason ?? ""}`.replace(/\s+/g, " ").trim()
  if (everyone && requester?.phone && target?.phone) {
    const phones = [requester.phone, friend?.phone, target.phone].filter((phone): phone is string => Boolean(phone))
    const sent = await input.messenger.group([...new Set(phones)], blurb)
    const chat = input.store.createChat({ linqChatId: sent.chatId, kind: "group", userId: null })
    input.store.updateIntro(intro.id, { status: "connected", chat_id: chat.id, channel: "imessage" })
    return `You're in a group with ${names}.`
  }
  const forwardTo = friend?.phone ?? requester?.phone
  if (forwardTo) await input.messenger.send(forwardTo, `Forward this: ${blurb}`)
  input.store.updateIntro(intro.id, { status: "connected", channel: "manual" })
  return `I can't group-text everyone. ${friend?.name ?? "They"} got a note to forward.`
}

export function offerNext(store: Store, requestId: string | null, userId: string): { text: string; introId: string } | null {
  const next = store
    .listIntros()
    .filter((intro) => intro.user_id === userId && intro.request_id === requestId && intro.status === "proposed")
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0]
  if (!next) return null
  const friend = person(next.friend_id)
  const target = person(next.target_id)
  const handle = target?.handles[0]?.handle
  const text = `${friend?.name ?? "Someone"} knows ${handle ? `@${handle}` : (target?.name ?? "them")}. ${next.reason ?? ""} Ask ${friend?.name ?? "them"}?`
  return { text, introId: next.id }
}

export async function expireDue(store: Store, now: Date, messenger: Messenger): Promise<number> {
  let count = 0
  for (const intro of store.listIntros()) {
    const askedAt = intro.status === "asking_friend" ? intro.friend_asked_at : intro.status === "asking_target" ? intro.target_asked_at : null
    const unanswered = intro.status === "asking_friend" ? intro.friend_answer == null : intro.target_answer == null
    if (!askedAt || !unanswered) continue
    if (now.getTime() - Date.parse(askedAt) < THREE_DAYS_MS) continue
    store.updateIntro(intro.id, { status: "expired" })
    count += 1
    const next = offerNext(store, intro.request_id, intro.user_id)
    const user = store.findUserById(intro.user_id)
    if (next && user) await messenger.send(user.phone, next.text)
  }
  return count
}

export function openAskFor(store: Store, personId: string): IntroRow | null {
  return store.listIntros().find((intro) =>
    (intro.status === "asking_friend" && intro.friend_id === personId && intro.friend_answer == null)
    || (intro.status === "asking_target" && intro.target_id === personId && intro.target_answer == null),
  ) ?? null
}
