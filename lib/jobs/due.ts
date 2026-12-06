import type { LiveStore, Store } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { runDue } from "@/lib/jobs/runner"

/** Vercel cron calls GET /api/jobs/due with `Authorization: Bearer $CRON_SECRET`. */
export async function handleDueJobs(
  request: Request,
  deps: { store: LiveStore; messenger: Messenger; now?: Date; secret?: string },
): Promise<Response> {
  const secret = deps.secret ?? process.env.CRON_SECRET
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 })
  }
  await runDue(deps.store, deps.messenger, deps.now ?? new Date())
  return Response.json({ ok: true })
}
