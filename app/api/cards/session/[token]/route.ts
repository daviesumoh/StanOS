import { getStore } from "@/lib/db/memory"
import { answerCard, view } from "@/lib/cards/web"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"

export const dynamic = "force-dynamic"

/** GET: what the page shows (polled while waiting for the named person). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const v = await view(getStore(), token)
  return Response.json(v, { status: "error" in v ? 404 : 200 })
}

/** POST { answer: "yes" | "no" }: answer the offer. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const body = (await request.json().catch(() => ({}))) as { answer?: string }
  const v = await answerCard(getStore(), token, body.answer === "yes", { send: sendLinqMessage, group: createLinqGroup })
  return Response.json(v, { status: "error" in v ? 404 : 200 })
}
