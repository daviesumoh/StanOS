import { redirect } from "next/navigation"
import { accountCredential } from "@/lib/auth/store"
import { currentUser } from "@/lib/auth/cookie"
import type { PublicUser } from "@/lib/auth/types"
import { formatPhone, normalizePhone } from "@/lib/auth/validate"
import { fixturePerson } from "@/lib/directory"
import { getStore, type IntroStatus, type PersonRow } from "@/lib/db/memory"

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
  needsYes: boolean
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
}

export type AccountActivity = {
  threads: AccountThread[]
  people: AccountPerson[]
  counts: { all: number; needsYou: number }
}

const STATUS: Record<IntroStatus, string> = {
  proposed: "Needs your yes",
  reviewing: "Needs your yes",
  approved: "Sending",
  asking_friend: "Waiting on them",
  waiting_target: "Waiting",
  asking_target: "Waiting on them",
  connected: "Connected",
  declined: "Passed",
  expired: "Went quiet",
  skipped: "Skipped",
}

export async function loadSignedInActivity(next: string) {
  const user = await currentUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`)
  return { user, activity: accountActivity(user), phone: formatPhone(user.profile.phone) || user.profile.phone }
}

export function accountActivity(user: PublicUser): AccountActivity {
  const phone = normalizePhone(user.profile.phone) || user.profile.phone
  const snap = getStore().snapshot()
  const messaging = snap.users.find((row) => row.phone === phone)
  if (!messaging) return { threads: [], people: [], counts: { all: 0, needsYou: 0 } }

  const chats = snap.chats.filter((chat) => chat.user_id === messaging.id)
  const chatIds = new Set(chats.map((chat) => chat.id))
  const messages = snap.messages.filter((message) => chatIds.has(message.chat_id))
  const threads: AccountThread[] = []

  if (messages.length) {
    const ordered = [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at))
    const last = ordered[ordered.length - 1]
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
      messages: ordered.map((message) => ({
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
      status: STATUS[intro.status],
      city: target?.city ?? "",
      path: intro.reason,
      channel: intro.channel === "x_dm" ? "X" : "iMessage",
      ask: intro.draft ?? "",
      needsYes: intro.status === "proposed" || intro.status === "reviewing",
      messages: body.map((message) => ({
        id: message.id,
        from: message.direction === "in" ? "you" : "stan",
        text: message.body,
        time: formatWhen(message.created_at),
      })),
    })
  }

  const people = peopleFor(messaging.person_id, snap.people, snap.handles, snap.intros.filter((intro) => intro.user_id === messaging.id))
  const needsYou = threads.filter((thread) => thread.needsYes).length
  return { threads, people, counts: { all: threads.length, needsYou } }
}

/** Make the iMessage user the same account, so a text is not asked for the name and password again. */
export async function linkMessagingAccount(user: PublicUser) {
  const phone = normalizePhone(user.profile.phone) || user.profile.phone
  if (!phone) return null
  const store = getStore()
  const existing = store.findUserByPhone(phone)
  const row = existing ?? store.createUser({ phone }).user
  const credential = await accountCredential(user.id)
  store.updateUser(row.id, {
    name: user.profile.name || undefined,
    email: user.email,
    password: credential ?? undefined,
    socialsSkipped: user.profile.onboarded || undefined,
  })
  const saved = store.listHandles(row.person_id)
  const connected = (["instagram", "x", "linkedin", "tiktok"] as const)
    .filter((platform) => user.profile.socials[platform])
    .map((platform) => ({ platform, handle: user.profile.socials[platform] }))
  if (!saved.length && connected.length) store.setHandles(row.person_id, connected)
  return row
}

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
    handle: handle?.handle || knownHandle?.handle || "",
    platform: handle?.platform || knownHandle?.platform || "iMessage",
  }
}

function peopleFor(
  selfId: string,
  people: PersonRow[],
  handles: { person_id: string; platform: string; handle: string }[],
  intros: { friend_id: string | null; target_id: string; reason: string }[],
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
    return [{
      id,
      name: person.name,
      line: person.handle ? `${person.platform} · @${person.handle}` : "In an intro",
      tone: tone(id),
      city: person.city,
      handle: person.handle ? `@${person.handle}` : "",
      platform: person.platform,
      tie: intro?.reason ?? "",
      source: "Your messages",
    }]
  })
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
