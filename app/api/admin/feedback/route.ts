import { readFeedback } from "@/lib/feedback"

export const dynamic = "force-dynamic"

/** Team-only: the feedback log (STANOS_ADMIN_KEY header), newest last. For building evals. */
export async function GET(req: Request) {
  const key = process.env.STANOS_ADMIN_KEY
  if (!key || req.headers.get("x-admin-key") !== key) return new Response("forbidden", { status: 403 })
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 500)
  return Response.json({ feedback: readFeedback(Math.min(Math.max(limit, 1), 5000)) })
}
