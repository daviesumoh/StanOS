// LinkedIn "Get a copy of your data": Connections.csv and messages.csv.

import type { Contact, Files } from "./types.ts"
import { contact } from "./types.ts"
import { csvObjects, email, find, handleFromUrl, iso, later } from "./util.ts"

export function parseLinkedIn(files: Files, selfUrl?: string): Contact[] {
  const out: Contact[] = []
  for (const p of find(files, "connections.csv")) {
    for (const r of csvObjects(files.read(p), "First Name")) {
      const name = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ") || null
      const h = handleFromUrl(r["URL"] ?? "")
      const e = email(r["Email Address"] ?? "")
      const on = r["Connected On"] ? iso(Date.parse(r["Connected On"])) : null
      out.push(contact("linkedin", {
        name, handles: h ? [h] : [], emails: e ? [e] : [], org: r["Company"] || null, role: r["Position"] || null,
        i_follow: true, follows_me: true, connected_on: on,
      }))
    }
  }
  const connected = new Set(out.flatMap((c) => c.handles.map((h) => h.handle)))
  // Messages: count per other participant's profile URL.
  const self = selfUrl ? handleFromUrl(selfUrl)?.handle : undefined
  const tally = new Map<string, { name: string | null; count: number; last: string | null }>()
  for (const p of find(files, "messages.csv")) {
    const rows = csvObjects(files.read(p), "CONVERSATION ID")
    const tosOf = (r: Record<string, string>) =>
      (r["RECIPIENT PROFILE URLS"] ?? "").split(/[,\s]+/).map((u) => handleFromUrl(u)?.handle).filter(Boolean) as string[]
    // Without a self URL, the user is the participant in the most conversations (they're in
    // every one), not the most frequent sender: a chatty contact can out-send the user.
    const convs = new Map<string, Set<string>>()
    for (const r of rows) {
      const from = handleFromUrl(r["SENDER PROFILE URL"] ?? "")?.handle
      for (const h of [from, ...tosOf(r)]) if (h) (convs.get(h) ?? convs.set(h, new Set()).get(h)!).add(r["CONVERSATION ID"] ?? "")
    }
    // Ties (one conversation, say) are broken by Connections.csv: your own profile isn't one
    // of your connections. Still ambiguous, skip messages rather than guess.
    const top = Math.max(0, ...[...convs.values()].map((s) => s.size))
    const tied = [...convs].filter(([, s]) => s.size === top).map(([h]) => h)
    const notConnection = tied.filter((h) => !connected.has(h))
    const me = self ?? (tied.length === 1 ? tied[0] : notConnection.length === 1 ? notConnection[0] : undefined)
    if (!me) continue
    for (const r of rows) {
      const from = handleFromUrl(r["SENDER PROFILE URL"] ?? "")?.handle
      const tos = tosOf(r)
      const others = [...new Set([from, ...tos].filter((h): h is string => Boolean(h) && h !== me))]
      if (others.length !== 1) continue // group messages (either direction) say little about one tie
      const o = others[0]
      const t = tally.get(o) ?? { name: from === me ? r["TO"] || null : r["FROM"] || null, count: 0, last: null }
      t.count++
      t.last = later(t.last, r["DATE"] ? iso(Date.parse(r["DATE"].replace(" UTC", "Z"))) : null)
      tally.set(o, t)
    }
  }
  for (const [h, t] of tally) out.push(contact("linkedin", { name: t.name, handles: [{ platform: "linkedin", handle: h }], dm_count: t.count, last_dm_at: t.last }))
  return out
}
