import { cache } from "react"
import { redirect } from "next/navigation"
import { accountCredential } from "@/lib/auth/store"
import { currentUser } from "@/lib/auth/cookie"
import type { PublicUser } from "@/lib/auth/types"
import { formatPhone, normalizePhone } from "@/lib/auth/validate"
import { fillTestProfile, isTestAccountEmail, seedTestNetwork } from "@/lib/account/test-network"
import { fixturePerson } from "@/lib/directory"
import { getStore, type IntroRow, type PersonRow, type RequestRow } from "@/lib/db/memory"
import { relevantAudience, requesterDraft, requesterIntroStatus } from "@/lib/account/intro-view"
import type { Goal } from "@/lib/ranking/parse-request.ts"
import { profileLink } from "@/lib/account/profile-link"
import { friendCardCodes } from "@/lib/cards/friend"
import { network } from "@/lib/tools/network-data"

const TONES = ["#6E5CFF", "#5B4BFF", "#2E2A6B", "#3D3858", "#8B7CFF"]

export type AccountMessage = {
  id: string
  from: "you" | "stan"
  text: string
  time: string
}

export type AccountThread = {
  id: string
  name: string
  handle: string
  preview: string
  time: string
  tone: string
  status: string
  city: string
  path: string
  channel: string
  ask: string
  messageSent?: boolean
  needsYes: boolean
  reviewing: boolean
  recipient: string
  personId: string | null
  friendId: string | null
  audience?: string
  messages: AccountMessage[]
}

export type AccountPerson = {
  id: string
  name: string
  line: string
  tone: string
  city: string
  handle: string
  platform: string
  tie: string
  source: string
  profileUrl: string | null
  audience?: string
  /** Plain StanOS card code, only for first-degree people who are on StanOS (lib/cards/friend.ts). */
  stanCard?: string
}

export type AccountActivity = {
  threads: AccountThread[]
  people: AccountPerson[]
  counts: { all: number; needsYou: number }
}

const readSignedIn = cache(async () => {
  const signedIn = await currentUser()
  if (!signedIn) return null
  // The design test account is only filled with sample people on a developer machine, never in production.
  const seeded = process.env.NODE_ENV !== "production" && isTestAccountEmail(signedIn.email)
  const user = seeded ? await fillTestProfile(signedIn) : signedIn
  if (seeded) {
    const row = await linkMessagingAccount(user)
    if (row) await seedTestNetwork(getStore(), row)
  }
  return { user, activity: await accountActivity(user), phone: formatPhone(user.profile.phone) || user.profile.phone }
})

export async function loadSignedInActivity(next: string) {
  const loaded = await readSignedIn()
  if (!loaded) redirect(`/login?next=${encodeURIComponent(next)}`)
  return loaded
}

export async function accountActivity(user: PublicUser): Promise<AccountActivity> {
  const phone = normalizePhone(user.profile.phone) || user.profile.phone
  const snap = await getStore().snapshot()
  const messaging = snap.users.find((row) => row.phone === phone)
  if (!messaging) return { threads: [], people: [], counts: { all: 0, needsYou: 0 } }

  const chats = snap.chats.filter((chat) => chat.user_id === messaging.id)
  const chatIds = new Set(chats.map((chat) => chat.id))
  const messages = snap.messages.filter((message) => chatIds.has(message.chat_id))
  const threads: AccountThread[] = []

  if (messages.length) {
    const ordered = [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at))
    const thread = ordered.some((message) => !message.intro_id) ? ordered.filter((message) => !message.intro_id) : ordered
    const last = thread[thread.length - 1]
    threads.push({
      id: `chat:${chats[0]?.id ?? messaging.id}`,
      name: "StanOS",
      handle: "iMessage",
      preview: clip(last?.body ?? ""),
      time: formatWhen(last?.created_at ?? messaging.created_at),
      tone: "#5B4BFF",
      status: "Your thread",
      city: "",
      path: "",
      channel: "iMessage",
      ask: "",
      needsYes: false,
      reviewing: false,
      recipient: "StanOS",
      personId: null,
      friendId: null,
      messages: thread.map((message) => ({
        id: message.id,
        from: message.direction === "in" ? "you" : "stan",
        text: message.body,
        time: formatWhen(message.created_at),
      })),
    })
  }

  for (const intro of snap.intros.filter((intro) => intro.user_id === messaging.id && intro.status !== "skipped")) {
    const target = lookupPerson(intro.target_id, snap.people, snap.handles)
    const friend = intro.friend_id ? lookupPerson(intro.friend_id, snap.people, snap.handles) : undefined
    const introMessages = messages.filter((message) => message.intro_id === intro.id)
    const body = introMessages.length
      ? [...introMessages].sort((a, b) => a.created_at.localeCompare(b.created_at))
      : []
    const preview = body[body.length - 1]?.body || intro.reason
    threads.push({
      id: intro.id,
      name: target?.name || "Intro",
      handle: friend?.name ? `Through ${friend.name}` : "Direct",
      preview: clip(preview),
      time: formatWhen(body[body.length - 1]?.created_at ?? intro.user_yes_at ?? messaging.created_at),
      tone: tone(intro.id),
      status: requesterIntroStatus(intro, friend?.name),
      city: target?.city ?? "",
      path: intro.reason,
      channel: intro.friend_id && intro.friend_answer === "yes" ? "" : intro.channel === "x_dm" ? "X · send yourself" : intro.channel === "manual" ? "Send yourself" : intro.channel === "imessage" ? "iMessage" : "",
      ask: requesterDraft(intro),
      messageSent: intro.channel === "imessage" && Boolean(intro.friend_id ? intro.friend_asked_at : intro.target_asked_at),
      needsYes: intro.status === "proposed" || intro.status === "reviewing",
      reviewing: intro.status === "reviewing",
      recipient: friend?.name || target?.name || "the recipient",
      personId: intro.target_id,
      friendId: intro.friend_id,
      audience: relevantAudience(snap.requests.find((request) => request.id === intro.request_id)?.goal as Partial<Goal> | null, snap.handles.filter((handle) => handle.person_id === intro.target_id)),
      messages: body.map((message) => ({
        id: message.id,
        from: message.direction === "in" ? "you" : "stan",
        text: message.body,
        time: formatWhen(message.created_at),
      })),
    })
  }

  const people = peopleFor(messaging.person_id, snap.people, snap.handles, snap.intros.filter((intro) => intro.user_id === messaging.id), snap.requests.filter((request) => request.user_id === messaging.id))
  await addFriendCards(messaging.id, people)
  const needsYou = threads.filter((thread) => thread.needsYes).length
  return { threads, people, counts: { all: threads.length, needsYou } }
}

/** Make the iMessage user the same account, so a text is not asked for the name and password again. */
export async function linkMessagingAccount(user: PublicUser) {
  const phone = normalizePhone(user.profile.phone) || user.profile.phone
  if (!phone) return null
  const store = getStore()
  const existing = await store.findUserByPhone(phone)
  const row = existing ?? (await store.createUser({ phone })).user
  const credential = await accountCredential(user.id)
  await store.updateUser(row.id, {
    name: user.profile.name || undefined,
    email: user.email,
    password: credential ?? undefined,
    socialsSkipped: user.profile.onboarded || undefined,
  })
  const saved = await store.listHandles(row.person_id)
  const connected = (["instagram", "x", "linkedin", "tiktok"] as const)
    .filter((platform) => user.profile.socials[platform])
    .map((platform) => ({ platform, handle: user.profile.socials[platform] }))
  if (!saved.length && connected.length) await store.setHandles(row.person_id, connected)
  return row
}

/** Mark first-degree people on StanOS with their card, and list the ones not shown yet. No phones. */
async function addFriendCards(userId: string, people: AccountPerson[]) {
  const codes = await friendCardCodes(userId).catch(() => new Map<string, string>())
  for (const [id, code] of codes) {
    const listed = people.find((person) => person.id === id)
    if (listed) { listed.stanCard = code; continue }
    const person = network.people.find((row) => row.id === id)
    if (!person?.name) continue
    const handle = network.handles.find((row) => row.person_id === id && PUBLIC_PLATFORMS.has(row.platform) && !row.handle.startsWith("id:"))
    people.push({
      id,
      name: person.name,
      line: person.bio || "On StanOS",
      tone: tone(id),
      city: person.city ?? "",
      handle: handle ? `@${handle.handle}` : "",
      platform: handle ? labelPlatform(handle.platform) : "",
      tie: "",
      source: "",
      profileUrl: handle ? profileLink(handle.platform, handle.handle) : null,
      stanCard: code,
    })
  }
}
const PUBLIC_PLATFORMS = new Set(["instagram", "x", "linkedin"])

function lookupPerson(
  id: string,
  people: PersonRow[],
  handles: { person_id: string; platform: string; handle: string }[],
) {
  const row = people.find((person) => person.id === id)
  const handle = handles.find((item) => item.person_id === id)
  const known = fixturePerson(id)
  const knownHandle = known?.handles[0]
  const name = row?.name || known?.name || ""
  if (!row && !known) return undefined
  return {
    name,
    city: row?.city ?? "",
    org: row?.org ?? "",
    role: row?.role ?? "",
    handle: handle?.handle || knownHandle?.handle || "",
    platform: handle?.platform || knownHandle?.platform || "iMessage",
  }
}

function peopleFor(
  selfId: string,
  people: PersonRow[],
  handles: { person_id: string; platform: string; handle: string; followers: number | null }[],
  intros: IntroRow[],
  requests: RequestRow[],
): AccountPerson[] {
  const ids = new Set<string>()
  for (const intro of intros) {
    if (intro.target_id !== selfId) ids.add(intro.target_id)
    if (intro.friend_id && intro.friend_id !== selfId) ids.add(intro.friend_id)
  }
  return [...ids].flatMap((id) => {
    const person = lookupPerson(id, people, handles)
    if (!person?.name) return []
    const intro = intros.find((row) => row.target_id === id || row.friend_id === id)
    const roleLine = [person.role, person.org || (person.handle ? `@${person.handle}` : "")].filter(Boolean).join(" · ")
    return [{
      id,
      name: person.name,
      line: roleLine || "In an intro",
      tone: tone(id),
      city: person.city,
      handle: person.handle ? `@${person.handle}` : "",
      platform: labelPlatform(person.platform),
      tie: intro?.reason ?? "",
      source: "",
      profileUrl: profileLink(person.platform, person.handle),
      audience: intros.filter((row) => row.target_id === id).map((row) => relevantAudience(requests.find((request) => request.id === row.request_id)?.goal as Partial<Goal> | null, handles.filter((handle) => handle.person_id === id))).find(Boolean) || "",
    }]
  })
}

function labelPlatform(platform: string) {
  if (platform === "x") return "X"
  if (platform === "instagram") return "Instagram"
  if (platform === "linkedin") return "LinkedIn"
  if (platform === "luma") return "Luma"
  if (platform === "contacts") return "Contacts"
  if (platform === "mutuals") return "Mutuals"
  return platform
}

function tone(id: string) {
  let n = 0
  for (const char of id) n += char.charCodeAt(0)
  return TONES[n % TONES.length] ?? TONES[0]
}

function clip(text: string) {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length > 80 ? `${clean.slice(0, 79)}…` : clean
}

function formatWhen(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}
