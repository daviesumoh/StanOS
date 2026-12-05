// Instagram and Facebook data exports (JSON format). Both come from Meta's "Download your
// information" and share the Messenger thread format.

import type { Contact, Files } from "./types.ts"
import { contact } from "./types.ts"
import { find, handle, iso, later, metaText, parseJson } from "./util.ts"

type StringList = { href?: string; value?: string; timestamp?: number }
type Entry = { title?: string; string_list_data?: StringList[]; string_map_data?: Record<string, { value?: string; href?: string; timestamp?: number }> }
type Thread = { participants?: { name: string }[]; messages?: { sender_name?: string; timestamp_ms?: number }[]; thread_path?: string; title?: string }

/** Entries from a file that is either an array or an object holding one array. */
function entries(text: string): Entry[] {
  const j = parseJson<unknown>(text)
  if (Array.isArray(j)) return j as Entry[]
  if (j && typeof j === "object") for (const v of Object.values(j)) if (Array.isArray(v)) return v as Entry[]
  return []
}

/** The account handle an entry points at: the title (new format) or the value / href (old). */
function who(e: Entry): string | null {
  const s = e.string_list_data?.[0]
  const fromHref = s?.href?.match(/instagram\.com\/(?:_u\/)?([^/?#]+)/)?.[1]
  const h = (e.title || s?.value || fromHref || "").trim()
  return h ? handle(h) : null
}

export interface Thread1to1 { other: string; handleGuess: string | null; count: number; last: string | null }

/**
 * 1:1 message threads. The user is the participant present in the most threads; group threads
 * are skipped (they say little about any one tie).
 */
export function threads(files: Files, under: RegExp, selfName?: string | null): Thread1to1[] {
  const raw: { t: Thread; path: string }[] = []
  for (const p of find(files, ".json").filter((p) => under.test(p) && /message_\d+\.json$/i.test(p))) {
    const t = parseJson<Thread>(files.read(p))
    if (t?.participants) raw.push({ t, path: p })
  }
  const seen = new Map<string, number>()
  for (const { t } of raw) for (const pt of t.participants!) seen.set(metaText(pt.name), (seen.get(metaText(pt.name)) ?? 0) + 1)
  // Without a name, the user is whoever is in the most threads, if that's clear-cut.
  const ranked = [...seen].sort((a, b) => b[1] - a[1])
  const me = selfName ?? (ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0][0] : null)
  // message_1.json, message_2.json … of one thread share a folder.
  const byFolder = new Map<string, Thread1to1>()
  for (const { t, path } of raw) {
    const names = t.participants!.map((p) => metaText(p.name))
    if (names.length !== 2) continue
    const other = names.find((n) => n !== me)
    if (!other || !me) continue // can't tell which side is the user
    const folder = path.split("/").slice(-2, -1)[0] ?? path
    const guess = folder.replace(/_\d+$/, "").toLowerCase()
    const msgs = t.messages ?? []
    const last = msgs.reduce<string | null>((m, x) => later(m, iso(x.timestamp_ms)), null)
    const cur = byFolder.get(folder)
    if (cur) { cur.count += msgs.length; cur.last = later(cur.last, last) }
    else byFolder.set(folder, { other, handleGuess: /^[a-z0-9._]+$/.test(guess) ? guess : null, count: msgs.length, last })
  }
  return [...byFolder.values()]
}

/** The account owner's name and username, from personal_information.json if present. */
export function igOwner(files: Files): { name: string | null; username: string | null } {
  for (const p of find(files, "personal_information.json")) {
    const j = parseJson<{ profile_user?: { string_map_data?: Record<string, { value?: string }> }[] }>(files.read(p))
    const m = j?.profile_user?.[0]?.string_map_data
    if (m) return { name: metaText(m["Name"]?.value) || null, username: m["Username"]?.value ? handle(m["Username"].value) : null }
  }
  return { name: null, username: null }
}

export function parseInstagram(files: Files, selfName?: string): Contact[] {
  const out: Contact[] = []
  const owner = igOwner(files)
  const ig = (h: string, init: Partial<Contact>) => h !== owner.username && out.push(contact("ig_export", { handles: [{ platform: "instagram", handle: h }], ...init }))

  for (const p of find(files, ".json").filter((p) => /followers_and_following\//i.test(p))) {
    const name = p.split("/").pop()!.toLowerCase()
    const flag = /^followers(_\d+)?\.json$/.test(name) ? { follows_me: true }
      : /^following\.json$/.test(name) ? { i_follow: true }
      : /^close_friends\.json$/.test(name) ? { i_follow: true, dm_count: 1 } // you picked them; counts like one DM
      : null
    if (!flag) continue
    for (const e of entries(files.read(p))) { const h = who(e); if (h) ig(h, { ...flag, connected_on: iso(e.string_list_data?.[0]?.timestamp) }) }
  }

  // Thread folders are the username without dots or underscores, plus a numeric id.
  const squash = (h: string) => h.replace(/[._]/g, "")
  const known = new Map<string, string | null>()
  for (const h of out.flatMap((c) => c.handles.map((x) => x.handle))) {
    const k = squash(h)
    known.set(k, known.has(k) && known.get(k) !== h ? null : h) // two handles squash the same: ambiguous
  }
  for (const t of threads(files, /messages\/inbox\//i, owner.name ?? selfName)) {
    // Trust the folder name only if it matches exactly one handle we've seen.
    const h = t.handleGuess ? known.get(squash(t.handleGuess)) ?? null : null
    out.push(contact("ig_export", { name: t.other, handles: h ? [{ platform: "instagram", handle: h }] : [], dm_count: t.count, last_dm_at: t.last }))
  }

  for (const p of find(files, "liked_posts.json")) for (const e of entries(files.read(p))) { const h = who(e); if (h) ig(h, { like_count: 1 }) }
  for (const p of find(files, ".json").filter((p) => /comments\/post_comments(_\d+)?\.json$/i.test(p))) {
    for (const e of entries(files.read(p))) {
      const mediaOwner = e.string_map_data?.["Media Owner"]?.value
      if (mediaOwner) ig(handle(mediaOwner), { comment_count: 1 })
    }
  }
  return out
}

export function parseFacebook(files: Files, selfName?: string): Contact[] {
  const out: Contact[] = []
  for (const p of find(files, "your_friends.json", "friends.json").filter((p) => !/removed|rejected|sent|received/i.test(p))) {
    for (const f of entries(files.read(p)) as { name?: string; timestamp?: number }[]) {
      if (f.name) out.push(contact("fb_export", { name: metaText(f.name), i_follow: true, follows_me: true, connected_on: iso(f.timestamp) }))
    }
  }
  for (const t of threads(files, /messages\/(inbox|e2ee_cutover)\//i, selfName)) {
    out.push(contact("fb_export", { name: t.other, dm_count: t.count, last_dm_at: t.last }))
  }
  return out
}
