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
  const key = process.env.STANOS_ADMIN_KEY
  if (!key || req.headers.get("x-admin-key") !== key) return new Response("forbidden", { status: 403 })
  const body = (await req.json().catch(() => null)) as { owner?: string; vcf?: string; ties?: Tie[] } | null
  if (!body?.owner) return new Response("owner phone required", { status: 400 })
  const store = getStore()
  const user = store.findUserByPhone(body.owner) ?? network.users.find((u) => u.phone === body.owner) ?? null
  if (!user) return new Response("no user with that phone", { status: 404 })
  const self = new Set([body.owner.toLowerCase()])
  let contacts = 0, ties = 0
  if (body.vcf) contacts = saveContacts(user.id, self, parseVcf(body.vcf).filter((c) => !c.phones.includes(body.owner!)), "phone_contacts")
  if (body.ties?.length) {
    const rows = body.ties.slice(0, 500).map((t) => ({
      ...contact("imessage" as never, { name: t.name ?? null, phones: (t.phones ?? []).slice(0, 3), emails: (t.emails ?? []).map((e) => e.toLowerCase()).slice(0, 3) }),
      dm_count: Math.max(0, Math.floor(t.count ?? 0)), last_dm_at: t.last_at ?? null,
      topics: (t.topics ?? []).map((x) => String(x).slice(0, 40)).slice(0, 6), label: t.label ? String(t.label).slice(0, 30) : null,
    }))
    ties = saveContacts(user.id, self, rows as never, "imessage")
  }
  return Response.json({ ok: true, user: user.id.slice(0, 8), contacts, ties })
}
