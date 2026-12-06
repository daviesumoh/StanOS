// The warm walk-up: once an intro connects, each side gets a short brief in their own thread:
// who the other person is, an opener, and where to find them if it's an event. Public facts only
// (bios, roles, the event, the stated purpose): the ranking's reason line carries the requester's
// private signals ("you DMed Priya") and never goes to the target.

import { ownAbout, shareLevel, sharedTie } from "@/lib/account/about-me"
import { cacheGet } from "@/lib/cache"
import type { LiveStore, IntroRow, Store } from "@/lib/db/memory"
import type { Goal } from "@/lib/ranking/parse-request.ts"
import { safeFirstName, safePhrase } from "@/lib/ranking/safe-text.ts"
import { network } from "@/lib/tools/network-data"
import { purposeOf } from "./wording"

type Person = { name: string | null; bio: string | null; role: string | null; org: string | null }
const personOf = (id: string | null): Person | null => (id ? ((network.people.find((p) => p.id === id) as unknown as Person) ?? null) : null)

/** One line about someone: their bio, else role and org. */
function about(p: Person | null): string | null {
  if (!p) return null
  if (p.bio) return safePhrase(p.bio.replace(/\s+/g, " ").replace(/[.!]+$/, ""), 90) || null
  const ro = [p.role, p.org && `at ${p.org}`].filter(Boolean).join(" ")
  return ro ? safePhrase(ro, 60) : null
}

/** A conversation opener from what they do. */
function opener(p: Person | null): string | null {
  if (!p) return null
  const first = safeFirstName(p.name, "them")
  if (p.bio) {
    const topic = p.bio.split(/[.!?;]|\s[-–—]\s/)[0]
      .replace(/^(i'?m|i|we)\s+/i, "")
      .replace(/^(builds?|building|makes?|making|runs?|running|works? on|working on|founder of|co-?founder of|creator of)\s+/i, "")
      .trim()
    if (topic) return `ask ${first} about ${safePhrase(topic, 60)}`
  }
  if (p.org) return `ask ${first} what they're working on at ${safePhrase(p.org, 40)}`
  return null
}

/** The event the intro is for, when the request named one and its page was read. */
async function eventTitle(store: LiveStore, intro: IntroRow): Promise<string | null> {
  const goal = (intro.request_id ? (await store.findRequest(intro.request_id))?.goal : null) as Partial<Goal> | null
  const url = goal?.event_url
  if (!url) return null
  const page = /^https?:\/\//.test(url) ? url : `https://${url}`
  return cacheGet<{ title?: string | null }>("event", page)?.title ?? null
}

export async function briefs(store: LiveStore, intro: IntroRow): Promise<{ toRequester: string | null; toTarget: string | null }> {
  const requester = await store.findUserById(intro.user_id)
  const rPerson = personOf(requester?.person_id ?? null) ?? (requester ? { name: requester.name, bio: null, role: null, org: null } : null)
  const tPerson = personOf(intro.target_id)
  const friend = personOf(intro.friend_id)
  const r = safeFirstName(requester?.name ?? rPerson?.name, "your friend")
  const t = safeFirstName(tPerson?.name, "them")
  const ev = await eventTitle(store, intro)
  const goal = (intro.request_id ? (await store.findRequest(intro.request_id))?.goal : null) as Partial<Goal> | null
  const purpose = purposeOf(goal)
  // What the target hears about the requester follows the requester's sharing level
  // (lib/account/about-me.ts): nothing past their name at 1; at 2 their own about me, or, if they
  // never wrote one, the bio/role research found (as before the setting existed); the tie at 3.
  const own = requester ? ownAbout(requester.person_id) : undefined
  const rShown: Person | null = !requester || shareLevel(requester.id) < 2 ? null
    : own !== undefined ? { name: rPerson?.name ?? null, bio: own || null, role: null, org: null }
    : rPerson
  const tAbout = about(tPerson), rAbout = about(rShown)
  const tOpen = opener(tPerson), rOpen = opener(rShown)
  const rTie = sharedTie(requester ? { id: requester.id, name: requester.name ?? rPerson?.name } : null, intro.friend_id ? { id: intro.friend_id, name: friend?.name } : null)

  const toRequester = [
    `Before you meet ${t}:`,
    tAbout ? `About ${t}: ${tAbout}.` : null,
    tOpen && !(tAbout && tOpen.toLowerCase().includes(tAbout.toLowerCase().slice(0, 25))) ? `Opener: ${tOpen}.` : null,
    ev ? `You're both at ${safePhrase(ev, 60)}, so look for each other there.` : null,
  ].filter(Boolean).join(" ")
  const toTarget = [
    `Heads-up: ${r}${rAbout ? ` (${rAbout})` : ""} ${ev ? `will come say hi at ${safePhrase(ev, 60)}` : "is keen to connect"}${purpose ? ` about ${purpose}` : ""}.`,
    friend?.name ? `${safeFirstName(friend.name)} vouched for them.` : null,
    rTie ? `${rTie}.` : null,
    rOpen && !(rAbout && rOpen.toLowerCase().includes(rAbout.toLowerCase().slice(0, 25))) ? `Opener: ${rOpen}.` : null,
  ].filter(Boolean).join(" ")
  // A brief with nothing past its first line isn't worth a text.
  return { toRequester: tAbout || tOpen || ev ? toRequester : null, toTarget }
}
