import { getStore } from "@/lib/db/memory"
import { findCard } from "@/lib/cards/cards"
import { joinCard, joinGroupCard } from "@/lib/cards/web"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"

export const dynamic = "force-dynamic"

/** POST { name, phone? } → a session token and the offer to show. */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const body = (await request.json().catch(() => ({}))) as { name?: string; phone?: string }
  const r = findCard(code)?.kind === "group"
    ? await joinGroupCard(getStore(), code, { name: body.name, phone: body.phone }, { send: sendLinqMessage, group: createLinqGroup })
    : await joinCard(getStore(), code, { name: body.name, phone: body.phone })
  return Response.json(r, { status: r.ok ? 200 : 400 })
}
