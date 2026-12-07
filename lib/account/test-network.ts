import { STAN_CONNECTORS, STAN_PEOPLE, stanTie } from "@/lib/network/stan-people"
import { updateProfile } from "@/lib/auth/store"
import type { PublicUser } from "@/lib/auth/types"
import type { ProfileInput } from "@/lib/auth/validate"
import type { IntroRow, IntroStatus, LiveStore, PersonRow, UserRow } from "@/lib/db/memory"

/** The signed-in account the product UI is designed against. */
export const TEST_ACCOUNT_EMAIL = "rohan.gottipati@gmail.com"

/** True only for the one developer account that gets sample data. */
export function isTestAccountEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase() === TEST_ACCOUNT_EMAIL
}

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
  { id: person.luke, name: "Luke Blommesteyn", city: "Toronto", org: "Moot", role: "Cofounder", bio: "You text often. He knows the Toronto creator scene.", platform: "linkedin", handle: "lukeblommesteyn" },
  { id: person.tara, name: "Tara Singh", city: "Toronto", org: null, role: "Tech creator", bio: "Luke introduced you. She cohosts builder nights.", platform: "instagram", handle: "tara.builds", followers: 31000 },
  { id: person.davies, name: "Davies", city: "Toronto", org: "Moot", role: "Cofounder", bio: "Knows operators and investors from school.", platform: "linkedin", handle: "davies" },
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
  if (!isTestAccountEmail(user.email)) return user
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
  if (!profile.org) patch.org = "Moot"
  if (!profile.role) patch.role = "Founder"
  if (!profile.bio) patch.bio = "Building Moot. I want warm intros to creators, founders, and the people who can reach them."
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
 * accounts, intro threads, and a short Moot thread. Safe to call again.
 */
export async function seedTestNetwork(store: LiveStore, user: UserRow): Promise<boolean> {
  // Never write sample data onto anyone else's account, whoever calls this.
  if (!isTestAccountEmail(user.email)) return false
  if ((await store.findIntro(MARKER))) {
    await refreshDemoPrivacy(store)
    const saved = (await store.listHandles(user.person_id))
    if (saved.some((handle) => handle.handle === "rohan.g")) {
      (await store.setHandles(user.person_id, saved.map((handle) => ({
        platform: handle.platform,
        handle: handle.handle === "rohan.g" ? "rohang" : handle.handle,
        followers: handle.followers,
      }))))
    }
    const instagram = (await store.listAccounts(user.id)).find((account) => account.provider === "instagram")
    if (instagram?.external_id !== "rohang") {
      (await store.upsertAccount({ userId: user.id, provider: "instagram", externalId: "rohang" }))
    }
    await seedMoreNetwork(store, user)
    await seedCrowd(store, user)
    return false
  }

  (await store.upsertPerson({
    id: user.person_id,
    name: user.name || "Rohan Gottipati",
    bio: "Building Moot.",
    city: "Toronto",
    org: "Moot",
    role: "Founder",
    refreshed_at: "2026-12-05T18:00:00.000Z",
  }));
  (await store.setHandles(user.person_id, [
    { platform: "instagram", handle: "rohang", followers: 8200 },
    { platform: "x", handle: "rohannn", followers: 4100 },
    { platform: "linkedin", handle: "rohangottipati" },
    { platform: "tiktok", handle: "rohan", followers: 1500 },
  ]))

  for (const row of CAST) {
    const saved: PersonRow = {
      id: row.id,
      name: row.name,
      bio: row.bio,
      city: row.city,
      org: row.org,
      role: row.role,
      refreshed_at: "2026-12-05T18:00:00.000Z",
    };
    (await store.upsertPerson(saved));
    (await store.setHandles(row.id, [{ platform: row.platform, handle: row.handle, followers: row.followers ?? null }]));
  }

  for (const account of [
    { provider: "x", externalId: "rohannn" },
    { provider: "instagram", externalId: "rohang" },
    { provider: "linkedin", externalId: "rohangottipati" },
    { provider: "stan", externalId: "https://stan.store/rohan" },
    { provider: "contacts", externalId: "phone-export" },
  ]) {
    (await store.upsertAccount({ userId: user.id, provider: account.provider, externalId: account.externalId }))
  }

  const request = (await store.listOpenRequests(user.id))[0] ?? (await store.insertRequest({
    userId: user.id,
    text: "Host an event for tech creators in Toronto",
    goal: { kind: "event", purpose: "Host an event for tech creators in Toronto" },
  }))
  const chat = (await store.findDmByUser(user.id)) ?? (await store.createChat({
    linqChatId: `web-${user.phone}`,
    kind: "dm",
    userId: user.id,
  }))

  const say = async (id: string, direction: "in" | "out", body: string, at: string, introId?: string) => {
    (await store.insertMessage({
      chatId: chat.id,
      senderId: direction === "in" ? user.person_id : null,
      direction,
      body,
      linqMessageId: id,
      introId: introId ?? null,
      createdAt: at,
    }))
  }

  const add = async (row: IntroRow, lines: Array<[string, "in" | "out", string, string]>) => {
    (await store.insertIntro(row))
    for (const [id, direction, body, at] of lines) await say(id, direction, body, at, row.id)
  }

  await add(intro(user.id, request.id, {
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

  await add(intro(user.id, request.id, {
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

  await add(intro(user.id, request.id, {
    id: "00000000-0000-4000-8000-00000000c004",
    friend_id: person.maya,
    target_id: person.avery,
    score: 0.77,
    status: "proposed",
    channel: "x_dm",
    reason: "Maya Chen follows Avery Cole, who leads creator partnerships at Vercel.",
    draft: "Maya, would you forward this from Rohan's X account? Three lines on Moot for creator collabs.",
  }), [
    ["seed-avery-1", "out", "Maya follows the creator partnerships lead at Vercel. Ask her to forward a three-line pitch from your X account?", "2026-12-04T18:12:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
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

  await add(intro(user.id, request.id, {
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

  await add(intro(user.id, request.id, {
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

  await add(intro(user.id, request.id, {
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

  await add(intro(user.id, request.id, {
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

  await add(intro(user.id, request.id, {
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

  await seedMoreNetwork(store, user)
  await seedCrowd(store, user)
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
async function refreshDemoPrivacy(store: LiveStore) {
  const avery = (await store.findIntro("00000000-0000-4000-8000-00000000c004"))
  if (avery?.status === "reviewing" && ["Maya, would you forward this from Rohan's X account? Three lines on StanOS for creator collabs.", "Maya, would you forward this from Rohan's X account? Three lines on Moot for creator collabs."].includes(avery.draft ?? "") && !(await store.snapshot()).messages.some((message) => message.intro_id === avery.id && !message.linq_message_id.startsWith("seed-"))) {
    (await store.updateIntro(avery.id, { status: "proposed" }))
  }
  const replacements: Record<string, string> = {
    "Noah passed for this quarter. I'll keep him off the next ask.": "Davies is handling it. I'll let you know if it comes together.",
    "Nico said yes. Alexis is in another intro, so I'll ask her when that one closes.": "Nico is handling it. I'll let you know if it comes together.",
    "Hana asked Chris. Waiting on him before anyone else hears your name.": "Hana is handling it. I'll let you know if it comes together.",
    "Priya knows @glambyjess, and Jess follows her back. Ask Priya to introduce you for the workshop?": "Priya and @glambyjess follow each other. Ask Priya to introduce you for the workshop?",
  }
  for (const message of (await store.snapshot()).messages) {
    if (!message.linq_message_id.startsWith("seed-") || !replacements[message.body]) continue
    (await store.deleteMessageByLinqId(message.linq_message_id));
    (await store.insertMessage({ chatId: message.chat_id, senderId: message.sender_id, direction: message.direction, body: replacements[message.body], linqMessageId: message.linq_message_id, introId: message.intro_id, createdAt: message.created_at }))
  }
  const intro = (await store.findIntro("00000000-0000-4000-8000-00000000c006"))
  if (intro?.reason === "Davies knows Noah from school. Noah passed for this quarter.") (await store.updateIntro(intro.id, { reason: "Davies knows Noah from school." }))
}

// A second wave of people and introductions so every status, channel and path shape has an example to click through.
const EXTRA_MARKER = "00000000-0000-4000-8000-00000000c0ff"

const more = {
  marcus: "00000000-0000-4000-8000-0000000000b1",
  elena: "00000000-0000-4000-8000-0000000000b2",
  kenji: "00000000-0000-4000-8000-0000000000b3",
  zoe: "00000000-0000-4000-8000-0000000000b4",
  ibrahim: "00000000-0000-4000-8000-0000000000b5",
  sofia: "00000000-0000-4000-8000-0000000000b6",
  theo: "00000000-0000-4000-8000-0000000000b7",
  grace: "00000000-0000-4000-8000-0000000000b8",
  omar: "00000000-0000-4000-8000-0000000000b9",
  naomi: "00000000-0000-4000-8000-0000000000ba",
  felix: "00000000-0000-4000-8000-0000000000bb",
  aisha: "00000000-0000-4000-8000-0000000000bc",
  rachel: "00000000-0000-4000-8000-0000000000bd",
} as const

const MORE_CAST: Cast[] = [
  { id: more.marcus, name: "Marcus Webb", city: "Austin", org: null, role: "Podcast host", bio: "Hosts a weekly creator-economy show. Luke was a guest last spring.", platform: "instagram", handle: "marcuswebb", followers: 61000 },
  { id: more.elena, name: "Elena Rossi", city: "London", org: "Monzo", role: "Brand strategy", bio: "Runs creator partnerships for a consumer bank. Davies met her at a founder dinner.", platform: "linkedin", handle: "elenarossi" },
  { id: more.kenji, name: "Kenji Tanaka", city: "Tokyo", org: "Figma", role: "Product designer", bio: "Posts teardown threads on creator tools. Hana follows him and he follows back.", platform: "x", handle: "kenjitanaka", followers: 15400 },
  { id: more.zoe, name: "Zoe Martin", city: "Vancouver", org: "Notion", role: "Community lead", bio: "Builds Notion's creator community. Priya's old roommate.", platform: "linkedin", handle: "zoemartin" },
  { id: more.ibrahim, name: "Ibrahim Khalil", city: "Dubai", org: null, role: "Creator fund founder", bio: "Backs early creator businesses. Maya knows him from a conference panel.", platform: "linkedin", handle: "ibrahimkhalil" },
  { id: more.sofia, name: "Sofia Reyes", city: "Mexico City", org: null, role: "Illustrator", bio: "Draws the covers for two newsletters you read. Nico commissioned her for the Luma posters.", platform: "instagram", handle: "sofiadraws", followers: 38700 },
  { id: more.theo, name: "Theo Laurent", city: "Paris", org: null, role: "Film editor", bio: "Cut Jordan's last two shorts. Open to remote edits.", platform: "instagram", handle: "theocuts", followers: 12200 },
  { id: more.grace, name: "Grace Liu", city: "Seattle", org: "Linear", role: "Engineer", bio: "Built the public roadmap pages. Rachel and Grace shared a dorm.", platform: "x", handle: "graceliu", followers: 8800 },
  { id: more.omar, name: "Omar Haddad", city: "Toronto", org: "Haddad Capital", role: "Angel investor", bio: "Writes first checks into Toronto consumer startups.", platform: "linkedin", handle: "omarhaddad" },
  { id: more.naomi, name: "Naomi Brooks", city: "Atlanta", org: null, role: "Newsletter writer", bio: "45k readers on a weekly creator-business newsletter. You follow her; no one in your network knows her.", platform: "x", handle: "naomibrooks", followers: 45200 },
  { id: more.felix, name: "Felix Braun", city: "Berlin", org: "Supabase", role: "Developer relations", bio: "Runs the creator-tools track at two European conferences. Sam spoke on it last year.", platform: "x", handle: "felixbraun", followers: 19500 },
  { id: more.aisha, name: "Aisha Rahman", city: "Toronto", org: null, role: "Event producer", bio: "Produces the Toronto Creator Week. Tara works with her every year.", platform: "instagram", handle: "aishaproduces", followers: 9300 },
  { id: more.rachel, name: "Rachel Kim", city: "Toronto", org: null, role: "Friend", bio: "College friend. In your contacts; texts back fast.", platform: "contacts", handle: "rachelkim" },
]

async function seedMoreNetwork(store: LiveStore, user: UserRow) {
  if ((await store.findIntro(EXTRA_MARKER))) return
  for (const row of MORE_CAST) {
    (await store.upsertPerson({ id: row.id, name: row.name, bio: row.bio, city: row.city, org: row.org, role: row.role, refreshed_at: "2026-12-05T18:00:00.000Z" }));
    (await store.setHandles(row.id, [{ platform: row.platform, handle: row.handle, followers: row.followers ?? null }]))
  }

  // Every Connect state: imports with counts, an authorized X account, a saved Stan store.
  for (const account of [
    { provider: "import:instagram", externalId: "842" },
    { provider: "import:linkedin", externalId: "517" },
    { provider: "import:contacts", externalId: "231" },
  ]) {
    (await store.upsertAccount({ userId: user.id, provider: account.provider, externalId: account.externalId }));
  }

  const request = (await store.listOpenRequests(user.id))[0] ?? (await store.insertRequest({
    userId: user.id,
    text: "Host an event for tech creators in Toronto",
    goal: { kind: "event", purpose: "Host an event for tech creators in Toronto" },
  }))
  const chat = (await store.findDmByUser(user.id)) ?? (await store.createChat({ linqChatId: `web-${user.phone}`, kind: "dm", userId: user.id }))
  const say = async (id: string, direction: "in" | "out", body: string, at: string, introId?: string) => {
    (await store.insertMessage({ chatId: chat.id, senderId: direction === "in" ? user.person_id : null, direction, body, linqMessageId: id, introId: introId ?? null, createdAt: at }))
  }
  const add = async (row: IntroRow, lines: Array<[string, "in" | "out", string, string]>) => {
    (await store.insertIntro(row))
    for (const [id, direction, body, at] of lines) await say(id, direction, body, at, row.id)
  }
  const id = (n: number) => `00000000-0000-4000-8000-00000000c0${n.toString(16).padStart(2, "0")}`

  // Under review: the message is yours to edit before anything is sent.
  await add(intro(user.id, request.id, {
    id: id(0x10), friend_id: person.luke, target_id: more.marcus, score: 0.86, status: "reviewing", channel: "imessage",
    reason: "Luke was a guest on Marcus Webb's podcast and still trades messages with him.",
    draft: "Luke, would you intro me to Marcus Webb? I'd love to talk about how creators sell on his show.",
    user_yes_at: "2026-12-05T20:20:00.000Z",
  }), [
    ["seed-marcus-1", "out", "Luke has been on Marcus Webb's podcast. Want me to ask him for an intro?", "2026-12-05T20:18:00.000Z"],
    ["seed-marcus-2", "in", "YES", "2026-12-05T20:20:00.000Z"],
    ["seed-marcus-3", "out", "Here's the message I'd send Luke. Edit it, or send it as written.", "2026-12-05T20:20:30.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x11), friend_id: person.davies, target_id: more.elena, score: 0.79, status: "asking_friend", channel: "imessage",
    reason: "Davies met Elena Rossi at a founder dinner and has her number.",
    draft: "Elena, Davies thought you and Rohan should talk about creator partnerships.",
    user_yes_at: "2026-12-05T17:40:00.000Z", friend_asked_at: "2026-12-05T17:41:00.000Z",
  }), [
    ["seed-elena-1", "out", "Davies knows Elena Rossi, who leads creator partnerships at Monzo. Ask him?", "2026-12-05T17:38:00.000Z"],
    ["seed-elena-2", "in", "YES", "2026-12-05T17:40:00.000Z"],
    ["seed-elena-3", "out", "Asked Davies. Nothing goes to Elena until he says yes.", "2026-12-05T17:41:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x12), friend_id: person.hana, target_id: more.kenji, score: 0.74, status: "proposed", channel: "x_dm",
    reason: "Hana Ito and Kenji Tanaka follow each other on X.",
    draft: "Hana, would you forward this from Rohan's X account? Kenji might enjoy the creator-tools map.",
  }), [
    ["seed-kenji-1", "out", "Hana follows Kenji at Figma and he follows back. Ask her to forward a short note from your X account?", "2026-12-05T13:05:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x13), friend_id: person.priya, target_id: more.zoe, score: 0.9, status: "connected", channel: "imessage",
    reason: "Priya lived with Zoe Martin for two years. Zoe said yes.",
    draft: "Zoe, Priya thought you and Rohan should meet about the creator community.",
    user_yes_at: "2026-11-30T15:00:00.000Z", friend_asked_at: "2026-11-30T15:05:00.000Z", friend_answer: "yes",
    target_asked_at: "2026-11-30T16:00:00.000Z", target_answer: "yes",
  }), [
    ["seed-zoe-1", "out", "Priya knows Zoe Martin, who leads community at Notion. Ask her?", "2026-11-30T14:50:00.000Z"],
    ["seed-zoe-2", "in", "YES", "2026-11-30T15:00:00.000Z"],
    ["seed-zoe-3", "out", "Zoe said yes. I opened a thread with you, Priya, and Zoe.", "2026-12-01T19:30:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x14), friend_id: person.maya, target_id: more.ibrahim, score: 0.58, status: "declined", channel: "imessage",
    reason: "Maya met Ibrahim Khalil on a panel.", draft: "Ibrahim, Maya thought a short call about creator funding would be worth it.",
    user_yes_at: "2026-11-29T15:00:00.000Z", friend_asked_at: "2026-11-29T15:05:00.000Z", friend_answer: "no",
  }), [
    ["seed-ibrahim-1", "out", "Maya knows Ibrahim Khalil, who runs a creator fund. Ask her?", "2026-11-29T14:45:00.000Z"],
    ["seed-ibrahim-2", "out", "Maya passed on this one. I won't ask her again about Ibrahim.", "2026-11-30T09:10:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x15), friend_id: person.nico, target_id: more.sofia, score: 0.71, status: "approved", channel: "imessage",
    reason: "Nico commissioned Sofia Reyes for the Luma posters.", draft: "Sofia, Nico said you'd be the right person to illustrate the event poster.",
    user_yes_at: "2026-12-05T21:30:00.000Z",
  }), [
    ["seed-sofia-1", "out", "Nico worked with Sofia Reyes on the Luma posters. Ask him to introduce you?", "2026-12-05T21:28:00.000Z"],
    ["seed-sofia-2", "in", "YES", "2026-12-05T21:30:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x16), friend_id: person.jordan, target_id: more.theo, score: 0.52, status: "expired", channel: "imessage",
    reason: "Jordan Hale cut two films with Theo Laurent.", draft: "Theo, Jordan thought you'd want to edit a short for the event.",
    user_yes_at: "2026-11-26T15:00:00.000Z", friend_asked_at: "2026-11-26T15:05:00.000Z",
  }), [
    ["seed-theo-1", "out", "Jordan didn't reply about Theo Laurent in three days, so I closed this one. Want me to try someone else?", "2026-11-29T15:05:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x17), friend_id: more.rachel, target_id: more.grace, score: 0.83, status: "connected", channel: "imessage",
    reason: "Rachel Kim and Grace Liu shared a dorm. Grace is glad to chat.",
    draft: "Grace, Rachel thought you and Rohan should compare notes on public roadmaps.",
    user_yes_at: "2026-12-03T14:00:00.000Z", friend_asked_at: "2026-12-03T14:05:00.000Z", friend_answer: "yes",
    target_asked_at: "2026-12-03T15:00:00.000Z", target_answer: "yes",
  }), [
    ["seed-grace-1", "out", "Rachel knows Grace Liu, who builds roadmap pages at Linear. Ask her?", "2026-12-03T13:50:00.000Z"],
    ["seed-grace-2", "in", "YES", "2026-12-03T14:00:00.000Z"],
    ["seed-grace-3", "out", "Grace said yes. I opened a thread with you, Rachel, and Grace.", "2026-12-04T10:15:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x18), friend_id: person.luke, target_id: more.omar, score: 0.76, status: "asking_target", channel: "imessage",
    reason: "Luke knows Omar Haddad, who invests in Toronto consumer startups.",
    draft: "Omar, Luke thought you and Rohan should talk about Moot.",
    user_yes_at: "2026-12-04T15:00:00.000Z", friend_asked_at: "2026-12-04T15:05:00.000Z", friend_answer: "yes", target_asked_at: "2026-12-04T16:00:00.000Z",
  }), [
    ["seed-omar-1", "out", "Luke is handling it. I'll let you know if it comes together.", "2026-12-04T16:02:00.000Z"],
  ])

  // No one in your network reaches her, so the message is yours to send.
  await add(intro(user.id, request.id, {
    id: id(0x19), friend_id: null, target_id: more.naomi, score: 0.48, status: "proposed", channel: "manual",
    reason: "You follow Naomi Brooks, and her newsletter covers exactly this. No shared contacts.",
    draft: "Hi Naomi, I'm Rohan. I'm building Moot, which maps warm paths between creators. Your issue on creator business models is the best thing I've read on it. Open to a short chat?",
  }), [
    ["seed-naomi-1", "out", "No one you know can reach Naomi Brooks, but you follow her. I drafted a note you can send yourself.", "2026-12-05T12:30:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x1a), friend_id: person.sam, target_id: more.felix, score: 0.68, status: "waiting_target", channel: "imessage",
    reason: "Sam spoke at Felix Braun's conference track last year.",
    draft: "Felix, Sam thought you and Rohan should talk about the creator-tools track.",
    user_yes_at: "2026-12-02T18:00:00.000Z", friend_asked_at: "2026-12-02T18:05:00.000Z", friend_answer: "yes", waiting_since: "2026-12-03T09:00:00.000Z",
  }), [
    ["seed-felix-1", "out", "Sam is handling it. I'll let you know if it comes together.", "2026-12-03T09:00:00.000Z"],
  ])

  await add(intro(user.id, request.id, {
    id: id(0x1b), friend_id: person.tara, target_id: more.aisha, score: 0.87, status: "connected", channel: "imessage",
    reason: "Tara Singh works with Aisha Rahman on Creator Week every year.",
    draft: "Aisha, Tara thought you and Rohan should talk about a Moot session at Creator Week.",
    user_yes_at: "2026-12-03T21:00:00.000Z", friend_asked_at: "2026-12-03T21:05:00.000Z", friend_answer: "yes",
    target_asked_at: "2026-12-03T22:00:00.000Z", target_answer: "yes",
  }), [
    ["seed-aisha-1", "out", "Tara works with Aisha Rahman, who produces Toronto Creator Week. Ask her?", "2026-12-03T20:50:00.000Z"],
    ["seed-aisha-2", "in", "YES", "2026-12-03T21:00:00.000Z"],
    ["seed-aisha-3", "out", "Aisha said yes. I opened a thread with you, Tara, and Aisha.", "2026-12-04T14:00:00.000Z"],
  ])

  say("seed-stan-4", "in", "Who could get me into Toronto Creator Week?", "2026-12-05T23:50:00.000Z")
  say("seed-stan-5", "out", "Tara already got you Aisha Rahman, who produces it. I'd also ask Omar Haddad about sponsors; Luke is asking him now.", "2026-12-05T23:50:40.000Z")

  // Marks the second wave as written, so a refresh never repeats it.
  await add(intro(user.id, request.id, {
    id: EXTRA_MARKER, friend_id: person.priya, target_id: more.marcus, score: 0.3, status: "skipped", channel: "imessage",
    reason: "Second wave marker.", draft: "",
  }), [])
}

/** Stan people added beside the example intros. Hidden from Intros; the open asks stay the real ones. */
export const TEST_CROWD = STAN_PEOPLE.length

const CROWD_MARKER = "00000000-0000-4000-8000-2fffffffffff"
const CROWD_PLATFORMS = ["instagram", "x", "linkedin", "contacts"] as const

function stanHandle(name: string) {
  return `stan-${name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
}

async function syncStanRoster(store: LiveStore, user: UserRow) {
  const snap = await store.snapshot()
  const ricky = snap.people.find((person) => person.name === "Ricky P.")
  if (ricky) {
    await store.upsertPerson({ ...ricky, name: "Ricky Patel", bio: "Head of Engineering at Stan", role: "Head of Engineering at Stan" })
    const handles = await store.listHandles(ricky.id)
    if (handles.some((handle) => handle.handle === "stan-ricky-p")) {
      await store.setHandles(ricky.id, handles.map((handle) => ({
        platform: handle.platform,
        handle: handle.handle === "stan-ricky-p" ? "stan-ricky-patel" : handle.handle,
        followers: handle.followers,
      })))
    }
  }
  if ((await store.snapshot()).people.some((person) => person.name === "Jay Chopra")) return
  const jay = STAN_PEOPLE.find((person) => person.name === "Jay Chopra")
  if (!jay) return
  const index = STAN_PEOPLE.indexOf(jay)
  const n = index + 1
  const id = `00000000-0000-4000-8000-3${n.toString(16).padStart(11, "0")}`
  const request = (await store.listOpenRequests(user.id))[0]
  if (!request) return
  await store.upsertPerson({
    id,
    name: jay.name,
    bio: jay.role,
    city: "Toronto",
    org: null,
    role: jay.role,
    refreshed_at: "2026-12-05T18:00:00.000Z",
  })
  await store.setHandles(id, [{ platform: "linkedin", handle: stanHandle(jay.name), followers: null }])
  await store.insertIntro(intro(user.id, request.id, {
    id: `00000000-0000-4000-8000-5${n.toString(16).padStart(11, "0")}`,
    friend_id: null,
    target_id: id,
    score: 0.2,
    status: "skipped",
    channel: "imessage",
    reason: stanTie(jay),
    draft: "",
  }))
}

async function seedCrowd(store: LiveStore, user: UserRow) {
  if (!isTestAccountEmail(user.email)) return
  if ((await store.snapshot()).people.some((person) => person.name === "Ruby Lightbourn")) {
    await syncStanRoster(store, user)
    return
  }
  const request = (await store.listOpenRequests(user.id))[0] ?? await store.insertRequest({
    userId: user.id,
    text: "Host an event for tech creators in Toronto",
    goal: { kind: "event", purpose: "Host an event for tech creators in Toronto" },
  })
  const connectorId = new Map<string, string>()
  for (const [index, name] of STAN_CONNECTORS.entries()) {
    const id = `00000000-0000-4000-8000-4${(index + 1).toString(16).padStart(11, "0")}`
    connectorId.set(name, id)
    await store.upsertPerson({
      id,
      name,
      bio: "Mutual connection at Stan.",
      city: "",
      org: null,
      role: "Mutual connection",
      refreshed_at: "2026-12-05T18:00:00.000Z",
    })
    await store.setHandles(id, [{ platform: "mutuals", handle: stanHandle(name), followers: null }])
  }
  let firstId = ""
  for (const [index, person] of STAN_PEOPLE.entries()) {
    const n = index + 1
    const id = `00000000-0000-4000-8000-3${n.toString(16).padStart(11, "0")}`
    if (!firstId) firstId = id
    const platform = CROWD_PLATFORMS[index % CROWD_PLATFORMS.length]
    await store.upsertPerson({
      id,
      name: person.name,
      bio: person.role,
      city: "",
      org: null,
      role: person.role,
      refreshed_at: "2026-12-05T18:00:00.000Z",
    })
    await store.setHandles(id, [{ platform, handle: stanHandle(person.name), followers: null }])
    await store.insertIntro(intro(user.id, request.id, {
      id: `00000000-0000-4000-8000-5${n.toString(16).padStart(11, "0")}`,
      friend_id: person.action === "follow" ? null : connectorId.get(person.mutual) ?? null,
      target_id: id,
      score: 0.2,
      status: "skipped",
      channel: "imessage",
      reason: stanTie(person),
      draft: "",
    }))
  }
  if (!(await store.findIntro(CROWD_MARKER))) {
    await store.insertIntro(intro(user.id, request.id, {
      id: CROWD_MARKER,
      friend_id: null,
      target_id: firstId,
      score: 0.1,
      status: "skipped",
      channel: "imessage",
      reason: "Crowd marker.",
      draft: "",
    }))
  }
}
