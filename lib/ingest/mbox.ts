// Email from a Google Takeout .mbox (or any mbox). Only headers are read. Someone counts only
// if the user has written to them at least once, which drops newsletters and receipts.

import type { Contact } from "./types.ts"
import { contact } from "./types.ts"
import { email, later } from "./util.ts"

/** "=?UTF-8?B?...?=" and "=?UTF-8?Q?...?=" in names. */
function decodeWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, _cs, enc, data) => {
    try {
      if (enc.toLowerCase() === "b") return Buffer.from(data, "base64").toString("utf8")
      return Buffer.from(data.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_m: string, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8")
    } catch { return data }
  })
}

/** 'Priya Shah <priya@x.com>, "Lee, Sam" <sam@y.com>' → [{name, email}] */
export function addresses(v: string): { name: string | null; email: string }[] {
  const out: { name: string | null; email: string }[] = []
  for (const part of decodeWords(v).match(/(?:"[^"]*"|[^,"])+/g) ?? []) {
    const m = part.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/) ?? part.match(/^\s*()([^\s<>]+@[^\s<>]+)\s*$/)
    const e = m && email(m[2])
    if (e) out.push({ name: m![1].trim() || null, email: e })
  }
  return out
}

const BULK = /^(no-?reply|notifications?|info|news|hello|support|team|mailer-daemon|donotreply)[@+.]/

export function parseMbox(lines: Iterable<string>, self: string[]): Contact[] {
  const me = new Set(self.map((e) => e.toLowerCase()))
  const people = new Map<string, Contact & { sent: number }>()
  let inHeaders = false, headers: string[] = []
  const flush = () => {
    const h: Record<string, string> = {}
    for (const line of headers) {
      const i = line.indexOf(":")
      if (i > 0) { const k = line.slice(0, i).toLowerCase(); h[k] = h[k] ? `${h[k]}, ${line.slice(i + 1)}` : line.slice(i + 1).trim() }
    }
    headers = []
    if (!h.from) return
    const from = addresses(h.from)[0]
    const date = h.date && !Number.isNaN(Date.parse(h.date)) ? new Date(h.date).toISOString() : null
    const to = [...addresses(h.to ?? ""), ...addresses(h.cc ?? "")].filter((a) => !me.has(a.email))
    const touch = (a: { name: string | null; email: string }, sent: boolean) => {
      if (BULK.test(a.email)) return
      const c = people.get(a.email) ?? Object.assign(contact("gmail", { name: a.name, emails: [a.email], email_count: 0 }), { sent: 0 })
      c.email_count = (c.email_count ?? 0) + 1
      c.last_email_at = later(c.last_email_at, date)
      if (sent) c.sent++
      if (!c.name && a.name) c.name = a.name
      people.set(a.email, c)
    }
    if (from && me.has(from.email)) { if (to.length <= 5) for (const a of to) touch(a, true) }
    else if (from && to.length === 0) touch(from, false) // sent only to the user
  }
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "")
    if (line.startsWith("From ")) { if (inHeaders) flush(); inHeaders = true; headers = []; continue }
    if (!inHeaders) continue
    if (line === "") { flush(); inHeaders = false; continue }
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1] += " " + line.trim()
    else headers.push(line)
  }
  if (inHeaders) flush()
  return [...people.values()].filter((c) => c.sent > 0).map(({ sent: _s, ...c }) => c)
}
