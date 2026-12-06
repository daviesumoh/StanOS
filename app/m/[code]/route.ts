import { cacheGet } from "@/lib/cache"
import { publicUrl } from "@/lib/cards/cards"

export const dynamic = "force-dynamic"

/** A short link to an intro email: opens Mail with it filled in (lib/intros/flow.ts). */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const mailto = cacheGet<string>("mailto", code)
  return new Response(null, { status: 302, headers: { Location: mailto ?? publicUrl() } })
}
