import { getStore } from "@/lib/db/memory"
import { joinCard } from "@/lib/cards/web"

export const dynamic = "force-dynamic"

/** POST { name, phone? } → a session token and the offer to show. */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const body = (await request.json().catch(() => ({}))) as { name?: string; phone?: string }
  const r = joinCard(getStore(), code, { name: body.name, phone: body.phone })
  return Response.json(r, { status: r.ok ? 200 : 400 })
}
