// On-the-spot intros: a friend texts "intro Alice and Maya" (say, at a party with both). StanOS
// asks Alice and Maya at once ("Rohan wants to introduce you to Maya. OK? YES or NO"); when both
// say yes, it opens a group of the three with a line about each. Both agree before any number is
// shared, as with every intro.

import { aboutMe, ownAbout, shareLevel } from "@/lib/account/about-me"
import { degreeOf, underDailyCap } from "@/lib/policy/reach"
import { randomBytes } from "node:crypto"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore, Store, UserRow } from "@/lib/db/memory"
import { isBlockedChat, type Messenger } from "@/lib/intros/flow"
import { safeFirstName, safePhrase } from "@/lib/ranking/safe-text.ts"
import { addConnection, network, personByHandle } from "@/lib/tools/network-data"

// "intro me to Davies" is the sender asking for themselves: not an on-the-spot intro, so the agent takes it.
export const SPOT_COMMAND = /^\s*intro(?:duce)?\s+(?!(?:me|myself)\b)(@?[\w.\-]+)\s+(?:and|&|\+|to|with)\s+(@?[\w.\-]+)\s*[.!]?\s*$/i
type Spot = { id: string; friend: string; a: string; b: string; yes: string[] }
const DAY = 86_400_000

function findUser(who: string) {
  const handle = who.replace(/^@/, "").toLowerCase()
  const pid = network.handles.find((h) => h.handle.toLowerCase() === handle)?.person_id
    ?? personByHandle("instagram", handle)?.id
    ?? network.people.find((p) => p.name?.toLowerCase() === who.toLowerCase() || p.name?.split(/\s+/)[0].toLowerCase() === who.toLowerCase())?.id
  return pid ? network.users.find((u) => u.person_id === pid && u.phone && !u.phone.startsWith("web:")) ?? null : null
}
const nameOf = (u: { name?: string | null; person_id: string }) => safeFirstName(u.name ?? network.people.find((p) => p.id === u.person_id)?.name, "them")
/** The line about someone, as their sharing level allows (lib/account/about-me.ts). */
const bioOf = (personId: string) => {
  const user = network.users.find((u) => u.person_id === personId)
  if (user && shareLevel(user.id) < 2) return null
  if (ownAbout(personId) !== undefined) { const own = aboutMe(personId); return own ? safePhrase(own.replace(/[.!]+$/, ""), 70) : null }
  const p = network.people.find((x) => x.id === personId) as { bio?: string | null; role?: string | null; org?: string | null } | undefined
  return p?.bio ? safePhrase(p.bio.replace(/[.!]+$/, ""), 70) : p?.role ? safePhrase([p.role, p.org && `at ${p.org}`].filter(Boolean).join(" "), 50) : null
}

export async function spotCommand(friend: UserRow, text: string, messenger: Messenger): Promise<string> {
  const [, wa, wb] = text.match(SPOT_COMMAND) ?? []
  const a = findUser(wa ?? ""), b = findUser(wb ?? "")
  if (!a || !b) return `I need both on StanOS to make the chat. I couldn't find ${!a ? safePhrase(wa ?? "", 30) : safePhrase(wb ?? "", 30)}: try their @handle.`
  if (a.id === b.id) return "Those are the same person."
  if (a.id === friend.id || b.id === friend.id) return "To meet someone yourself, text \"I want to meet @them\"."
  // You can introduce people you know, not strangers to each other and to you.
  if ((await degreeOf(friend.id, a.person_id)) !== 1 || (await degreeOf(friend.id, b.person_id)) !== 1) return "I can only introduce people you know. Are you connected with both of them on StanOS?"
  if (!underDailyCap("spot", friend.id, 10)) return "That's 10 intros today. Try again tomorrow."
  const spot: Spot = { id: randomBytes(6).toString("hex"), friend: friend.id, a: a.id, b: b.id, yes: [] }
  cacheSet("spot", spot.id, spot, DAY)
  const f = safeFirstName(friend.name, "A friend")
  for (const [me, other] of [[a, b], [b, a]] as const) {
    cacheSet("spot-ask", me.id, spot.id, DAY)
    const bio = bioOf(other.person_id)
    await messenger.send(me.phone, `${f} wants to introduce you to ${nameOf(other)}${bio ? ` (${bio})` : ""}. OK if I put the three of you in a group chat? YES or NO.`)
  }
  return `Asking ${nameOf(a)} and ${nameOf(b)}. I'll open the group as soon as both say yes.`
}

/** A YES or NO from someone asked by spotCommand. Null if they have no pending ask. */
export async function routeSpot(input: { store: LiveStore; user: UserRow; text: string; messenger: Messenger; now: Date }): Promise<{ text: string; introId: string | null } | null> {
  const id = cacheGet<string>("spot-ask", input.user.id)
  if (!id) return null
  const yes = /^\s*(y|yes|yeah|yep|sure|ok|okay|down)\b/i.test(input.text)
  const no = /^\s*(n|no|nope|nah|not now)\b/i.test(input.text)
  if (!yes && !no) return null
  cacheSet("spot-ask", input.user.id, null, 1)
  const spot = cacheGet<Spot>("spot", id)
  if (!spot) return { text: "That intro expired.", introId: null }
  const users = [spot.friend, spot.a, spot.b].map((u) => network.users.find((x) => x.id === u))
  const [friend, a, b] = users
  if (!friend || !a || !b) return { text: "That intro expired.", introId: null }
  if (no) {
    cacheSet("spot", id, null, 1)
    const other = input.user.id === a.id ? b : a
    cacheSet("spot-ask", other.id, null, 1)
    await input.messenger.send(friend.phone, `${nameOf(input.user.id === a.id ? a : b)} can't do it right now. No one else was told.`).catch(() => undefined)
    return { text: "No problem. I won't share your number.", introId: null }
  }
  const next = { ...spot, yes: [...new Set([...spot.yes, input.user.id])] }
  cacheSet("spot", id, next, DAY)
  if (next.yes.length < 2) return { text: `Thanks! Waiting on ${nameOf(input.user.id === a.id ? b : a)}.`, introId: null }
  // Both agreed: the group, with a line about each, and a met-in-person tie both ways.
  cacheSet("spot", id, null, 1)
  const line = (u: typeof a) => { const bio = bioOf(u.person_id); return bio ? `${nameOf(u)}: ${bio}.` : null }
  const blurb = [`${nameOf(a)}, meet ${nameOf(b)}! ${nameOf(friend)} introduced you on StanOS.`, line(a), line(b)].filter(Boolean).join("\n")
  const met = { source: "manual", met_count: 1, last_met_at: input.now.toISOString() }
  addConnection({ user_id: a.id, person_id: b.person_id, ...met })
  addConnection({ user_id: b.id, person_id: a.person_id, ...met })
  try {
    const sent = await input.messenger.group([a.phone, b.phone, friend.phone], blurb)
    // Linq returns a "blocked-" id when a recipient isn't allowed: no group was made.
    if (isBlockedChat(sent.chatId)) throw new Error("group blocked")
    return { text: "Both said yes. You're in a group now!", introId: null }
  } catch {
    for (const [me, other] of [[a, b], [b, a]] as const) {
      if (me.id !== input.user.id) await input.messenger.send(me.phone, `${nameOf(other)} said yes too! Text them: ${other.phone}`).catch(() => undefined)
    }
    return { text: `Both said yes! Text ${nameOf(input.user.id === a.id ? b : a)}: ${(input.user.id === a.id ? b : a).phone}`, introId: null }
  }
}
