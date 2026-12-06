// Asking people to ask people: a two-hop intro (lib/tools/network.ts twoHopPaths). The friend
// (F) is asked first: "Davies knows Maya. OK if I ask Davies, saying you suggested it?" F's YES
// hands the intro to Davies (U), who is asked as the friend, with F's name as the vouch. From
// there it's a normal intro: U's YES asks Maya, or emails her if she's not on StanOS.

import { cacheGet, cacheSet } from "@/lib/cache"
import type { IntroRow, LiveStore } from "@/lib/db/memory"
import { safeFirstName } from "@/lib/ranking/safe-text.ts"
import { network } from "@/lib/tools/network-data"
import { purposeFor } from "./wording"

const DAY = 86_400_000
const first = (personId: string | null | undefined, fallback = "them") => safeFirstName(network.people.find((p) => p.id === personId)?.name, fallback)

export const rememberVia = (introId: string, viaPersonId: string) => cacheSet("via", introId, viaPersonId, 30 * DAY)
export const viaOf = (introId: string) => cacheGet<string>("via", introId)
export const voucherOf = (introId: string) => cacheGet<string>("vouched-by", introId)

async function about(store: LiveStore, intro: IntroRow): Promise<string> {
  const p = await purposeFor(store, intro)
  return p ? ` about ${p}` : ""
}

/** To F: may I ask U on your behalf? */
export async function viaFriendDraft(store: LiveStore, intro: IntroRow, requesterName: string): Promise<string> {
  const u = first(viaOf(intro.id))
  return `Hey ${first(intro.friend_id, "there")}, ${safeFirstName(requesterName, "a friend")} wants to meet ${first(intro.target_id)}${await about(store, intro)}. Your friend ${u} knows ${first(intro.target_id)}. OK if I ask ${u} to introduce them, and say you suggested it? YES or NO.`
}

/** To U, once F said yes: F's vouch, then the usual ask. */
export async function vouchedDraft(store: LiveStore, intro: IntroRow, requesterName: string, voucher: string): Promise<string> {
  return `Hey ${first(intro.friend_id, "there")}, ${first(voucher, "a friend")} suggested you: ${safeFirstName(requesterName, "their friend")} wants to meet ${first(intro.target_id)}${await about(store, intro)}, and ${first(voucher, "they")} thought you'd be the right person to introduce them. OK to make the intro? YES or NO.`
}

/**
 * F said YES to a two-hop ask: the intro moves to U. Returns the new friend's person id, or null
 * if this intro isn't two-hop.
 */
export async function handOff(store: LiveStore, intro: IntroRow): Promise<string | null> {
  const via = viaOf(intro.id)
  if (!via || intro.friend_id === via) return null
  cacheSet("via", intro.id, null, 1)
  cacheSet("vouched-by", intro.id, intro.friend_id, 30 * DAY)
  await store.updateIntro(intro.id, { friend_id: via, friend_answer: null, friend_asked_at: null, status: "approved", draft: null }, { status: intro.status, relay: intro.relay ?? null })
  return via
}
