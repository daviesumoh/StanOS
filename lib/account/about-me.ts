// What StanOS tells people about you in intros, and how much it shares.
//
// - About me: one short line the user writes ("I make cooking videos in Toronto"), on the web
//   (/you) or by text ("about me: …"). Kept in the persisted cache under the person's id: the
//   people row's bio is filled by research and only ever filled when empty (updatePerson), so a
//   user's own words live here and win over it. "" means "say nothing", even if research found a bio.
// - Sharing, per user: 1 just my name, 2 name + about me (default), 3 name, about me + how you
//   know the friend making the intro. Texts "share less" / "share more" step it.
//
// What each level sends to the people you're introduced to (the target, and the group on a
// spot intro):
//   1: your first name and what the intro is about. No bio, no opener, no tie.
//   2: plus your about me (or, in the heads-up and spot asks that already carried it, the bio
//      research found), and an opener drawn from it.
//   3: plus how you know the friend introducing you ("Luke and Rohan have met"). Never counts,
//      dates or what anyone wrote.
// The friend you ask always knows who you are, so their ask is the same at every level.

import { cacheGet, cacheSet } from "@/lib/cache"
import { safeFirstName, safePhrase } from "@/lib/ranking/safe-text.ts"
import { connectionOf, personById } from "@/lib/tools/network-data"

import { ABOUT_MAX, DEFAULT_SHARE, SHARE_LEVELS, isShareLevel, type ShareLevel } from "@/lib/account/share-levels"

export { ABOUT_MAX, DEFAULT_SHARE, SHARE_LEVELS, isShareLevel, type ShareLevel }

/**
 * One line, no markup or control characters, at most ABOUT_MAX characters, and no links, domains,
 * emails or phone numbers: it reaches strangers from StanOS's number before they've said yes.
 */
export function cleanAbout(text: string | null | undefined): string {
  const scrubbed = String(text ?? "")
    .replace(/\bhttps?:\/\/\S+/gi, " ")
    .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, " ")
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?/gi, " ")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, " ")
    .replace(/\s{2,}/g, " ")
  return safePhrase(scrubbed, ABOUT_MAX)
}

/** The user's own about me: a string ("" = cleared on purpose), or undefined if never set. Cleaned on read too. */
export function ownAbout(personId: string): string | undefined {
  const v = cacheGet<string>("about-me", personId)
  return v === undefined ? undefined : cleanAbout(v)
}

/** The bio research found (not the user's words), for the page's placeholder. */
export function researchedBio(personId: string): string | null {
  const bio = (personById(personId) as { bio?: string | null } | null)?.bio
  return bio ? cleanAbout(bio) || null : null
}

/** What StanOS would say about them: their own words, else the bio research found. */
export function aboutMe(personId: string): string | null {
  const own = ownAbout(personId)
  if (own !== undefined) return own || null
  const bio = (personById(personId) as { bio?: string | null } | null)?.bio
  return bio ? cleanAbout(bio) || null : null
}

export function setAboutMe(personId: string, text: string): string {
  const clean = cleanAbout(text)
  cacheSet("about-me", personId, clean, null)
  return clean
}

export function shareLevel(userId: string | null | undefined): ShareLevel {
  const v = userId ? cacheGet<number>("share-level", userId) : undefined
  return isShareLevel(v) ? v : DEFAULT_SHARE
}

export function setShareLevel(userId: string, level: ShareLevel): void {
  cacheSet("share-level", userId, level, null)
}

/**
 * The about me to put in a text describing this user to someone else, or null when their level
 * keeps it out. `ownOnly`: only words the user wrote themselves (for texts that never carried a
 * bio before this setting existed), not a researched bio.
 */
export function sharedAbout(user: { id: string; person_id: string } | null | undefined, opts: { max?: number; ownOnly?: boolean } = {}): string | null {
  if (!user || shareLevel(user.id) < 2) return null
  const text = opts.ownOnly ? ownAbout(user.person_id) || null : aboutMe(user.person_id)
  if (!text) return null
  const firstSentence = text.split(/(?<=[.!?])\s/)[0] ?? text
  return safePhrase(firstSentence.replace(/[.!]+$/, ""), opts.max ?? 90) || null
}

/**
 * Level 3 only: how the user knows the friend making the intro, from the user's own synced
 * data. Kinds of tie, never counts or contents. Null at lower levels or with no friend or tie.
 */
export function sharedTie(user: { id: string; name?: string | null } | null | undefined, friend: { id: string; name?: string | null } | null | undefined): string | null {
  if (!user || !friend || shareLevel(user.id) < 3) return null
  const t = connectionOf(user.id, friend.id) as unknown as Record<string, unknown> | null
  if (!t) return null
  const u = safeFirstName(user.name, "They"), f = safeFirstName(friend.name, "their friend")
  if (Number(t.met_count ?? 0) > 0) return `${u} and ${f} have met`
  if (Number(t.email_count ?? 0) > 0 || Number(t.dm_count ?? 0) > 0) return `${u} and ${f} are in touch`
  if (t.i_follow && t.follows_me) return `${u} and ${f} follow each other`
  return null
}

/** A web save ({ about?, level? }), checked: the fields to apply, or the error to show. */
export function parseAboutUpdate(body: unknown): { about?: string; level?: ShareLevel } | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Send it as JSON." }
  const { about, level } = body as { about?: unknown; level?: unknown }
  if (about !== undefined && typeof about !== "string") return { error: "About me must be text." }
  if (typeof about === "string" && about.trim().length > ABOUT_MAX) return { error: `Keep it under ${ABOUT_MAX} characters.` }
  if (level !== undefined && !isShareLevel(level)) return { error: "Pick one of the three sharing options." }
  if (about === undefined && level === undefined) return { error: "Nothing to save." }
  return { ...(typeof about === "string" ? { about } : {}), ...(isShareLevel(level) ? { level } : {}) }
}

// ---- Texts: "about me", "about me: …", "share less", "share more".

export const ABOUT_COMMAND = /^\s*about\s+me\s*(?:\?|[.!]|[:=\-–—]\s*([\s\S]*))?\s*$/i
export const SHARE_COMMAND = /^\s*share\s+(less|more)\s*[.!]?\s*$/i

const levelLine = (level: ShareLevel) => `Sharing: ${SHARE_LEVELS[level].label.toLowerCase()}.`

export function aboutCommand(user: { id: string; person_id: string }, text: string): string {
  const m = text.match(ABOUT_COMMAND)
  const given = m?.[1]?.trim()
  const level = shareLevel(user.id)
  if (given === undefined || given === "") {
    const about = ownAbout(user.person_id)
    if (!about) return `You haven't written an about you yet${researchedBio(user.person_id) ? " (asks only use your own words)" : ""}. Text "about me:" and a line, like "about me: I make cooking videos in Toronto". ${levelLine(level)}`
    return `I tell people: "${about}". ${levelLine(level)} Text "about me: …" to change it, or "share less" / "share more".`
  }
  if (/^(clear|none|delete|remove|nothing)[.!]?$/i.test(given)) {
    setAboutMe(user.person_id, "")
    return "Cleared. I won't say anything about you beyond your name."
  }
  const saved = setAboutMe(user.person_id, given)
  if (!saved) return "That didn't come through. Try \"about me: \" and a short line about what you do."
  const cut = given.length > ABOUT_MAX ? ` (trimmed to ${ABOUT_MAX} characters)` : ""
  return level < 2
    ? `Saved${cut}. You're on just your name, so I won't share it until you text "share more".`
    : `Saved${cut}. I'll tell people: "${saved}".`
}

export function shareCommand(userId: string, text: string): string {
  const more = /more/i.test(text.match(SHARE_COMMAND)?.[1] ?? "")
  const now = shareLevel(userId)
  const next = Math.min(3, Math.max(1, now + (more ? 1 : -1))) as ShareLevel
  if (next === now) return more ? "You're already sharing the most I share: your name, about me, and how you know the friend introducing you." : "You're already on just your name."
  setShareLevel(userId, next)
  const what: Record<ShareLevel, string> = {
    1: "Now it's just your name. People see your first name and what the intro is about.",
    2: "Now it's your name and your about me.",
    3: "Now it's your name, your about me, and how you know the friend introducing you (like that you've met). Never how often or what you wrote.",
  }
  return what[next]
}
