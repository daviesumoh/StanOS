// "sync x": re-read who someone follows and who follows them on X (mutuals), for people who
// signed up before mutuals existed or want a refresh. Runs as the sign-up scrape job.
import type { LiveStore, UserRow } from "@/lib/db/memory"
import { apifyOn } from "@/lib/tools/scrape"
import { paidIngestOn, turnedOff } from "@/lib/paid"

export const SYNC_X = /^\s*(sync|refresh|update)\s+(my\s+)?(x|twitter|x mutuals|mutuals|network)\s*[.!?]?\s*$/i

export async function syncX(store: LiveStore, user: UserRow, now: Date): Promise<string> {
  if (!apifyOn()) return turnedOff("X")
  const x = (await store.listHandles(user.person_id)).find((h) => h.platform === "x")?.handle
  if (!x) return "Text me your X handle first, like @name."
  const instagram = (await store.listHandles(user.person_id)).find((h) => h.platform === "instagram")?.handle
  await store.enqueueJob({ kind: "scrape", userId: user.id, runAt: now.toISOString(), payload: { x, ...(instagram ? { instagram } : {}) } })
  return `Reading who you follow and who follows you on X (@${x}). I'll text you when it's done.`
}
