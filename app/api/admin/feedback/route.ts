import { adminOk } from "@/lib/admin"
import { readFeedback } from "@/lib/feedback"

export const dynamic = "force-dynamic"

/** Team-only: the feedback log (STANOS_ADMIN_KEY header), newest last. For building evals. */
export async function GET(req: Request) {
  if (!adminOk(req)) return new Response("forbidden", { status: 403 })
  const asked = Math.trunc(Number(new URL(req.url).searchParams.get("limit") ?? 500))
  const limit = Number.isFinite(asked) ? Math.min(Math.max(asked, 1), 5000) : 500
  return Response.json({ feedback: await readFeedback(limit) })
}
