// StanOS cards: meet someone IRL, they scan your card, and StanOS does the rest.
//
//   Owner texts "my card" (or "card for @davies") → a link to their card page, with a QR code.
//   Scanning it opens iMessage to StanOS with "Hi StanOS! Luke's card: K7Q2XA" typed in.
//   StanOS: "What's your name?" → "Luke wants to introduce you to Davies. Want to chat with
//   Davies? YES or NO." (second degree), or "Want me to start a chat with Luke?" (first degree).
//   YES → StanOS asks Davies, and on his yes opens a group (the newcomer, Luke, Davies); for Luke
//   himself, the group opens at once: he agreed by handing over his card.
//
// The newcomer joins the network as someone the owner met in person, a strong tie both ways.

import { createHash } from "node:crypto"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { Store, UserRow } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { blankIntro, openIntro, sendAsk } from "@/lib/intros/flow"
import { targetAskText } from "@/lib/intros/wording"
import { safeFirstName, safePhrase } from "@/lib/ranking/safe-text.ts"
import { addConnection, addFollow, addUser, network, personByHandle } from "@/lib/tools/network-data"

export type Card = { code: string; owner: string; introTo: string | null }
type Onboarding = { code: string; step: "name" | "offer"; introId?: string }

export const stanosNumber = () => process.env.STANOS_NUMBER || "+12055030476"
export const publicUrl = () => (process.env.STANOS_PUBLIC_URL || "https://stanos-production.up.railway.app").replace(/\/$/, "")

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // no 0/O, 1/I/L
function codeFor(owner: string, introTo: string | null): string {
  const h = createHash("sha256").update(`${owner}|${introTo ?? ""}`).digest()
  return Array.from(h.subarray(0, 6), (b) => ALPHABET[b % ALPHABET.length]).join("")
}

const personName = (personId: string | null) => network.people.find((p) => p.id === personId)?.name ?? null
const first = (personId: string | null, fallback = "them") => safeFirstName(personName(personId), fallback)

/** The owner's card (stable per owner and intro target), saved so the code works after a restart. */
export function makeCard(store: Store, owner: UserRow, introTo: string | null = null): Card {
  // The owner must be in the network, so texts and group chats know their name and number.
  addUser({ id: owner.id, person_id: owner.person_id, phone: owner.phone, name: owner.name })
  const card = { code: codeFor(owner.id, introTo), owner: owner.id, introTo }
  cacheSet("card", card.code, card, null)
  return card
}

export function findCard(code: string): Card | null {
  const c = code.toUpperCase()
  const saved = cacheGet<Card>("card", c)
  if (saved) return saved
  // A plain card is derived from its owner, so it works even if the saved code was lost.
  const owner = network.users.find((u) => codeFor(u.id, null) === c)
  return owner ? { code: c, owner: owner.id, introTo: null } : null
}

/** A network user's plain card code, without texting StanOS (for printing or the demo). */
export const plainCardCode = (userId: string) => codeFor(userId, null)

export function cardOwner(card: Card) {
  const u = network.users.find((x) => x.id === card.owner)
  return u ? { name: u.name ?? personName(u.person_id), personId: u.person_id, bio: network.people.find((p) => p.id === u.person_id)?.bio ?? null } : null
}

/** The text a scan types in for the newcomer. */
export function cardText(card: Card): string {
  return `Hi StanOS! ${first(cardOwner(card)?.personId ?? null, "A friend")}'s card: ${card.code}`
}
/** sms: link with the text prefilled (iOS reads `&body=`). This is what the QR code holds. */
export const smsLink = (card: Card) => `sms:${stanosNumber()}&body=${encodeURIComponent(cardText(card))}`
export const cardUrl = (card: Card) => `${publicUrl()}/c/${card.code}`
/** Where the QR code goes: the web sign-up, which works for anyone (lib/cards/web.ts). */
export const joinUrl = (card: Card) => `${publicUrl()}/c/${card.code}/join`

export const CARD_COMMAND = /^\s*(my\s+)?(stanos\s+)?card\b(?:\s+(?:for|to)\s+(.+))?$/i
const CODE_IN_TEXT = /\bcard[:\s]+([A-HJ-NP-Z2-9]{6})\b/i

/** "my card" / "card for @davies": the owner's card link, or why it can't be made. */
export function cardCommand(store: Store, owner: UserRow, text: string): string {
  const m = text.match(CARD_COMMAND)
  const who = m?.[3]?.trim()
  let introTo: string | null = null
  if (who) {
    const handle = who.replace(/^@/, "").toLowerCase()
    const byHandle = network.handles.find((h) => h.handle.toLowerCase() === handle)?.person_id
    const byName = network.people.find((p) => p.name?.toLowerCase() === who.toLowerCase() || p.name?.split(/\s+/)[0].toLowerCase() === who.toLowerCase())?.id
    introTo = byHandle ?? personByHandle("instagram", handle)?.id ?? byName ?? null
    if (!introTo) return `I don't know ${safePhrase(who, 40)} yet. Try their @handle, or "my card" for a plain card.`
    if (!network.users.some((u) => u.person_id === introTo)) return `${first(introTo)} isn't on StanOS yet, so I can't ask them. Try "my card" for a plain card.`
  }
  const card = makeCard(store, owner, introTo)
  const about = introTo ? `Whoever scans it gets offered a chat with ${first(introTo)}, and I'll ask ${first(introTo)} first.` : "Whoever scans it gets offered a chat with you."
  return `Your StanOS card: ${cardUrl(card)}\nShow the QR code to someone you meet. ${about}`
}

const state = (userId: string) => cacheGet<Onboarding>("card-onboard", userId)
const setState = (userId: string, s: Onboarding | null) => cacheSet("card-onboard", userId, s, s ? 7 * 86_400_000 : 1)

/**
 * Card onboarding, before the rest of the gateway: a scanned code, the name, then YES/NO to the
 * offered chat. Returns null when the text isn't part of a card flow.
 */
export async function routeCard(input: { store: Store; user: UserRow; text: string; messenger: Messenger; now: Date }): Promise<{ text: string; introId: string | null } | null> {
  const { store, user, text, messenger, now } = input
  const code = text.match(CODE_IN_TEXT)?.[1]?.toUpperCase()
  const card = code ? findCard(code) : null
  if (code && !card) return { text: "I don't recognise that card. Ask them to show it again?", introId: null }
  if (card) {
    if (card.owner === user.id) return { text: "That's your own card. Show it to someone you meet!", introId: null }
    setState(user.id, { code: card.code, step: user.name ? "offer" : "name" })
    const owner = first(cardOwner(card)?.personId ?? null, "A friend")
    if (!user.name) return { text: `Hey! ${owner} shared their StanOS card with you. What's your first name?`, introId: null }
    return { text: offer(store, user, card, now), introId: null }
  }

  const s = state(user.id)
  if (!s) return null
  const saved = findCard(s.code)
  if (!saved) { setState(user.id, null); return null }

  if (s.step === "name") {
    const name = safeFirstName(text.replace(/^(i'?m|my name is|it'?s|this is)\s+/i, "").trim(), "")
    if (!name || name.length > 30) return { text: "What's your first name?", introId: null }
    store.renameUser(user.id, name)
    return { text: offer(store, { ...user, name }, saved, now), introId: null }
  }

  // step "offer": YES or NO to the chat
  const yes = /^\s*(y|yes|yeah|yep|sure|ok|okay|down|let'?s do it|please)\b/i.test(text)
  const no = /^\s*(n|no|nope|not now|nah|no thanks)\b/i.test(text)
  if (!yes && !no) return null // anything else goes to the normal gateway
  setState(user.id, null)
  const after = " Want me to find more people for you? Text me your Instagram and X handles, like @name and @name."
  if (no) return { text: `No problem.${after}`, introId: null }
  const r = await acceptCard({ store, user, card: saved, now, messenger })
  return { text: `${r.text}${after}`, introId: null }
}

/** A web sign-up (QR → web page): a placeholder handle StanOS never texts. */
export const isWebUser = (u: { phone: string | null } | null | undefined) => Boolean(u?.phone?.startsWith("web:"))

/**
 * YES to a card's offer. First degree: the chat with the owner opens (or, for a web sign-up, the
 * page shows the owner's number and the owner is told). Second degree: StanOS asks the named
 * person; their yes opens the group, or for a web sign-up shares their number on the page.
 */
export async function acceptCard(input: { store: Store; user: UserRow; card: Card; now: Date; messenger: Messenger }): Promise<{ text: string; introId: string }> {
  const { store, user, card, now, messenger } = input
  const owner = network.users.find((u) => u.id === card.owner)
  if (!owner) throw new Error("card owner is gone")
  const id = `card-${card.code}-${user.id}`
  const existing = store.findIntro(id)
  if (existing) return { text: existing.status === "connected" ? "You're already connected." : "I'm already on it.", introId: id }
  const request = store.insertRequest({ userId: user.id, text: `card ${card.code}` })
  const stamp = now.toISOString()
  const web = isWebUser(user)
  if (!card.introTo) {
    // First degree: the owner agreed by sharing their card.
    const intro = store.insertIntro({
      ...blankIntro({ id, userId: user.id, requestId: request.id, path: { intro_id: "", friend_id: null, target_id: owner.person_id, score: 1, reason: "You met in person." } }),
      status: "asking_target", user_yes_at: stamp, target_asked_at: stamp, target_answer: "yes",
    })
    const opened = await openIntro({ store, intro, messenger })
    return { text: web ? `Here's ${first(owner.person_id)}'s number. Say hi!` : opened, introId: id }
  }
  const intro = store.insertIntro({
    ...blankIntro({ id, userId: user.id, requestId: request.id, path: { intro_id: "", friend_id: owner.person_id, target_id: card.introTo, score: 1, reason: `${first(owner.person_id)} met you in person and suggested it.` } }),
    status: "approved", user_yes_at: stamp, friend_asked_at: stamp, friend_answer: "yes",
  })
  // A web sign-up can't be added to a group, so the named person is told their number will be
  // shared: that's what their YES agrees to.
  const draft = web
    ? `Hi ${first(card.introTo)}, ${first(owner.person_id)} met ${safeFirstName(user.name)} in person and wants to introduce you. If you say yes, I'll send ${safeFirstName(user.name)} your number so they can text you. YES or NO.`
    : targetAskText(store, intro, user.name ?? "someone")
  const result = await sendAsk({ store, intro, to: "target", draft, messenger, now })
  return { text: result.waiting ? result.text : `Asking ${first(card.introTo)}. I'll put you in a chat if they say yes.`, introId: id }
}

/** The newcomer joins the network (met the owner in person, both ways); then the offer. */
export function offer(store: Store, user: UserRow, card: Card, now: Date): string {
  const owner = network.users.find((u) => u.id === card.owner)
  addUser({ id: user.id, person_id: user.person_id, phone: user.phone, name: user.name })
  if (owner) {
    const met = { source: "manual", met_count: 1, last_met_at: now.toISOString(), i_follow: true, follows_me: true }
    addConnection({ user_id: user.id, person_id: owner.person_id, ...met })
    addConnection({ user_id: owner.id, person_id: user.person_id, ...met })
    addFollow(user.person_id, owner.person_id, "manual")
    addFollow(owner.person_id, user.person_id, "manual")
  }
  setState(user.id, { code: card.code, step: "offer" })
  const o = first(owner?.person_id ?? null, "Your friend")
  const hi = `Nice to meet you, ${user.name}.`
  if (card.introTo) {
    const t = first(card.introTo)
    const bio = network.people.find((p) => p.id === card.introTo)?.bio
    return `${hi} ${o} wants to introduce you to ${t}${bio ? ` (${safePhrase(bio, 60)})` : ""}. Want to chat with ${t}? YES or NO.`
  }
  return `${hi} Want me to start a group chat with you and ${o}? YES or NO.`
}
