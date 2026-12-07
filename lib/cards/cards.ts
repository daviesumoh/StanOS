// Moot cards: meet someone IRL, they scan your card, and Moot does the rest.
//
//   Owner texts "my card" (or "card for @davies") → a link to their card page, with a QR code.
//   Scanning it opens iMessage to Moot with "Hi Moot! Luke's card: K7Q2XA" typed in.
//   (Older printed codes say "Hi StanOS!" instead: CODE_IN_TEXT ignores the greeting, so both work.)
//   The scan is a referral: the newcomer and Luke are linked at once (met in person, both ways).
//   Moot: "What's your name?" → first degree (plain card): the chat with Luke opens right away,
//   then sign-up continues. Second degree: "Luke wants to introduce you to Davies. Want to chat
//   with Davies? YES or NO." → YES → Moot asks Davies, and on his yes opens the group of three.
//
// /q/<plain code> is a fixed QR that opens whichever card the owner last made by text.

import { knownPersonFor, underDailyCap } from "@/lib/policy/reach"
import { createHash } from "node:crypto"
import { configuredLine } from "@/lib/linq/number"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore, Store, UserRow } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { blankIntro, openIntro, sendAsk } from "@/lib/intros/flow"
import { targetAskText } from "@/lib/intros/wording"
import { safeFirstName, safePhrase } from "@/lib/ranking/safe-text.ts"
import { addConnection, addFollow, addUser, network, personByHandle } from "@/lib/tools/network-data"

/**
 * kind "intro" (default): the scanner is offered a chat with the owner, or with introTo after
 * Moot asks them. kind "group": a mutual intro made on the spot. introTo agreed in advance
 * (armed), and a scan starts a group of the owner, introTo and the scanner at once.
 */
export type Card = { code: string; owner: string; introTo: string | null; kind?: "intro" | "group"; armed?: boolean }
type Onboarding = { code: string; step: "name" | "offer"; introId?: string }

/** The number a card texts. Same line the site and outbound messages use. */
export const stanosNumber = () => configuredLine()
export const publicUrl = () => (process.env.STANOS_PUBLIC_URL || "https://stanos-production.up.railway.app").replace(/\/$/, "")

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // no 0/O, 1/I/L
function codeFor(owner: string, introTo: string | null, kind: "intro" | "group" = "intro"): string {
  const h = createHash("sha256").update(`${owner}|${introTo ?? ""}${kind === "group" ? "|group" : ""}`).digest()
  return Array.from(h.subarray(0, 6), (b) => ALPHABET[b % ALPHABET.length]).join("")
}

const personName = (personId: string | null) => network.people.find((p) => p.id === personId)?.name ?? null
const first = (personId: string | null, fallback = "them") => safeFirstName(personName(personId), fallback)

/** The owner's card (stable per owner and intro target), saved so the code works after a restart. */
export function makeCard(store: LiveStore, owner: UserRow, introTo: string | null = null, kind: "intro" | "group" = "intro"): Card {
  // The owner must be in the network, so texts and group chats know their name and number.
  addUser({ id: owner.id, person_id: owner.person_id, phone: owner.phone, name: owner.name })
  const card: Card = { code: codeFor(owner.id, introTo, kind), owner: owner.id, introTo, ...(kind === "group" ? { kind, armed: false } : {}) }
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

/**
 * The fixed QR (Lock Screen, printouts): /q/<plain code> opens whichever card the owner made last
 * ("my card" or "my card for Davies"; never switched by someone else's reply). So the
 * printed code never changes, and the owner switches where it leads by texting Moot.
 */
export const setLiveCard = (ownerId: string, code: string) => cacheSet("live-card", ownerId, code, null)
export function liveCard(plainCode: string): Card | null {
  const plain = findCard(plainCode.toUpperCase())
  if (!plain || plain.introTo || plain.kind === "group") return null
  const code = cacheGet<string>("live-card", plain.owner)
  const live = code ? findCard(code) : null
  // An unarmed group card can't be scanned yet; fall back to the plain card.
  if (!live || live.owner !== plain.owner || (live.kind === "group" && !live.armed)) return plain
  return live
}
export const liveQrUrl = (ownerId: string) => `${publicUrl()}/q/${codeFor(ownerId, null)}`

/** A network user's plain card code, without texting Moot (for printing or the demo). */
export const plainCardCode = (userId: string) => codeFor(userId, null)

export function cardOwner(card: Card) {
  const u = network.users.find((x) => x.id === card.owner)
  return u ? { name: u.name ?? personName(u.person_id), personId: u.person_id, bio: network.people.find((p) => p.id === u.person_id)?.bio ?? null } : null
}

/** The text a scan types in for the newcomer. */
export function cardText(card: Card): string {
  return `Hi Moot! ${first(cardOwner(card)?.personId ?? null, "A friend")}'s ${card.kind === "group" ? "group code" : "card"}: ${card.code}`
}
/** sms: link with the text prefilled (iOS reads `&body=`). This is what the QR code holds. */
export const smsLink = (card: Card) => `sms:${stanosNumber()}&body=${encodeURIComponent(cardText(card))}`
export const cardUrl = (card: Card) => `${publicUrl()}/c/${card.code}`
/** Where the QR code goes: the web sign-up, which works for anyone (lib/cards/web.ts). */
export const joinUrl = (card: Card) => `${publicUrl()}/c/${card.code}/join`

export const CARD_COMMAND = /^\s*(my\s+)?(stanos\s+|moot\s+)?card\b(?:\s+(?:for|to)\s+(.+))?$/i
const CODE_IN_TEXT = /\b(?:card|group code|group)[:\s]+([A-HJ-NP-Z2-9]{6})\b/i
// "group with @davies", "chat with me and Davies", "mutual intro with @davies"
export const GROUP_COMMAND = /^\s*(?:make\s+(?:a\s+)?)?(?:(?:group(?:\s+chat)?|mutual(?:\s+intro)?)\s+(?:with\s+)?(?:me\s+and\s+)?|chat\s+with\s+me\s+and\s+)(@?[\w.\-]+(?:\s+[\w.\-]+)?)\s*$/i

/** A Moot user by @handle or name, for commands. */
function findUserPerson(who: string): string | null {
  const handle = who.replace(/^@/, "").toLowerCase()
  const byHandle = network.handles.find((h) => h.handle.toLowerCase() === handle)?.person_id
  const byName = network.people.find((p) => p.name?.toLowerCase() === who.toLowerCase() || p.name?.split(/\s+/)[0].toLowerCase() === who.toLowerCase())?.id
  return byHandle ?? personByHandle("instagram", handle)?.id ?? byName ?? null
}

/** The group text, and the sms: link that starts it from the scanner's own phone. */
export function groupBlurb(card: Card, newcomer: string): string {
  return `${first(cardOwner(card)?.personId ?? null, "Hey")}, ${first(card.introTo)}, meet ${safeFirstName(newcomer)}! ${first(cardOwner(card)?.personId ?? null, "A friend")} started this chat on Moot.`
}
export function groupLink(card: Card, newcomer: string): string | null {
  const owner = network.users.find((u) => u.id === card.owner)
  const other = network.users.find((u) => u.person_id === card.introTo)
  if (!owner?.phone || !other?.phone) return null
  // iOS reads sms:/open?addresses=a,b&body=; it opens one new group thread to both.
  return `sms:/open?addresses=${[owner.phone, other.phone].map(encodeURIComponent).join(",")}&body=${encodeURIComponent(`Hi ${first(owner.person_id)} and ${first(other.person_id)}! It's ${safeFirstName(newcomer)} 👋 (via Moot)`)}`
}

const consentKey = (userId: string) => userId
/**
 * "group with @davies": Moot checks with Davies once ("OK to share your number with someone
 * Luke's meeting?"); his yes arms the card, and Luke gets the QR.
 */
export async function groupCommand(store: LiveStore, owner: UserRow, text: string, messenger: Messenger): Promise<string> {
  const who = text.match(GROUP_COMMAND)?.[1]?.trim() ?? ""
  // Only someone you know, and the same answer for everyone else (it reveals nothing).
  const introTo = await knownPersonFor(owner.id, who, store)
  if (!introTo) return "I can only start a group with someone you or a friend know on Moot. Try their @handle."
  const other = network.users.find((u) => u.person_id === introTo)
  if (!other?.phone || other.phone.startsWith("web:")) return `${first(introTo)} isn't on Moot yet, so I can't add them to a chat.`
  if (other.id === owner.id) return "That's you! Name a friend to make the group with."
  const pending = cacheGet<{ code: string }>("group-consent", consentKey(other.id))
  if (pending) {
    // Theirs: wait. Someone else's: a neutral "later" that doesn't say anyone else asked.
    return findCard(pending.code)?.owner === owner.id ? `I've already asked ${first(introTo)}. I'll send your QR as soon as they answer.` : `I can't ask ${first(introTo)} right now. Try again in a bit.`
  }
  if (!underDailyCap("group", owner.id, 10)) return "That's 10 group asks today. Try again tomorrow."
  const card = makeCard(store, owner, introTo, "group")
  cacheSet("group-consent", consentKey(other.id), { code: card.code }, 2 * 86_400_000)
  await messenger.send(other.phone, `Hi ${first(introTo)}, ${safeFirstName(owner.name)} wants to start a group chat with you and someone they're meeting in person. OK if I share your number with them when they scan ${safeFirstName(owner.name)}'s Moot code? YES or NO.`)
  return `Asking ${first(introTo)} first. Once they're in, I'll send you the QR code to show.`
}

/** The named person's YES or NO to a group card. Null if they have no pending group question. */
export async function routeGroupConsent(input: { store: LiveStore; user: UserRow; text: string; messenger: Messenger }): Promise<{ text: string; introId: string | null } | null> {
  const pending = cacheGet<{ code: string }>("group-consent", consentKey(input.user.id))
  if (!pending) return null
  const yes = /^\s*(y|yes|yeah|yep|sure|ok|okay|down)\b/i.test(input.text)
  const no = /^\s*(n|no|nope|nah|not now)\b/i.test(input.text)
  if (!yes && !no) return null
  cacheSet("group-consent", consentKey(input.user.id), null, 1)
  const card = findCard(pending.code)
  const owner = card && network.users.find((u) => u.id === card.owner)
  if (!card || !owner) return { text: "That request expired.", introId: null }
  if (no) {
    await input.messenger.send(owner.phone, `${safeFirstName(input.user.name)} would rather not this time.`).catch(() => undefined)
    return { text: "No problem. I won't share your number.", introId: null }
  }
  cacheSet("card", card.code, { ...card, armed: true }, null)
  await input.messenger.send(owner.phone, `${safeFirstName(input.user.name)} is in. Show this QR code to the person you're with: ${cardUrl(card)}`).catch(() => undefined)
  return { text: `Thanks! When they scan ${safeFirstName(owner.name)}'s code, I'll put the three of you in a group.`, introId: null }
}

/**
 * A scan of an armed group card, once the scanner's name is known: they join the network (met the
 * owner in person, introduced to the other), and the group starts. Moot creates it when it can
 * text everyone; otherwise the scanner starts it from their own phone (groupLink).
 */
export async function joinGroup(input: { store: LiveStore; user: UserRow; card: Card; now: Date; messenger: Messenger }): Promise<{ text: string; created: boolean }> {
  const { store, user, card, now, messenger } = input
  offer(store, user, card, now) // adds them to the network: met the owner in person
  const other = network.users.find((u) => u.person_id === card.introTo)
  const owner = network.users.find((u) => u.id === card.owner)
  if (other) {
    const intro = { source: "manual", met_count: 1, last_met_at: now.toISOString() }
    addConnection({ user_id: user.id, person_id: other.person_id, ...intro })
    addConnection({ user_id: other.id, person_id: user.person_id, ...intro })
  }
  setState(user.id, null)
  const name = safeFirstName(user.name)
  const blurb = groupBlurb(card, name)
  if (owner?.phone && other?.phone && !user.phone.startsWith("web:")) {
    try {
      await messenger.group([user.phone, owner.phone, other.phone], blurb)
      return { text: `Done! You're in a group with ${first(owner.person_id)} and ${first(other.person_id)}.`, created: true }
    } catch { /* fall through: they start it themselves */ }
  }
  for (const p of [owner, other]) if (p?.phone) await messenger.send(p.phone, `${name} just scanned ${first(owner?.person_id ?? null)}'s Moot code. Watch for a group text from them.`).catch(() => undefined)
  return { text: `Tap below to start the group with ${first(owner?.person_id ?? null)} and ${first(card.introTo)}.`, created: false }
}

/** "my card" / "card for @davies": the owner's card link, or why it can't be made. */
export async function cardCommand(store: LiveStore, owner: UserRow, text: string): Promise<string> {
  const m = text.match(CARD_COMMAND)
  const who = m?.[3]?.trim()
  let introTo: string | null = null
  if (who) {
    // Only someone you know who's on Moot; one answer for everyone else, so it reveals nothing.
    introTo = await knownPersonFor(owner.id, who, store)
    if (!introTo || !network.users.some((u) => u.person_id === introTo)) return `I can only make an intro card for someone you or a friend know on Moot. Try "my card" for a plain card.`
  }
  const card = makeCard(store, owner, introTo)
  setLiveCard(owner.id, card.code)
  const about = introTo ? `Whoever scans it gets offered a chat with ${first(introTo)}, and I'll ask ${first(introTo)} first.` : "Whoever scans it gets offered a chat with you."
  return `Your Moot card: ${cardUrl(card)}\nShow the QR code to someone you meet. ${about}\nYour fixed QR (${liveQrUrl(owner.id)}) now opens this card too.`
}

const state = (userId: string) => cacheGet<Onboarding>("card-onboard", userId)
// A half-finished card sign-up lapses after 2 hours, so a later "hi" isn't read as an answer to it.
const setState = (userId: string, s: Onboarding | null) => cacheSet("card-onboard", userId, s, s ? 2 * 3_600_000 : 1)

/** The card's owner, however they reached Moot (same user, person, or phone). */
function ownsCard(card: Card, user: UserRow): boolean {
  if (card.owner === user.id) return true
  const owner = network.users.find((u) => u.id === card.owner)
  return Boolean(owner && (owner.person_id === user.person_id || (owner.phone && owner.phone === user.phone)))
}

/** Greetings and one-word replies that are never a first name. */
const NOT_A_NAME = /^(hi+|hey+|hello|yo+|sup|hiya|howdy|ok(ay)?|yes|yeah|yep|no|nope|thanks|thank you|ty|lol|what|who|why|hm+|test(ing)?)$/i

/**
 * Card onboarding, before the rest of the gateway: a scanned code, the name, then YES/NO to the
 * offered chat. Returns null when the text isn't part of a card flow.
 */
export async function routeCard(input: { store: LiveStore; user: UserRow; text: string; messenger: Messenger; now: Date }): Promise<{ text: string; introId: string | null } | null> {
  const { store, user, text, messenger, now } = input
  const code = text.match(CODE_IN_TEXT)?.[1]?.toUpperCase()
  const card = code ? findCard(code) : null
  if (code && !card) return { text: "I don't recognise that card. Ask them to show it again?", introId: null }
  if (card) {
    if (ownsCard(card, user)) return { text: "That's your own card. Show it to someone you meet!", introId: null }
    if (card.kind === "group" && !card.armed) return { text: `${first(card.introTo)} hasn't said yes yet. Try again in a minute.`, introId: null }
    setState(user.id, { code: card.code, step: user.name ? "offer" : "name" })
    // The referral edge exists from the scan, before any answer; a new one tells the owner.
    // Not awaited: the owner's text must never hold up the scanner's reply (Linq waits 10 s at most).
    if (linkScan(user, card, now)) void tellOwnerScanned(user, card, messenger, now)
    const owner = first(cardOwner(card)?.personId ?? null, "A friend")
    if (!user.name) return { text: card.kind === "group" ? `Hey! ${owner} wants to put you in a group chat with ${first(card.introTo)}. What's your first name?` : `Hey! ${owner} shared their Moot card with you. What's your first name?`, introId: null }
    if (card.kind === "group") {
      const g = await joinGroup({ store, user, card, now, messenger })
      const link = g.created ? null : groupLink(card, user.name)
      return { text: link ? `${g.text}\n${link}` : g.text, introId: null }
    }
    if (!card.introTo) return await chatNow(store, user, card, now, messenger)
    return { text: offer(store, user, card, now), introId: null }
  }

  const s = state(user.id)
  if (!s) return null
  const saved = findCard(s.code)
  // Never onboard someone onto their own card (e.g. state left from before they were recognised).
  if (!saved || ownsCard(saved, user)) { setState(user.id, null); return null }

  if (s.step === "name") {
    const bare = text.replace(/^(i'?m|my name is|it'?s|this is)\s+/i, "").replace(/[!.?,]+$/, "").trim()
    const name = NOT_A_NAME.test(bare) ? "" : safeFirstName(bare, "")
    if (!name || name.length > 30) return { text: "Hey! What's your first name?", introId: null }
    await store.renameUser(user.id, name)
    if (saved.kind === "group") {
      const g = await joinGroup({ store, user: { ...user, name }, card: saved, now, messenger })
      const link = g.created ? null : groupLink(saved, name)
      return { text: link ? `${g.text}\n${link}` : g.text, introId: null }
    }
    if (!saved.introTo) return await chatNow(store, { ...user, name }, saved, now, messenger)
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

/** A web sign-up (QR → web page): a placeholder handle Moot never texts. */
export const isWebUser = (u: { phone: string | null } | null | undefined) => Boolean(u?.phone?.startsWith("web:"))

/**
 * YES to a card's offer. First degree: the chat with the owner opens (or, for a web sign-up, the
 * page shows the owner's number and the owner is told). Second degree: Moot asks the named
 * person; their yes opens the group, or for a web sign-up shares their number on the page.
 */
export async function acceptCard(input: { store: LiveStore; user: UserRow; card: Card; now: Date; messenger: Messenger }): Promise<{ text: string; introId: string }> {
  const { store, user, card, now, messenger } = input
  const owner = network.users.find((u) => u.id === card.owner)
  if (!owner) throw new Error("card owner is gone")
  const id = `card-${card.code}-${user.id}`
  const existing = await store.findIntro(id)
  if (existing) return { text: existing.status === "connected" ? "You're already connected." : "I'm already on it.", introId: id }
  const request = await store.insertRequest({ userId: user.id, text: `card ${card.code}` })
  const stamp = now.toISOString()
  const web = isWebUser(user)
  if (!card.introTo) {
    // First degree: the owner agreed by sharing their card. Capped, since a fixed QR can be printed.
    if (!underDailyCap("card-chat", card.code, 20, now)) return { text: `${first(owner.person_id)}'s card has had a lot of scans today. Text ${first(owner.person_id)} directly, or try tomorrow.`, introId: id }
    const intro = await store.insertIntro({
      ...blankIntro({ id, userId: user.id, requestId: request.id, path: { intro_id: "", friend_id: null, target_id: owner.person_id, score: 1, reason: "You met in person." } }),
      // "approved", not "asking_target": the owner already agreed, so this mustn't count as an open
      // ask (the owner may be mid-ask on something else, and the open-ask index would throw).
      status: "approved", user_yes_at: stamp, target_asked_at: stamp, target_answer: "yes",
    })
    const opened = await openIntro({ store, intro, messenger })
    return { text: web ? `Here's ${first(owner.person_id)}'s number. Say hi!` : opened, introId: id }
  }
  const intro = await store.insertIntro({
    ...blankIntro({ id, userId: user.id, requestId: request.id, path: { intro_id: "", friend_id: owner.person_id, target_id: card.introTo, score: 1, reason: `${first(owner.person_id)} met you in person and suggested it.` } }),
    status: "approved", user_yes_at: stamp, friend_asked_at: stamp, friend_answer: "yes",
  })
  // A web sign-up can't be added to a group, so the named person is told their number will be
  // shared: that's what their YES agrees to.
  const draft = web
    ? `Hi ${first(card.introTo)}, ${first(owner.person_id)} met ${safeFirstName(user.name)} in person and wants to introduce you. If you say yes, I'll send ${safeFirstName(user.name)} your number so they can text you. YES or NO.`
    : await targetAskText(store, intro, user.name ?? "someone")
  // Each scan asks the named person, so scans are capped: 20 a day per card and per person.
  if (!underDailyCap("card-ask", card.code, 20, now) || !underDailyCap("card-target", card.introTo, 20, now)) {
    await store.updateIntro(intro.id, { status: "expired" })
    return { text: `${first(card.introTo)} has had a lot of asks today. Try again tomorrow, or text ${first(owner.person_id)} directly.`, introId: id }
  }
  const result = await sendAsk({ store, intro, to: "target", draft, messenger, now })
  return { text: result.waiting ? result.text : `Asking ${first(card.introTo)}. I'll put you in a chat if they say yes.`, introId: id }
}

/**
 * The scan is a referral: the newcomer and the card's owner are linked at once, both ways, as people
 * who met in person (a strong tie for ranking), labelled with the card, and the referral is kept.
 */
export function linkScan(user: UserRow, card: Card, now: Date): boolean {
  const owner = network.users.find((u) => u.id === card.owner)
  addUser({ id: user.id, person_id: user.person_id, phone: user.phone, name: user.name })
  if (!owner) return false
  // Already connected (say, an imported "cofounder" tie): leave that tie and its label alone.
  const known = network.connections.some((c) => (c.user_id === user.id && c.person_id === owner.person_id) || (c.user_id === owner.id && c.person_id === user.person_id))
  if (known) return false
  const met = { source: "manual", met_count: 1, last_met_at: now.toISOString(), i_follow: true, follows_me: true }
  addConnection({ user_id: user.id, person_id: owner.person_id, ...met, label: `met via ${safeFirstName(owner.name, "their")}'s Moot card` })
  addConnection({ user_id: owner.id, person_id: user.person_id, ...met, label: "scanned your Moot card" })
  addFollow(user.person_id, owner.person_id, "manual")
  addFollow(owner.person_id, user.person_id, "manual")
  if (!cacheGet("referred-by", user.id)) cacheSet("referred-by", user.id, { owner: owner.id, code: card.code, at: now.toISOString() }, null)
  return true
}

type Referral = { owner: string; code: string; at: string; told?: boolean }

/** The owner hears the moment a new person scans their card (the "who" follows at sign-up). */
async function tellOwnerScanned(user: UserRow, card: Card, messenger: Messenger, now: Date): Promise<void> {
  const owner = network.users.find((u) => u.id === card.owner)
  if (!owner?.phone || isWebUser(owner)) return
  if (!underDailyCap("card-scan-tell", card.code, 10, now)) return // a printed QR mustn't flood the owner
  // Promise the "who" only when it will come: this owner holds the referral and sign-up isn't done.
  const ref = cacheGet<Referral>("referred-by", user.id)
  const willTell = ref?.owner === owner.id && !ref.told && !user.socials_skipped && !(await hasSocials(user))
  await messenger.send(owner.phone, willTell ? "Someone just scanned your Moot card. I'll text you who they are once they sign up." : "Someone just scanned your Moot card.").catch(() => undefined)
}
let hasSocials = async (_user: UserRow) => false
/** Wired by the gateway (it owns the store's handle lookups). */
export const setHasSocials = (f: (user: UserRow) => Promise<boolean>) => { hasSocials = f }

/**
 * Sign-up finished for someone who came in through a card: the owner gets their name and the
 * handles they gave (they scanned the owner's card to meet them), once.
 */
export async function tellOwnerSignedUp(store: LiveStore, user: UserRow, handles: Array<{ platform: string; handle: string }>, messenger: Messenger): Promise<void> {
  const ref = cacheGet<Referral>("referred-by", user.id)
  if (!ref || ref.told) return
  const owner = network.users.find((u) => u.id === ref.owner)
  cacheSet("referred-by", user.id, { ...ref, told: true }, null)
  if (!owner?.phone || isWebUser(owner)) return
  // Handles only if they said yes to chatting with the owner (their chat opened); otherwise just the name.
  const intro = await store.findIntro(`card-${ref.code}-${user.id}`)
  const agreed = Boolean(intro && intro.status !== "declined" && intro.status !== "expired")
  const APP: Record<string, string> = { instagram: "ig", x: "x", tiktok: "tiktok", linkedin: "linkedin" }
  const list = agreed ? handles.map((h) => (h.platform === "linkedin" ? `linkedin ${safePhrase(h.handle, 40)}` : `${APP[h.platform] ?? h.platform} @${safePhrase(h.handle, 40)}`)).join(", ") : ""
  const who = safeFirstName(user.name, "The person who scanned your card")
  await messenger.send(owner.phone, `${who} just finished signing up on Moot${list ? ` (${list})` : ""}. They're in your network now, as someone you met in person.`).catch(() => undefined)
}

/** First degree: the scan and the owner's card are both agreement, so the chat opens now; sign-up follows. */
async function chatNow(store: LiveStore, user: UserRow, card: Card, now: Date, messenger: Messenger): Promise<{ text: string; introId: string | null }> {
  linkScan(user, card, now)
  setState(user.id, null)
  const hi = user.name && !NOT_A_NAME.test(user.name.trim()) ? `Nice to meet you, ${user.name}! ` : ""
  const r = await acceptCard({ store, user, card, now, messenger })
  return { text: `${hi}${r.text} Want me to find more people for you? Text me your Instagram and X handles, like @name and @name.`, introId: r.introId }
}

/** The newcomer joins the network (met the owner in person, both ways); then the offer. */
export function offer(store: LiveStore, user: UserRow, card: Card, now: Date): string {
  const owner = network.users.find((u) => u.id === card.owner)
  linkScan(user, card, now)
  setState(user.id, { code: card.code, step: "offer" })
  const o = first(owner?.person_id ?? null, "Your friend")
  const hi = user.name && !NOT_A_NAME.test(user.name.trim()) ? `Nice to meet you, ${user.name}.` : "Nice to meet you!"
  if (card.introTo) {
    const t = first(card.introTo)
    const bio = network.people.find((p) => p.id === card.introTo)?.bio
    return `${hi} ${o} wants to introduce you to ${t}${bio ? ` (${safePhrase(bio, 60)})` : ""}. Want to chat with ${t}? YES or NO.`
  }
  return `${hi} Want me to start a group chat with you and ${o}? YES or NO.`
}
