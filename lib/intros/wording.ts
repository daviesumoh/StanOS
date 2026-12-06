// Every text StanOS sends about an intro, built from Luke's drafts (lib/ranking/drafts.ts)
// with the live intro, request goal and seed names. One place, so the rules the draft eval
// checks (YES/NO question, no invented relationships, no private signals to others) hold here.

import { sharedAbout, sharedTie } from "@/lib/account/about-me"
import { viaOf } from "@/lib/intros/via"
import { fixturePerson } from "@/lib/directory"
import type { IntroRow, LiveStore } from "@/lib/db/memory"
import { askFriend, askTarget, proposal } from "@/lib/ranking/drafts.ts"
import type { Goal } from "@/lib/ranking/parse-request.ts"
import { tieFor } from "@/lib/tools/network"

/** Short phrase for what the intro is about, from the parsed request goal. */
export function purposeOf(goal: Partial<Goal> | null | undefined): string {
  switch (goal?.kind) {
    case "collab": return "a collab"
    case "sponsor": return "a brand partnership"
    case "event": return "meeting up at the event"
    case "sale": return goal.offering_hint ? `their ${goal.offering_hint}` : "a collab"
    default: return "" // no purpose given: drafts leave out "about …"
  }
}

async function names(store: LiveStore, intro: IntroRow) {
  const people = (await store.snapshot()).people
  const friend = intro.friend_id ? people.find((person) => person.id === intro.friend_id) ?? fixturePerson(intro.friend_id) : null
  const target = people.find((person) => person.id === intro.target_id) ?? fixturePerson(intro.target_id)
  const handles = await store.listHandles(intro.target_id)
  const knownHandles = handles.length ? handles : fixturePerson(intro.target_id)?.handles ?? []
  const handle = knownHandles.find((h) => h.platform === "instagram")?.handle ?? knownHandles[0]?.handle
  return {
    friend: friend?.name ?? undefined,
    target: target?.name ?? "them",
    targetHandle: handle ? `@${handle}` : (target?.name ?? "them"),
  }
}

async function goalOf(store: LiveStore, intro: IntroRow): Promise<Partial<Goal> | null> {
  const request = intro.request_id ? await store.findRequest(intro.request_id) : null
  return (request?.goal as Partial<Goal> | null) ?? null
}

/** What the intro is about: the parsed kind, else the request's own "for …" / "about …" phrase. */
export async function purposeFor(store: LiveStore, intro: IntroRow): Promise<string> {
  const p = purposeOf(await goalOf(store, intro))
  if (p) return p
  const text = intro.request_id ? (await store.findRequest(intro.request_id))?.text ?? "" : ""
  const m = text.split("\n")[0]?.match(/\b(?:for|about|to talk about|to discuss)\s+((?:a|an|the|my|our)\s+)?([a-z0-9][^.?!,;]{2,40}?)(?:\s+(?:next|this|on|in|at|with)\b.*)?[.?!]*$/i)
  if (!m) return ""
  const phrase = `${(m[1] ?? "").replace(/^(my|our)\s+/i, "their ")}${m[2]}`.trim()
  // An activity ("a brand shoot", "their podcast"), not a role ("a photographer"), a person or
  // anything private: those stay out of what friends and strangers read.
  const ACTIVITY = /\b(shoot|collab\w*|project|podcast|video|campaign|partnership|brand deal|launch|workshop|panel|event|startup|show|tour|album|book|course|class|interview|feature|sponsorship|hackathon|meetup|newsletter)s?\b/i
  const PRIVATE = /\b(divorce|custody|health|medical|therap\w*|diagnos\w*|lawsuit|legal|debt|loan|bankrupt\w*|pregnan\w*|sick|illness|disease|cancer|disorder|recovery|addiction|rehab|mental|grief|funeral|visa|immigration)\b/i
  return ACTIVITY.test(phrase) && !PRIVATE.test(phrase) && !/\b(friend|someone|somebody|that|this|it|them)\b/i.test(phrase) ? phrase : ""
}

/** StanOS → user: the suggested path, with how many others remain. */
export async function proposalText(store: LiveStore, intro: IntroRow): Promise<string> {
  const n = await names(store, intro)
  const via = viaOf(intro.id)
  const people = (await store.snapshot()).people
  const alternatives = (await store.listIntros()).filter((i) => i.id !== intro.id && i.user_id === intro.user_id && i.request_id === intro.request_id && i.status === "proposed").length
  return proposal({
    user: "you",
    friend: n.friend,
    target: n.targetHandle,
    reason: intro.reason ?? "",
    purpose: (await purposeFor(store, intro)).replace(/^their /, "your "), // said to the requester
    alternatives,
    via: via ? (people.find((p) => p.id === via) ?? fixturePerson(via))?.name?.split(/\s+/)[0] : undefined,
  })
}

/** StanOS → friend: states only the observed tie. */
export async function friendAskText(store: LiveStore, intro: IntroRow, requesterName: string): Promise<string> {
  const n = await names(store, intro)
  if (!intro.friend_id || !n.friend) throw new Error("friendAskText needs a friend")
  return askFriend({
    user: requesterName,
    friend: n.friend,
    target: n.target,
    reason: intro.reason ?? "",
    purpose: await purposeFor(store, intro),
    tie: await tieFor(store, intro.friend_id, intro.target_id),
  })
}

/**
 * StanOS → target, via the friend or directly. What it says about the requester follows their
 * sharing level (lib/account/about-me.ts): their own about me from level 2 (a researched bio never
 * went in this ask, so it still doesn't), how they know the friend at level 3.
 */
export async function targetAskText(store: LiveStore, intro: IntroRow, requesterName: string): Promise<string> {
  const n = await names(store, intro)
  const requester = await store.findUserById(intro.user_id)
  const blurb = sharedAbout(requester, { ownOnly: true, max: 60 })
  const tie = intro.friend_id ? sharedTie(requester ? { id: requester.id, name: requesterName } : null, { id: intro.friend_id, name: n.friend }) : null
  return askTarget({
    user: requesterName,
    friend: n.friend,
    target: n.target,
    reason: "",
    purpose: await purposeFor(store, intro),
    ...(blurb ? { user_blurb: blurb } : {}),
    ...(tie ? { user_tie: tie } : {}),
  })
}
