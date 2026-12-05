import type { Messenger } from "@/lib/intros/flow"
import { askDraft, expireDue, sendAsk } from "@/lib/intros/flow"
import type { Store } from "@/lib/db/memory"

export async function runDue(store: Store, messenger: Messenger, now = new Date()): Promise<void> {
  await expireDue(store, now, messenger)
  for (const intro of store.listIntros()) {
    if (intro.status !== "approved" || !intro.user_yes_at) continue
    const user = store.findUserById(intro.user_id)
    if (!user) continue
    const to = intro.friend_id ? "friend" : "target"
    const result = await sendAsk({
      store,
      intro,
      to,
      draft: intro.draft ?? askDraft(intro, user.name ?? "Someone"),
      messenger,
      now,
    })
    if (!result.waiting) await messenger.send(user.phone, result.text)
  }
  for (const job of store.listDueJobs(now.toISOString())) {
    const user = store.findUserById(job.user_id)
    store.completeJob(job.id, now.toISOString())
    if (!user) continue
    if (job.kind === "scrape") {
      const payload = job.payload as { instagram?: string; x?: string }
      await messenger.send(user.phone, `Network scrape finished for @${payload.instagram} and @${payload.x}. Connections show up once Davies's scraper lands.`)
    } else if (job.kind === "slow_tool") {
      const payload = job.payload as { summary?: string }
      await messenger.send(user.phone, payload.summary ?? "Done.")
    } else if (job.kind === "reminder") {
      const payload = job.payload as { body?: string }
      await messenger.send(user.phone, payload.body ?? "Reminder.")
    }
  }
}

export function ensureJobLoop(store: Store, messenger: Messenger): void {
  const globalLoop = globalThis as unknown as { __stanosJobLoop?: boolean }
  if (globalLoop.__stanosJobLoop) return
  globalLoop.__stanosJobLoop = true
  const timer = setInterval(() => {
    void runDue(store, messenger).catch(() => undefined)
  }, 60_000)
  timer.unref()
}
