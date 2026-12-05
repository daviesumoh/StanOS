// Phone contacts as vCard (.vcf), from iPhone, Google Contacts or Android. These carry the
// phone numbers StanOS needs to text a friend.

import type { Contact } from "./types.ts"
import { contact } from "./types.ts"
import { e164, email, handleFromUrl } from "./util.ts"

function unescape(v: string) {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim()
}

export function parseVcf(text: string, defaultCountry = "1"): Contact[] {
  const lines = text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/)
  const out: Contact[] = []
  let cur: Contact | null = null
  let n: string | null = null
  for (const line of lines) {
    const i = line.indexOf(":")
    if (i < 0) continue
    const key = line.slice(0, i).split(";")[0].replace(/^item\d+\./i, "").toUpperCase()
    const params = line.slice(0, i).toUpperCase()
    const val = line.slice(i + 1)
    if (key === "BEGIN" && val.toUpperCase() === "VCARD") { cur = contact("contacts"); n = null; continue }
    if (!cur) continue
    if (key === "END") {
      if (!cur.name && n) cur.name = n
      if (cur.name || cur.phones.length || cur.emails.length) out.push(cur)
      cur = null
      continue
    }
    if (key === "FN") cur.name = unescape(val) || null
    else if (key === "N") n = unescape(val.split(";").slice(0, 2).reverse().join(" ")) || null
    else if (key === "TEL") { const p = e164(val.replace(/^tel:/i, ""), defaultCountry); if (p && !cur.phones.includes(p)) cur.phones.push(p) }
    else if (key === "EMAIL") { const e = email(val); if (e && !cur.emails.includes(e)) cur.emails.push(e) }
    else if (key === "ORG") cur.org = unescape(val.split(";")[0]) || null
    else if (key === "TITLE") cur.role = unescape(val) || null
    else if (key === "URL" || key === "X-SOCIALPROFILE") {
      const u = val.replace(/^x-apple:/i, "")
      const h = handleFromUrl(u) ?? (params.includes("TYPE=INSTAGRAM") ? { platform: "instagram" as const, handle: u.toLowerCase() } : null)
      if (h && !cur.handles.some((x) => x.platform === h.platform)) cur.handles.push(h)
    }
  }
  return out
}
