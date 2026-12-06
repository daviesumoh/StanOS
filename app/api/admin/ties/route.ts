import { adminOk } from "@/lib/admin"
// Team-only import into one user's own network (STANOS_ADMIN_KEY): their phone contacts (.vcf
// text) and texting ties (from a local iMessage read: counts, last date, topic tags and a
// relationship label; never messages). Used to set up a demo account; the product path is
// sending the contact file in iMessage and uploading exports.
import { getStore } from "@/lib/db/memory"
import { parseVcf } from "@/lib/ingest/contacts"
import { contact } from "@/lib/ingest/types"
import { saveContacts } from "@/lib/sync/google"
import { network } from "@/lib/tools/network-data"

export const dynamic = "force-dynamic"



type Tie = { name?: string | null; phones?: string[]; emails?: string[]; count?: number; last_at?: string | null; topics?: string[]; label?: string | null }

export async function POST(req: Request) {
  if (!adminOk(req)) return new Response("forbidden", { status: 403 })
  const body = (await req.json().catch(() => null)) as { owner?: string; vcf?: string; ties?: Tie[] } | null
  if (!body || typeof body.owner !== "string") return new Response("owner phone required", { status: 400 })
  if (body.vcf != null && (typeof body.vcf !== "string" || body.vcf.length > 3_000_000)) return new Response("vcf must be text under 3 MB", { status: 400 })
  if (body.ties != null && !Array.isArray(body.ties)) return new Response("ties must be a list", { status: 400 })
  const store = getStore()
  const user = await store.findUserByPhone(body.owner) ?? network.users.find((u) => u.phone === body.owner) ?? null
  if (!user) return new Response("no user with that phone", { status: 404 })
  const self = new Set([body.owner.toLowerCase(), user.phone?.toLowerCase()].filter(Boolean) as string[])
  const strings = (x: unknown, ok: RegExp) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string" && ok.test(v)) : [])
  const when = (x: unknown) => (typeof x === "string" && !Number.isNaN(Date.parse(x)) && Date.parse(x) <= Date.now() ? new Date(x).toISOString() : null)
  let contacts = 0, ties = 0
  if (body.vcf) contacts = saveContacts(user.id, self, parseVcf(body.vcf).filter((c) => !c.phones.includes(body.owner!)), "phone_contacts")
  if (body.ties?.length) {
    const rows = body.ties.slice(0, 500).filter((t) => t && typeof t === "object").map((t) => ({
      ...contact("imessage" as never, {
        name: typeof t.name === "string" ? t.name.slice(0, 80) : null,
        phones: strings(t.phones, /^\+[1-9]\d{7,14}$/).filter((p) => !self.has(p)).slice(0, 3),
        emails: strings(t.emails, /^[^\s@]+@[^\s@]+\.[^\s@]+$/).map((e) => e.toLowerCase()).filter((e) => !self.has(e)).slice(0, 3),
      }),
      dm_count: Number.isFinite(Number(t.count)) ? Math.max(0, Math.floor(Number(t.count))) : 0, last_dm_at: when(t.last_at),
      topics: strings(t.topics, /\S/).map((x) => x.slice(0, 40)).slice(0, 6), label: typeof t.label === "string" ? t.label.slice(0, 30) : null,
    })).filter((r) => r.phones.length || r.emails.length)
    ties = saveContacts(user.id, self, rows as never, "imessage")
  }
  return Response.json({ ok: true, user: user.id.slice(0, 8), contacts, ties })
}
