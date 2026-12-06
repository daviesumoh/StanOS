// What StanOS asks people to connect, and how they see and undo it.
//
// - Right after sign-up: one offer listing what can be connected today, each with what's read and
//   why it helps. Reply with a number, a name, "both"/"yes", or SKIP. Nothing connects without it.
// - When StanOS finds no way in: one nudge to connect Google, once.
// - "what do you know about me": what's connected and what it gave; "disconnect google" stops the
//   sync, deletes Composio's connection, and drops the ties it added.
// - "web login": the web app's email and password, set on request instead of during sign-up.
// docs/7-onboarding.md has the plan for sources still to come.

import { SHARE_LEVELS, aboutMe, shareLevel } from "@/lib/account/about-me"
import { CONTACTS_HOW } from "@/lib/onboarding/contacts"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore, UserRow } from "@/lib/db/memory"
import { composioOn, deleteAccount, type ComposioOptions } from "@/lib/sync/composio"
import { startEventbriteConnect } from "@/lib/sync/eventbrite"
import { startGoogleConnect } from "@/lib/sync/flow"
import { startOutlookConnect } from "@/lib/sync/outlook"
import { forgetSources, network } from "@/lib/tools/network-data"

type Source = "google" | "outlook" | "eventbrite"
const SOURCES: { key: Source; label: string; what: string; start: (s: LiveStore, u: UserRow, now: Date, o?: ComposioOptions) => Promise<string>; providers: string[]; ties: string[] }[] = [
  {
    key: "google", label: "Google",
    what: "who you email and meet (names and dates only, never what you wrote). I'll also spot the Luma, Eventbrite and Partiful events on your calendar",
    start: startGoogleConnect, providers: ["gmail", "google_calendar"], ties: ["gmail", "calendar", "contacts"],
  },
  {
    key: "outlook", label: "Outlook",
    what: "who you email and meet in Outlook (names and dates only)",
    start: startOutlookConnect, providers: ["outlook"], ties: ["outlook", "outlook_calendar"],
  },
  {
    key: "eventbrite", label: "Eventbrite",
    what: "your upcoming tickets, so I can line up intros before you go",
    start: startEventbriteConnect, providers: ["eventbrite"], ties: ["eventbrite"],
  },
]
const HOURS = 3_600_000
/** "gmail:ca_123" → "gmail": one family per kind of account, however many are connected. */
const family = (provider: string) => provider.split(":")[0]

/** The offer sent once sign-up is done. Null when nothing can be connected on this StanOS. */
export function offerConnections(user: UserRow, now: Date): string | null {
  if (!composioOn()) return null
  cacheSet("optin", user.id, { at: now.toISOString() }, 12 * HOURS)
  const lines = SOURCES.map((s, i) => `${i + 1}. ${s.label}: ${s.what}.`)
  const c = SOURCES.length + 1
  const picks = Array.from({ length: c }, (_, i) => i + 1).join(", ")
  return [`Want better intros? Connect what you'd like me to use (reply ${picks}, all, or SKIP):`, ...lines, `${c}. Your phone contacts: text "add contacts" and I'll show you how (30 seconds).`, "Text \"what do you know about me\" anytime to see or remove it."].join("\n")
}

const ALL = /^\s*(all|everything|yes|yeah|yep|sure|ok|okay|y)\b/i
const SKIP = /^\s*(skip|no|nope|nah|later|not now|none|n)\b/i

/** A reply to the offer. Null if there's no open offer or the text isn't an answer to it. */
export async function routeOptin(store: LiveStore, user: UserRow, text: string, now: Date, o: ComposioOptions = {}): Promise<string | null> {
  if (!cacheGet("optin", user.id)) return null
  const t = text.trim().toLowerCase()
  if (t.length > 40) return null // a real request, not an answer
  let picked: typeof SOURCES = []
  let wantsContacts = false
  if (ALL.test(t)) { picked = SOURCES; wantsContacts = true }
  else if (SKIP.test(t)) picked = []
  else {
    // Only a pure pick ("1", "google", "1 and 2", "connect eventbrite"): "disconnect google" or a
    // question that mentions Google isn't an answer to the offer.
    const rest = t.replace(/\b(connect|please|and|just|only|the|my|phone)\b|google|gmail|calendar|outlook|microsoft|eventbrite|contacts|[\d,&+.!\s]/g, "")
    if (rest) return null
    wantsContacts = new RegExp(`(^|[^\\d])${SOURCES.length + 1}([^\\d]|$)|contacts`).test(t)
    picked = SOURCES.filter((s, i) => new RegExp(`(^|[^\\d])${i + 1}([^\\d]|$)`).test(t) || t.includes(s.key) || (s.key === "google" && /gmail|calendar/.test(t)) || (s.key === "outlook" && /microsoft/.test(t)))
    if (!picked.length && !wantsContacts) return null
  }
  cacheSet("optin", user.id, null, 1)
  if (!picked.length && !wantsContacts) return "No problem. Text me who you want to meet, and \"connect google\" anytime."
  const parts: string[] = []
  for (const s of picked) parts.push(await s.start(store, user, now, o).catch(() => `I couldn't start ${s.label} right now. Text "connect ${s.key}" to try again.`))
  if (wantsContacts) parts.push(CONTACTS_HOW)
  return parts.join("\n\n")
}

/** Once per user: when StanOS finds no way in, offer Google. Null if connected or already asked. */
export async function noPathNudge(store: LiveStore, user: UserRow, reply: string): Promise<string | null> {
  if (!composioOn() || !/nobody in your network|couldn't find a way|no way in|not connected to them yet/i.test(reply)) return null
  if ((await store.listAccounts(user.id)).some((a) => family(a.provider) === "gmail") || cacheGet("nudged-google", user.id)) return null
  cacheSet("nudged-google", user.id, true, 30 * 24 * HOURS)
  return "Want me to look harder? Text \"connect google\" and I'll check who you've emailed and met (names and dates only)."
}

export const WHAT_DO_YOU_KNOW = /^\s*(what do you know( about me)?|what('?s| is) connected|my data|privacy|what can you see)\s*\??\s*$/i
export const DISCONNECT = /^\s*(disconnect|remove|unlink|stop syncing|delete)\s+(my\s+)?(google|gmail|calendar|outlook|eventbrite|contacts)\s*[.!]?\s*$/i

export async function whatDoYouKnow(store: LiveStore, user: UserRow): Promise<string> {
  const handles = (await store.listHandles(user.person_id)).map((h) => `${h.platform} @${h.handle}`)
  const ties = network.connections.filter((c) => c.user_id === user.id)
  const by = (src: string) => ties.filter((c) => ((c.sources as string[]) ?? []).includes(src)).length
  const accounts = new Set((await store.listAccounts(user.id)).filter((a) => !cacheGet("sync-off", `${user.id}:${SOURCES.find((s) => s.providers.includes(family(a.provider)))?.key}`)).map((a) => family(a.provider)))
  const lines = [
    `Name: ${user.name ?? "not set"}${handles.length ? `. Handles: ${handles.join(", ")}` : ""}.`,
    `About you: ${aboutMe(user.person_id) ? `"${aboutMe(user.person_id)}"` : "not set"}. Sharing in intros: ${SHARE_LEVELS[shareLevel(user.id)].label.toLowerCase()}. Text "about me" to change it.`,
    accounts.has("gmail") || accounts.has("google_calendar")
      ? `Google: connected. ${by("gmail")} people you email, ${by("calendar")} you've met, ${by("contacts")} contacts. Text "disconnect google" to remove it.`
      : "Google: not connected. Text \"connect google\" to add it.",
    accounts.has("outlook") ? "Outlook: connected. Text \"disconnect outlook\" to remove it." : null,
    accounts.has("eventbrite") ? "Eventbrite: connected (your upcoming tickets). Text \"disconnect eventbrite\" to remove it." : "Eventbrite: not connected. Text \"connect eventbrite\" to add it.",
    by("phone_contacts") ? `Contacts: ${by("phone_contacts")} from your phone. Text "disconnect contacts" to remove them.` : "Contacts: none yet. Text \"add contacts\" for how.",
    `X: ${ties.filter((c) => ((c.sources as string[]) ?? []).includes("x_scrape") && c.i_follow && c.follows_me).length} mutuals. Text "sync x" to refresh.`,
    `Your network here: ${ties.length} people.`,
    "I only share your number when both people say yes to an intro.",
  ]
  return lines.filter(Boolean).join("\n")
}

export async function disconnect(store: LiveStore, user: UserRow, text: string, o: ComposioOptions = {}): Promise<string> {
  const word = (text.match(DISCONNECT)?.[3] ?? "").toLowerCase()
  if (word === "contacts") {
    const n = forgetSources(user.id, ["phone_contacts"])
    return `Removed your phone contacts${n ? ` (${n})` : ""}. Send them again anytime.`
  }
  const s = SOURCES.find((x) => x.key === word) ?? (/gmail|calendar/.test(word) ? SOURCES[0] : null)
  if (!s) return "Text \"disconnect google\" or \"disconnect eventbrite\"."
  cacheSet("sync-off", `${user.id}:${s.key}`, true, 365 * 24 * HOURS)
  const accounts = (await store.listAccounts(user.id)).filter((a) => s.providers.includes(family(a.provider)))
  await Promise.all(accounts.map((a) => deleteAccount(a.external_id, o).catch(() => undefined)))
  const n = forgetSources(user.id, s.ties)
  return `${s.label} is disconnected. I stopped syncing it and removed what it added${n ? ` (${n} ${n === 1 ? "person" : "people"})` : ""}. Text "connect ${s.key}" to add it back.`
}

// ---- "web login": the web app's password, asked for only when someone wants the web app.
export const WEB_LOGIN = /^\s*(web login|web|dashboard|set (a |my )?password|log ?in on (the )?web)\s*[.!?]?\s*$/i

export function startWebLogin(user: UserRow): string {
  cacheSet("pw-ask", user.id, true, 0.25 * HOURS)
  if (!user.email) return "What email should the web login use?"
  return `Reply with a password for ${user.email} (8+ characters). Delete the message after; I won't show it again.`
}

/** The email or password after "web login". Null when not mid-way. */
export async function routeWebLogin(store: LiveStore, user: UserRow, text: string, finish: (password: string) => Promise<void>): Promise<string | null> {
  if (!cacheGet("pw-ask", user.id)) return null
  const t = text.trim()
  if (!user.email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) || /@signin\.stanos$/i.test(t)) return "That doesn't look like an email. What email should the web login use?"
    await store.updateUser(user.id, { email: t.toLowerCase() })
    return `Now reply with a password for ${t.toLowerCase()} (8+ characters). Delete the message after.`
  }
  if (t.length < 8) return "Use at least 8 characters."
  cacheSet("pw-ask", user.id, null, 1)
  await finish(t)
  return "Done. Log in on the web with your email and that password. You can delete that message now."
}
