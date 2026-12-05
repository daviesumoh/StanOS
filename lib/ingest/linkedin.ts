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
  // Messages: count per other participant's profile URL.
  const self = selfUrl ? handleFromUrl(selfUrl)?.handle : undefined
  const tally = new Map<string, { name: string | null; count: number; last: string | null }>()
  for (const p of find(files, "messages.csv")) {
    const rows = csvObjects(files.read(p), "CONVERSATION ID")
    // Without a self URL, the user is the sender URL that appears most.
    const senders = new Map<string, number>()
    for (const r of rows) { const h = handleFromUrl(r["SENDER PROFILE URL"] ?? "")?.handle; if (h) senders.set(h, (senders.get(h) ?? 0) + 1) }
    const me = self ?? [...senders].sort((a, b) => b[1] - a[1])[0]?.[0]
    for (const r of rows) {
      const from = handleFromUrl(r["SENDER PROFILE URL"] ?? "")?.handle
      const tos = (r["RECIPIENT PROFILE URLS"] ?? "").split(/[,\s]+/).map((u) => handleFromUrl(u)?.handle).filter(Boolean) as string[]
      const others = from === me ? tos : from ? [from] : []
      if (others.length !== 1) continue // group messages say little about one tie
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
