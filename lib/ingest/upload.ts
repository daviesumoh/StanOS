// An export uploaded from the Connections page, imported into the user's network: parsed in
// memory (never written to disk), merged into one person per human, then written through the
// same network writes as Google sync and scrapes, so find_paths ranks on it right away.

import { unzipSync } from "fflate"
import { parseAll, type Kind } from "./detect.ts"
import { KIND_LABEL, SOURCE_OF } from "./kinds.ts"
import { mergeContacts, personId, type Merged } from "./merge.ts"
import { memoryFiles, type Files, type Handle } from "./types.ts"
import { addConnection, addFollow, addPerson, network, personByHandle, type NetHandle, type NetPerson } from "@/lib/tools/network-data"

const READABLE = /\.(json|csv|vcf|ics|mbox|txt|js)$/i
const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024

export type ImportOwner = { id: string; person_id: string; phone: string; name: string | null; handles: { platform: string; handle: string }[] }

export type ImportResult =
  | { ok: true; kinds: Kind[]; people: number; byKind: Partial<Record<Kind, number>> }
  | { ok: false; error: string }

/** Unzips only the files a parser can read, so photos and videos in an export are never inflated. */
export function exportFiles(name: string, bytes: Uint8Array): Files | { error: string } {
  if (/\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    let total = 0
    let entries: Record<string, Uint8Array>
    try {
      entries = unzipSync(bytes, {
        filter: (file) => {
          if (file.name.startsWith("__MACOSX/") || !READABLE.test(file.name)) return false
          total += file.originalSize
          return total <= MAX_UNZIPPED_BYTES
        },
      })
    } catch {
      return { error: "That zip couldn't be opened. Download the export again and upload the .zip as is." }
    }
    const decoder = new TextDecoder()
    return memoryFiles(Object.fromEntries(Object.entries(entries).map(([path, data]) => [path, decoder.decode(data)])))
  }
  return memoryFiles({ [name.split(/[\\/]/).pop() || "upload"]: new TextDecoder().decode(bytes) })
}

export function importExport(owner: ImportOwner, name: string, bytes: Uint8Array, now = new Date()): ImportResult {
  const files = exportFiles(name, bytes)
  if ("error" in files) return { ok: false, error: files.error }
  const { kinds, contacts } = parseAll(files, {
    selfName: owner.name ?? undefined,
    selfHandles: owner.handles,
    now,
    defaultCountry: owner.phone.startsWith("+1") ? "US" : undefined,
  })
  if (!kinds.length) {
    const html = files.list().length === 0 && /\.zip$/i.test(name)
    return { ok: false, error: html
      ? "That export only has HTML files. Request it again with the format set to JSON."
      : "StanOS couldn't recognise that file. Upload an Instagram export (.zip, JSON format), LinkedIn Connections.csv, or contacts (.vcf)." }
  }
  const merged = mergeContacts(contacts, {
    handles: owner.handles.map((h) => ({ platform: h.platform, handle: h.handle }) as Handle),
    phones: owner.phone ? [owner.phone] : [],
    name: owner.name,
  })
  if (!merged.length) return { ok: false, error: `That ${KIND_LABEL[kinds[0]]} export didn't include any people.` }

  const byKind: Partial<Record<Kind, number>> = {}
  for (const m of merged) {
    const id = personFor(owner.id, m, now)
    addConnection({
      user_id: owner.id, person_id: id, source: m.sources[0] ?? "manual",
      i_follow: m.i_follow, follows_me: m.follows_me, phone: m.phones[0] ?? null,
      dm_count: m.dm_count, last_dm_at: m.last_dm_at, comment_count: m.comment_count, like_count: m.like_count,
      email_count: m.email_count, last_email_at: m.last_email_at, met_count: m.met_count, last_met_at: m.last_met_at,
    })
    for (const source of m.sources.slice(1)) addConnection({ user_id: owner.id, person_id: id, source })
    const platform = m.handles[0]?.platform ?? "contacts"
    if (m.i_follow) addFollow(owner.person_id, id, platform)
    if (m.follows_me) addFollow(id, owner.person_id, platform)
    for (const kind of kinds) if (m.sources.includes(SOURCE_OF[kind])) byKind[kind] = (byKind[kind] ?? 0) + 1
  }
  return { ok: true, kinds, people: merged.length, byKind }
}

/** The network person for an imported contact: by handle, email, then phone; else a new one. */
function personFor(userId: string, m: Merged, now: Date): string {
  // Public handles match anyone's. An email or phone matches only a StanOS user's own, or this
  // user's own earlier contacts: never another user's (their private details would attach).
  const mine = new Set(network.connections.filter((c) => c.user_id === userId).map((c) => c.person_id))
  const known = m.handles.map((h) => personByHandle(h.platform, h.handle)).find(Boolean)
    ?? m.emails.map((e) => network.users.find((u) => u.phone?.toLowerCase() === e) ?? network.handles.find((h) => h.platform === "email" && h.handle === e && mine.has(h.person_id))).map((x) => (x ? { id: x.person_id } : null)).find(Boolean)
  const byPhone = m.phones.map((ph) => network.users.find((u) => u.phone === ph) ?? network.connections.find((c) => c.user_id === userId && c.phone === ph)).find(Boolean)
  // A name-only key identifies nobody outside this import, so it stays scoped to this user.
  // Email, phone and name keys are per user (see above); public handle keys are shared.
  const id = known?.id ?? byPhone?.person_id ?? personId(/^(n|e|p|email|phone):/.test(m.key) ? `${userId}|${m.key}` : m.key)
  addPerson(
    { id, name: m.name, bio: null, city: null, followers: null, org: m.org, role: m.role, refreshed_at: now.toISOString() } as unknown as NetPerson,
    [
      ...m.handles.map((h) => ({ platform: h.platform, handle: h.handle, person_id: id, url: null })),
      ...m.emails.map((e) => ({ platform: "email", handle: e, person_id: id, url: null })),
    ] as unknown as NetHandle[],
  )
  return id
}
