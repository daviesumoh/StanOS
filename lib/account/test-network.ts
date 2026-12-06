import { updateProfile } from "@/lib/auth/store"
import type { PublicUser } from "@/lib/auth/types"
import type { ProfileInput } from "@/lib/auth/validate"
import type { IntroRow, IntroStatus, PersonRow, Store, UserRow } from "@/lib/db/memory"

/** The signed-in account the product UI is designed against. */
export const TEST_ACCOUNT_EMAIL = "rohan.gottipati@gmail.com"

const MARKER = "00000000-0000-4000-8000-00000000c001"

const person = {
  priya: "00000000-0000-4000-8000-0000000000a1",
  jess: "00000000-0000-4000-8000-0000000000a2",
  sam: "00000000-0000-4000-8000-0000000000a3",
  lena: "00000000-0000-4000-8000-0000000000a4",
  maya: "00000000-0000-4000-8000-0000000000a5",
  avery: "00000000-0000-4000-8000-0000000000a6",
  luke: "00000000-0000-4000-8000-0000000000a7",
  tara: "00000000-0000-4000-8000-0000000000a8",
  davies: "00000000-0000-4000-8000-0000000000a9",
  noah: "00000000-0000-4000-8000-0000000000aa",
  nico: "00000000-0000-4000-8000-0000000000ab",
  alexis: "00000000-0000-4000-8000-0000000000ac",
  hana: "00000000-0000-4000-8000-0000000000ad",
  chris: "00000000-0000-4000-8000-0000000000ae",
  jordan: "00000000-0000-4000-8000-0000000000af",
  riley: "00000000-0000-4000-8000-0000000000b0",
} as const

type Cast = {
  id: string
  name: string
  city: string
  org: string | null
  role: string
  bio: string
  platform: string
  handle: string
  followers?: number
}

const CAST: Cast[] = [
  { id: person.priya, name: "Priya Shah", city: "Toronto", org: null, role: "Friend", bio: "Closest friend in the city. Real DM thread.", platform: "instagram", handle: "priyashah", followers: 12400 },
  { id: person.jess, name: "Jess Chen", city: "Toronto", org: null, role: "Makeup creator", bio: "48.2k. Priya follows her and she follows back.", platform: "instagram", handle: "glambyjess", followers: 48200 },
  { id: person.sam, name: "Sam Adeyemi", city: "San Francisco", org: null, role: "Friend", bio: "In your contacts. Going to tonight's Luma.", platform: "contacts", handle: "samadeyemi" },
  { id: person.lena, name: "Lena Park", city: "San Francisco", org: "Cohere", role: "Design", bio: "Sam knows her from Cohere. On the Luma guest list.", platform: "luma", handle: "lena.park" },
  { id: person.maya, name: "Maya Chen", city: "New York", org: null, role: "Friend", bio: "You follow each other on X.", platform: "x", handle: "mayachen", followers: 9100 },
  { id: person.avery, name: "Avery Cole", city: "Remote", org: "Vercel", role: "Creator partnerships", bio: "Maya follows Avery. A forward is the clean path.", platform: "x", handle: "averycole", followers: 22000 },
  { id: person.luke, name: "Luke Blommesteyn", city: "Toronto", org: "StanOS", role: "Cofounder", bio: "You text often. He knows the Toronto creator scene.", platform: "linkedin", handle: "lukeblommesteyn" },
  { id: person.tara, name: "Tara Singh", city: "Toronto", org: null, role: "Tech creator", bio: "Luke introduced you. She cohosts builder nights.", platform: "instagram", handle: "tara.builds", followers: 31000 },
  { id: person.davies, name: "Davies", city: "Toronto", org: "StanOS", role: "Cofounder", bio: "Knows operators and investors from school.", platform: "linkedin", handle: "davies" },
  { id: person.noah, name: "Noah Patel", city: "Chicago", org: "Slow Ventures", role: "Investor", bio: "Davies asked. Noah passed for this quarter.", platform: "linkedin", handle: "noahpatel" },
  { id: person.nico, name: "Nico Alvarez", city: "Toronto", org: null, role: "Host", bio: "Runs the Thursday Luma. In your contacts.", platform: "contacts", handle: "nicoalvarez" },
  { id: person.alexis, name: "Alexis Nguyen", city: "Toronto", org: "Stripe", role: "Startups", bio: "Nico knows her. Waiting until her current intro closes.", platform: "linkedin", handle: "alexisnguyen" },
  { id: person.hana, name: "Hana Ito", city: "New York", org: null, role: "Friend", bio: "You follow each other. She edits a creator newsletter.", platform: "x", handle: "hanaito", followers: 18600 },
  { id: person.chris, name: "Chris Adeyemi", city: "New York", org: "The Information", role: "Reporter", bio: "Hana asked Chris. Waiting on his yes.", platform: "x", handle: "chrisa", followers: 54000 },
  { id: person.jordan, name: "Jordan Hale", city: "Los Angeles", org: null, role: "Filmmaker", bio: "Sam worked with Jordan on a brand spot.", platform: "instagram", handle: "jordanhale", followers: 27300 },
  { id: person.riley, name: "Riley Cho", city: "Toronto", org: null, role: "Designer", bio: "A direct follow. The ask went quiet.", platform: "instagram", handle: "rileycho", followers: 6400 },
]

/** Fill blank profile fields so Connect, the sidebar, and onboarding look finished. */
export async function fillTestProfile(user: PublicUser): Promise<PublicUser> {
  if (user.email !== TEST_ACCOUNT_EMAIL) return user
  const profile = user.profile
  const profileSlug = "rohangottipati" // the test account's public profile slug
  const socials = {
    instagram: profile.socials.instagram || "rohang",
    x: profile.socials.x || "rohannn",
    linkedin: profile.socials.linkedin || profileSlug,
    tiktok: profile.socials.tiktok || "rohan",
  }
  const patch: ProfileInput = {}
  if (!profile.city) patch.city = "Toronto"
  if (!profile.org) patch.org = "StanOS"
  if (!profile.role) patch.role = "Founder"
  if (!profile.bio) patch.bio = "Building StanOS. I want warm intros to creators, founders, and the people who can reach them."
  if (profile.intents.length === 0) patch.intents = ["intros", "collabs", "sales", "events"]
  if (!profile.onboarded) patch.onboarded = true
  if ((["instagram", "x", "linkedin", "tiktok"] as const).some((key) => socials[key] !== profile.socials[key])) {
    patch.socials = socials
  }
  if (Object.keys(patch).length === 0) return user
  return (await updateProfile(user.id, patch)) ?? user
}

/**
 * Write a finished network onto this messaging user: people, handles, connected
 * accounts, intro threads, and a short StanOS thread. Safe to call again.
 */
export function seedTestNetwork(store: Store, user: UserRow): boolean {
  if (store.findIntro(MARKER)) {
    refreshDemoPrivacy(store)
    const saved = store.listHandles(user.person_id)
    if (saved.some((handle) => handle.handle === "rohan.g")) {
      store.setHandles(user.person_id, saved.map((handle) => ({
        platform: handle.platform,
        handle: handle.handle === "rohan.g" ? "rohang" : handle.handle,
        followers: handle.followers,
      })))
    }
    const instagram = store.listAccounts(user.id).find((account) => account.provider === "instagram")
    if (instagram?.external_id !== "rohang") {
      store.upsertAccount({ userId: user.id, provider: "instagram", externalId: "rohang" })
    }
    return false
  }

  store.upsertPerson({
    id: user.person_id,
    name: user.name || "Rohan Gottipati",
    bio: "Building StanOS.",
    city: "Toronto",
    org: "StanOS",
    role: "Founder",
    refreshed_at: "2026-12-05T18:00:00.000Z",
  })
  store.setHandles(user.person_id, [
    { platform: "instagram", handle: "rohang", followers: 8200 },
    { platform: "x", handle: "rohannn", followers: 4100 },
    { platform: "linkedin", handle: "rohangottipati" },
    { platform: "tiktok", handle: "rohan", followers: 1500 },
  ])

  for (const row of CAST) {
    const saved: PersonRow = {
      id: row.id,
      name: row.name,
      bio: row.bio,
      city: row.city,
      org: row.org,
      role: row.role,
      refreshed_at: "2026-12-05T18:00:00.000Z",
    }
    store.upsertPerson(saved)
    store.setHandles(row.id, [{ platform: row.platform, handle: row.handle, followers: row.followers ?? null }])
  }

  for (const account of [
    { provider: "x", externalId: "rohannn" },
    { provider: "instagram", externalId: "rohang" },
    { provider: "linkedin", externalId: "rohangottipati" },
    { provider: "stan", externalId: "https://stan.store/rohan" },
    { provider: "contacts", externalId: "phone-export" },
  ]) {
    store.upsertAccount({ userId: user.id, provider: account.provider, externalId: account.externalId })
  }

  const request = store.listOpenRequests(user.id)[0] ?? store.insertRequest({
    userId: user.id,
    text: "Host an event for tech creators in Toronto",
    goal: { kind: "event", purpose: "Host an event for tech creators in Toronto" },
  })
  const chat = store.findDmByUser(user.id) ?? store.createChat({
    linqChatId: `web-${user.phone}`,
    kind: "dm",
    userId: user.id,
  })

  const say = (id: string, direction: "in" | "out", body: string, at: string, introId?: string) => {
    store.insertMessage({
      chatId: chat.id,
      senderId: direction === "in" ? user.person_id : null,
      direction,
      body,
      linqMessageId: id,
      introId: introId ?? null,
      createdAt: at,
    })
  }

  const add = (row: IntroRow, lines: Array<[string, "in" | "out", string, string]>) => {
    store.insertIntro(row)
    for (const [id, direction, body, at] of lines) say(id, direction, body, at, row.id)
  }

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c002",
    friend_id: person.priya,
    target_id: person.jess,
    score: 0.91,
    status: "asking_friend",
    channel: "imessage",
    reason: "Priya Shah follows Jess, and Jess follows her back.",
    draft: "Priya, would you intro Rohan to Jess for a workshop around his content planner?",
    user_yes_at: "2026-12-05T16:03:00.000Z",
    friend_asked_at: "2026-12-05T16:04:00.000Z",
  }), [
    ["seed-jess-1", "out", "Priya and @glambyjess follow each other. Ask Priya to introduce you for the workshop?", "2026-12-05T16:02:00.000Z"],
    ["seed-jess-2", "in", "YES", "2026-12-05T16:03:00.000Z"],
    ["seed-jess-3", "out", "Asked Priya in her own thread. Nothing goes to Jess until Priya says yes.", "2026-12-05T16:04:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c003",
    friend_id: person.sam,
    target_id: person.lena,
    score: 0.84,
    status: "proposed",
    channel: "imessage",
    reason: "Sam Adeyemi is going tonight and knows Lena from Cohere.",
    draft: "Sam, can you introduce Rohan to Lena at the Luma? Ten minutes by the stage.",
  }), [
    ["seed-lena-1", "out", "Sam is going tonight and knows Lena from Cohere. Ask Sam to introduce you there?", "2026-12-05T14:41:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c004",
    friend_id: person.maya,
    target_id: person.avery,
    score: 0.77,
    status: "proposed",
    channel: "x_dm",
    reason: "Maya Chen follows Avery Cole, who leads creator partnerships at Vercel.",
    draft: "Maya, would you forward this from Rohan's X account? Three lines on StanOS for creator collabs.",
  }), [
    ["seed-avery-1", "out", "Maya follows the creator partnerships lead at Vercel. Ask her to forward a three-line pitch from your X account?", "2026-12-04T18:12:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c005",
    friend_id: person.luke,
    target_id: person.tara,
    score: 0.88,
    status: "connected",
    channel: "imessage",
    reason: "Luke texted Tara. She said yes to cohosting the builder night.",
    draft: "Tara, Luke thought you and Rohan should cohost the next builder night.",
    user_yes_at: "2026-12-02T15:00:00.000Z",
    friend_asked_at: "2026-12-02T15:10:00.000Z",
    friend_answer: "yes",
    target_asked_at: "2026-12-02T16:00:00.000Z",
    target_answer: "yes",
  }), [
    ["seed-tara-1", "out", "Luke knows Tara Singh. She hosts builder nights in Toronto. Ask him?", "2026-12-02T14:50:00.000Z"],
    ["seed-tara-2", "in", "YES", "2026-12-02T15:00:00.000Z"],
    ["seed-tara-3", "out", "Tara said yes. I opened a thread with you, Luke, and Tara.", "2026-12-02T18:20:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c006",
    friend_id: person.davies,
    target_id: person.noah,
    score: 0.62,
    status: "declined",
    channel: "imessage",
    reason: "Davies knows Noah from school.",
    draft: "Noah, Davies thought a short call with Rohan about creator tools would be worth it.",
    user_yes_at: "2026-12-01T17:00:00.000Z",
    friend_asked_at: "2026-12-01T17:05:00.000Z",
    friend_answer: "yes",
    target_asked_at: "2026-12-01T18:00:00.000Z",
    target_answer: "no",
  }), [
    ["seed-noah-1", "out", "Davies can reach Noah Patel at Slow Ventures. Ask Davies?", "2026-12-01T16:40:00.000Z"],
    ["seed-noah-2", "out", "Davies is handling it. I'll let you know if it comes together.", "2026-12-03T15:00:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c007",
    friend_id: null,
    target_id: person.riley,
    score: 0.41,
    status: "expired",
    channel: "imessage",
    reason: "You follow Riley. She didn't answer, so this path went quiet.",
    draft: "Riley, Rohan is putting together a small design night in Toronto. Open to it?",
    user_yes_at: "2026-11-28T15:00:00.000Z",
    target_asked_at: "2026-11-28T15:10:00.000Z",
  }), [
    ["seed-riley-1", "out", "You follow Riley Cho. I asked her about the design night. Three days went quiet, so I closed it.", "2026-12-01T15:10:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c008",
    friend_id: person.nico,
    target_id: person.alexis,
    score: 0.73,
    status: "waiting_target",
    channel: "imessage",
    reason: "Nico hosts the Thursday Luma and knows Alexis at Stripe.",
    draft: "Alexis, Nico said you and Rohan should meet about the startup night.",
    user_yes_at: "2026-12-04T20:00:00.000Z",
    friend_asked_at: "2026-12-04T20:10:00.000Z",
    friend_answer: "yes",
    waiting_since: "2026-12-04T21:00:00.000Z",
  }), [
    ["seed-alexis-1", "out", "Nico is handling it. I'll let you know if it comes together.", "2026-12-04T21:00:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c009",
    friend_id: person.hana,
    target_id: person.chris,
    score: 0.8,
    status: "asking_target",
    channel: "x_dm",
    reason: "Hana Ito follows Chris Adeyemi and offered to ask him.",
    draft: "Chris, Hana thought Rohan's creator event was worth a paragraph. Want an intro?",
    user_yes_at: "2026-12-03T19:00:00.000Z",
    friend_asked_at: "2026-12-03T19:10:00.000Z",
    friend_answer: "yes",
    target_asked_at: "2026-12-03T20:00:00.000Z",
  }), [
    ["seed-chris-1", "out", "Hana is handling it. I'll let you know if it comes together.", "2026-12-03T20:02:00.000Z"],
  ])

  add(intro(user.id, request.id, {
    id: MARKER,
    friend_id: person.sam,
    target_id: person.jordan,
    score: 0.69,
    status: "proposed",
    channel: "imessage",
    reason: "Sam worked with Jordan Hale on a brand film in LA.",
    draft: "Sam, would you intro Rohan to Jordan for a short film around the event?",
  }), [
    ["seed-jordan-1", "out", "Sam also worked with Jordan Hale, a filmmaker in LA. Ask Sam for that intro too?", "2026-12-05T14:44:00.000Z"],
  ])

  say("seed-stan-1", "out", "I found warm paths for a tech creator event in Toronto. Priya can reach Jess. Sam can reach Lena tonight, and Jordan in LA. Maya can forward a note to Vercel.", "2026-12-05T23:40:00.000Z")
  say("seed-stan-2", "in", "Show me the ones that need a yes.", "2026-12-05T23:41:00.000Z")
  say("seed-stan-3", "out", "Lena, Avery at Vercel, and Jordan are waiting on you. Jess is already with Priya. Tara's intro is open.", "2026-12-05T23:41:30.000Z")

  return true
}

function intro(userId: string, requestId: string, row: {
  id: string
  friend_id: string | null
  target_id: string
  score: number
  status: IntroStatus
  channel: IntroRow["channel"]
  reason: string
  draft: string
  user_yes_at?: string
  friend_asked_at?: string
  friend_answer?: "yes" | "no"
  target_asked_at?: string
  target_answer?: "yes" | "no"
  waiting_since?: string
}): IntroRow {
  return {
    id: row.id,
    user_id: userId,
    request_id: requestId,
    friend_id: row.friend_id,
    target_id: row.target_id,
    score: row.score,
    reason: row.reason,
    status: row.status,
    channel: row.channel,
    user_yes_at: row.user_yes_at ?? null,
    friend_asked_at: row.friend_asked_at ?? null,
    friend_answer: row.friend_answer ?? null,
    target_asked_at: row.target_asked_at ?? null,
    target_answer: row.target_answer ?? null,
    chat_id: null,
    draft: row.draft,
    relay: null,
    relay_reason: null,
    waiting_since: row.waiting_since ?? null,
    signals: null,
    link_code: null,
  }
}

/** Update only known demo copy already seeded by earlier versions. */
function refreshDemoPrivacy(store: Store) {
  const avery = store.findIntro("00000000-0000-4000-8000-00000000c004")
  if (avery?.status === "reviewing" && avery.draft === "Maya, would you forward this from Rohan's X account? Three lines on StanOS for creator collabs." && !store.snapshot().messages.some((message) => message.intro_id === avery.id && !message.linq_message_id.startsWith("seed-"))) {
    store.updateIntro(avery.id, { status: "proposed" })
  }
  const replacements: Record<string, string> = {
    "Noah passed for this quarter. I'll keep him off the next ask.": "Davies is handling it. I'll let you know if it comes together.",
    "Nico said yes. Alexis is in another intro, so I'll ask her when that one closes.": "Nico is handling it. I'll let you know if it comes together.",
    "Hana asked Chris. Waiting on him before anyone else hears your name.": "Hana is handling it. I'll let you know if it comes together.",
    "Priya knows @glambyjess, and Jess follows her back. Ask Priya to introduce you for the workshop?": "Priya and @glambyjess follow each other. Ask Priya to introduce you for the workshop?",
  }
  for (const message of store.snapshot().messages) {
    if (!message.linq_message_id.startsWith("seed-") || !replacements[message.body]) continue
    store.deleteMessageByLinqId(message.linq_message_id)
    store.insertMessage({ chatId: message.chat_id, senderId: message.sender_id, direction: message.direction, body: replacements[message.body], linqMessageId: message.linq_message_id, introId: message.intro_id, createdAt: message.created_at })
  }
  const intro = store.findIntro("00000000-0000-4000-8000-00000000c006")
  if (intro?.reason === "Davies knows Noah from school. Noah passed for this quarter.") store.updateIntro(intro.id, { reason: "Davies knows Noah from school." })
}
