// A friend's StanOS card: if you know someone directly (first degree, lib/policy/reach.ts) and
// they're on StanOS, you can pull up their plain card, by text ("Rohan's card") or on the web.
//
// Everyone else gets one neutral answer, whether they aren't connected to you or aren't on
// StanOS, so this can't be used to find out who is on StanOS. The card page shows the owner's
// first name and bio, never a phone number.

import type { LiveStore, UserRow } from "@/lib/db/memory"
import { getStore } from "@/lib/db/memory"
import { safeFirstName } from "@/lib/ranking/safe-text.ts"
import { knownPersonFor, reach } from "@/lib/policy/reach"
import { network } from "@/lib/tools/network-data"
import { cardUrl, findCard, plainCardCode, type Card } from "@/lib/cards/cards"

// "Rohan's card", "show me Davies's card", "@rohan.stanos's stanos card", "card of @handle".
// Never "my card" / "card for X" (CARD_COMMAND, an intro card), which is checked first.
export const FRIEND_CARD_COMMAND = /^\s*(?:(?:show|send|give|get|pull\s+up|open)\s+(?:me\s+)?)?(?:(@?[\w.\-]+(?:\s+[A-Za-z][\w\-]*)?)['’]s?\s+(?:stanos\s+)?card|(?:the\s+)?(?:stanos\s+)?card\s+of\s+(@?[\w.\-]+(?:\s+[A-Za-z][\w\-]*)?))\s*[.!?]*\s*$/i

export const FRIEND_CARD_DENIED = "I can only show cards of people you know directly on StanOS."

const firstName = (personId: string) => safeFirstName(network.people.find((p) => p.id === personId)?.name ?? null, "them")
const plainCardOf = (personId: string): Card | null => {
  const u = network.users.find((x) => x.person_id === personId)
  return u ? findCard(plainCardCode(u.id)) : null
}

/** The plain card of someone the user knows directly who is on StanOS, else null. */
export async function friendCardFor(userId: string, who: string, store: LiveStore = getStore()): Promise<Card | null> {
  const name = who.trim().replace(/[.!?]+$/, "")
  if (!name || /^(my|me|your|our)$/i.test(name)) return null
  const pid = await knownPersonFor(userId, name, store, 1)
  return pid ? plainCardOf(pid) : null
}

/** The iMessage reply to "Rohan's card". */
export async function friendCardCommand(store: LiveStore, user: UserRow, text: string): Promise<string> {
  const m = text.match(FRIEND_CARD_COMMAND)
  const card = await friendCardFor(user.id, m?.[1] ?? m?.[2] ?? "", store)
  if (!card) return FRIEND_CARD_DENIED
  const owner = network.users.find((u) => u.id === card.owner)!
  const name = firstName(owner.person_id)
  return `${name}'s StanOS card: ${cardUrl(card)}\nWhoever scans it gets offered a chat with ${name}.`
}

/** For the web: plain card codes of the user's first-degree people who are on StanOS, by person. */
export async function friendCardCodes(userId: string, store: LiveStore = getStore()): Promise<Map<string, string>> {
  const { map } = await reach(userId, store)
  const out = new Map<string, string>()
  for (const [pid, d] of map) {
    if (d !== 1) continue
    const card = plainCardOf(pid)
    if (card) out.set(pid, card.code)
  }
  return out
}
